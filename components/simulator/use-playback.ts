'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createLocationReplay, type ReplaySample } from '@/domain/navigation/location-replay';
import { prepareRoute } from '@/domain/navigation/maneuver-progress';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import type { Trip } from '@/domain/trips/trip.types';
import { api } from '@/lib/client/api-client';

export const PLAYBACK_SPEEDS = [1, 2, 5, 10, 20] as const;
const TICK_MS = 1000;

export interface PlaybackStatus {
  simTimeS: number;
  totalTimeS: number;
  playing: boolean;
  speed: number;
  gpsEnabled: boolean;
  sample: ReplaySample | null;
  sent: number;
  lastError: string | null;
}

/**
 * Simulated GPS feed (TRP-03). Replays the trip's stored route deterministically and posts one
 * LOCATION_UPDATED per real second; `speed` scales how much simulated time each tick covers.
 * The "GPS signal" switch keeps simulated time running but withholds fixes, which is how a real
 * GPS outage looks to the display.
 */
export function usePlayback(trip: Trip | null, route: NormalizedRoute | null) {
  const replay = useMemo(() => (route ? createLocationReplay(prepareRoute(route)) : null), [route]);
  const [simTimeS, setSimTimeS] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(5);
  const [gpsEnabled, setGpsEnabledState] = useState(true);
  const [sent, setSent] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);

  // Re-initialise when the trip changes; resume from the last stored position after a reload.
  const [boundTrip, setBoundTrip] = useState<string | null>(null);
  const tripId = trip?.id ?? null;
  if (tripId !== boundTrip && (!tripId || replay)) {
    setBoundTrip(tripId);
    const along = (trip?.lastLocation as { alongM?: number } | null)?.alongM;
    setSimTimeS(replay && along !== undefined ? replay.timeAtAlong(along) : 0);
    setPlaying(false);
    setSent(0);
    setLastError(null);
  }

  const live = useRef({ simTimeS, speed, gpsEnabled, trip, replay, inFlight: false });
  useEffect(() => {
    live.current = { ...live.current, simTimeS, speed, gpsEnabled, trip, replay };
  });

  const post = useCallback(async (sample: ReplaySample) => {
    const t = live.current.trip;
    if (!t || live.current.inFlight) return;
    live.current.inFlight = true;
    const res = await api(`/api/trips/${t.id}/events`, {
      body: {
        type: 'LOCATION_UPDATED',
        source: 'SIMULATOR',
        occurredAt: new Date().toISOString(),
        payload: {
          lat: Math.round(sample.position[1] * 1e6) / 1e6,
          lng: Math.round(sample.position[0] * 1e6) / 1e6,
          headingDeg: Math.round(sample.headingDeg * 10) / 10,
          speedMps: Math.round(sample.speedMps * 10) / 10,
        },
      },
    });
    live.current.inFlight = false;
    if (res.ok) {
      setSent((n) => n + 1);
      setLastError(null);
    } else {
      setLastError(res.error?.message ?? 'Location update failed');
      if (res.status === 409) setPlaying(false); // trip no longer accepts locations
    }
  }, []);

  const navigating = trip?.status === 'NAVIGATING' && !trip.pausedAt;
  useEffect(() => {
    if (!playing || !navigating) return;
    const id = setInterval(() => {
      const { replay: r, simTimeS: t0, speed: sp, gpsEnabled: gps } = live.current;
      if (!r) return;
      const next = Math.min(r.totalTimeS, t0 + sp * (TICK_MS / 1000));
      setSimTimeS(next);
      const sample = r.sampleAt(next);
      if (gps) void post(sample);
      if (sample.done) setPlaying(false);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [playing, navigating, post]);

  /** Start the feed and send the current position immediately. */
  const play = useCallback(() => {
    setPlaying(true);
    const { replay: r, simTimeS: t, gpsEnabled: gps } = live.current;
    if (r && gps) void post(r.sampleAt(t));
  }, [post]);

  const reset = useCallback(() => {
    setSimTimeS(0);
    const { replay: r, gpsEnabled: gps, trip: t } = live.current;
    if (r && gps && t?.status === 'NAVIGATING' && !t.pausedAt) void post(r.sampleAt(0));
  }, [post]);

  const setGpsEnabled = useCallback(
    async (on: boolean) => {
      setGpsEnabledState(on);
      const t = live.current.trip;
      if (t) {
        await api(`/api/trips/${t.id}/events`, { body: { type: on ? 'GPS_RESTORED' : 'GPS_INTERRUPTION_SIMULATED', source: 'SIMULATOR' } });
      }
    },
    [],
  );

  const status: PlaybackStatus = {
    simTimeS,
    totalTimeS: replay?.totalTimeS ?? 0,
    playing: playing && navigating,
    speed,
    gpsEnabled,
    sample: replay ? replay.sampleAt(simTimeS) : null,
    sent,
    lastError,
  };
  return { status, play, stop: () => setPlaying(false), reset, setSpeed, setGpsEnabled };
}
