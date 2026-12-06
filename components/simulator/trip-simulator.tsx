'use client';

import { useCallback, useMemo, useState } from 'react';
import demo from '@/data/demo-places.json';
import type { Device } from '@/domain/devices/device.types';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import { applyTripEvent } from '@/domain/trips/trip-state-machine';
import { isTerminal, type Trip, type TripEventRecord, type TripTransitionEvent } from '@/domain/trips/trip.types';
import { RouteMap } from '@/components/navigation/route-map';
import { Button, Field, KeyValue, Notice, Panel, Segmented, StatusDot, Tag, cx, inputClass, type Tone } from '@/components/ui/primitives';
import { api } from '@/lib/client/api-client';
import { usePolling } from '@/lib/client/use-polling';
import { useTripRoute } from '@/lib/client/use-trip-route';
import { distanceText, durationText, humanize, shortId, timeWithSeconds } from '@/lib/format';
import { PLAYBACK_SPEEDS, usePlayback } from './use-playback';

type DeviceRow = Device & { hostConnected: boolean };
type Place = (typeof demo.places)[number];
const PLACES: Place[] = demo.places;
const placeById = (id: string) => PLACES.find((p) => p.id === id);

const STATUS_TONE: Record<string, Tone> = {
  ASSIGNED: 'info',
  NAVIGATING: 'ok',
  ARRIVED: 'ok',
  COMPLETED: 'neutral',
  CANCELLED: 'neutral',
  ERROR: 'danger',
};

interface Endpoint {
  placeId: string; // '' = custom
  lat: string;
  lng: string;
}

function endpointToPlace(e: Endpoint): { lat: number; lng: number; label?: string } | { error: string } {
  if (e.placeId) {
    const p = placeById(e.placeId);
    return p ? { lat: p.lat, lng: p.lng, label: p.label } : { error: 'Unknown place' };
  }
  const lat = Number(e.lat);
  const lng = Number(e.lng);
  if (e.lat.trim() === '' || e.lng.trim() === '' || !Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'Enter numeric latitude and longitude.' };
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { error: 'Coordinates are out of range.' };
  return { lat, lng, label: `Custom ${lat.toFixed(4)}, ${lng.toFixed(4)}` };
}

export function TripSimulator({ routeProviderLabel }: { routeProviderLabel: string }) {
  // ─── Devices ──────────────────────────────────────────────────────────
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [deviceId, setDeviceId] = useState<string>('00000000-0000-0000-0000-000000000001');
  const loadDevices = useCallback(async () => {
    const res = await api<{ devices: DeviceRow[] }>('/api/devices');
    if (res.ok && res.data) setDevices(res.data.devices);
  }, []);
  usePolling(loadDevices, 3000);
  const device = devices.find((d) => d.id === deviceId) ?? null;

  // ─── Current trip (most recent for the device) ────────────────────────
  const [trip, setTrip] = useState<Trip | null>(null);
  const loadTrip = useCallback(async () => {
    const res = await api<{ trips: Trip[] }>(`/api/trips?deviceId=${deviceId}&limit=1`);
    if (res.ok && res.data) setTrip(res.data.trips[0] ?? null);
  }, [deviceId]);
  usePolling(loadTrip, 1500, deviceId);
  const activeTrip = trip && !isTerminal(trip.status) ? trip : null;
  const { route: activeRoute } = useTripRoute(activeTrip?.id ?? null);

  // ─── Setup + preview ──────────────────────────────────────────────────
  const [mode, setMode] = useState<'seeded' | 'manual'>('seeded');
  const [seededId, setSeededId] = useState(demo.seededTrips[0]!.id);
  const [pickup, setPickup] = useState<Endpoint>({ placeId: 'chennai-central', lat: '', lng: '' });
  const [dropoff, setDropoff] = useState<Endpoint>({ placeId: 'mylapore', lat: '', lng: '' });
  const [preview, setPreview] = useState<{ key: string; route: NormalizedRoute } | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replaceConfirm, setReplaceConfirm] = useState(false);

  const request = useMemo(() => {
    if (mode === 'seeded') {
      const s = demo.seededTrips.find((t) => t.id === seededId)!;
      const a = placeById(s.pickupId)!;
      const b = placeById(s.dropoffId)!;
      return { source: 'SIMULATOR' as const, pickup: { lat: a.lat, lng: a.lng, label: a.label }, dropoff: { lat: b.lat, lng: b.lng, label: b.label } };
    }
    const a = endpointToPlace(pickup);
    const b = endpointToPlace(dropoff);
    if ('error' in a) return { error: `Pickup: ${a.error}` };
    if ('error' in b) return { error: `Drop-off: ${b.error}` };
    return { source: 'MANUAL' as const, pickup: a, dropoff: b };
  }, [mode, seededId, pickup, dropoff]);
  const requestKey = JSON.stringify(request);
  const previewRoute = preview?.key === requestKey ? preview.route : null;

  async function runPreview() {
    if ('error' in request) return setSetupError(request.error ?? 'Invalid input');
    setBusy('preview');
    setSetupError(null);
    const res = await api<{ route: NormalizedRoute }>('/api/routes/preview', { body: { pickup: request.pickup, dropoff: request.dropoff } });
    setBusy(null);
    if (res.ok && res.data) setPreview({ key: requestKey, route: res.data.route });
    else setSetupError(formatError(res.error));
  }

  async function createTrip(replaceActive: boolean) {
    if ('error' in request) return setSetupError(request.error ?? 'Invalid input');
    setBusy('create');
    setSetupError(null);
    const res = await api<{ trip: Trip }>('/api/trips', { body: { ...request, deviceId, replaceActive } });
    setBusy(null);
    setReplaceConfirm(false);
    if (res.ok && res.data) {
      setTrip(res.data.trip);
      setTimeline([]);
    } else if (res.error?.code === 'ACTIVE_TRIP_EXISTS') {
      setReplaceConfirm(true);
    } else setSetupError(formatError(res.error));
  }

  // ─── Trip control ─────────────────────────────────────────────────────
  const playback = usePlayback(activeTrip, activeRoute);
  const [controlError, setControlError] = useState<string | null>(null);

  async function sendEvent(type: TripTransitionEvent, payload: Record<string, unknown> = {}) {
    if (!trip) return;
    setBusy(type);
    setControlError(null);
    const res = await api<{ status: Trip['status'] }>(`/api/trips/${trip.id}/events`, {
      body: { type, source: 'SIMULATOR', occurredAt: new Date().toISOString(), payload },
    });
    setBusy(null);
    if (!res.ok) return setControlError(formatError(res.error));
    await loadTrip();
    if (type === 'TRIP_STARTED' || type === 'TRIP_RESUMED') playback.play();
    if (type === 'TRIP_PAUSED' || isTerminal(res.data!.status)) playback.stop();
  }

  const can = (e: TripTransitionEvent) =>
    !!trip && applyTripEvent({ status: trip.status, paused: trip.pausedAt !== null }, e).ok && busy === null;

  // ─── Timeline ─────────────────────────────────────────────────────────
  const [timeline, setTimeline] = useState<TripEventRecord[]>([]);
  const [timelineTrip, setTimelineTrip] = useState<string | null>(null);
  const [afterSeq, setAfterSeq] = useState(0);
  if ((trip?.id ?? null) !== timelineTrip) {
    setTimelineTrip(trip?.id ?? null);
    setTimeline([]);
    setAfterSeq(0);
  }
  const timelineTripId = trip?.id ?? null;
  usePolling(
    async () => {
      if (!timelineTripId) return;
      const res = await api<{ events: TripEventRecord[] }>(
        `/api/trips/${timelineTripId}/events?afterSeq=${afterSeq}&includeLocations=true&limit=1000`,
      );
      if (!res.ok || !res.data?.events.length) return;
      const events = res.data.events;
      setAfterSeq(events[events.length - 1]!.seq);
      setTimeline((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...events.filter((e) => e.tripId === timelineTripId && !seen.has(e.id))].slice(-600);
      });
    },
    1500,
    timelineTripId,
  );

  // ─── Fault injection ──────────────────────────────────────────────────
  const outageUntil = device?.mockConfig.networkOutageUntil ? Date.parse(device.mockConfig.networkOutageUntil) : null;
  const [clock, setClock] = useState(() => Date.now());
  usePolling(() => setClock(Date.now()), 1000);
  const outageLeft = outageUntil && outageUntil > clock ? Math.ceil((outageUntil - clock) / 1000) : 0;
  async function setOutage(seconds: number) {
    await api(`/api/devices/${deviceId}/mock`, { method: 'PATCH', body: { networkOutageSeconds: seconds } });
    await loadDevices();
  }

  const mapRoute = activeRoute ?? previewRoute;
  const position = activeTrip?.lastLocation ?? null;
  const locationCount = timeline.filter((e) => e.eventType === 'LOCATION_UPDATED').length;
  const lifecycle = timeline.filter((e) => e.eventType !== 'LOCATION_UPDATED').slice().reverse();

  return (
    <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_380px] [&>*]:min-w-0">
      {/* ── Setup ─────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4">
        <Panel title="Device">
          <Field label="Target display unit" htmlFor="device">
            <select id="device" className={inputClass} value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              {(devices.length ? devices : [{ id: deviceId, label: 'Demo Unit 01' } as DeviceRow]).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </Field>
          {device && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
              <span className="flex items-center gap-1.5">
                <StatusDot tone={device.hostConnected ? 'ok' : 'neutral'} /> Display {device.hostConnected ? 'connected' : 'not open'}
              </span>
              <span className="flex items-center gap-1.5">
                <StatusDot tone={device.status === 'ONLINE' ? 'ok' : device.status === 'OFFLINE' ? 'warn' : 'neutral'} /> Peripheral{' '}
                {device.status.toLowerCase()}
              </span>
            </div>
          )}
          <a href={`/display/${deviceId}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-medium text-ink underline underline-offset-4">
            Open driver display ↗
          </a>
        </Panel>

        <Panel title="New trip" actions={<Segmented label="Trip input" value={mode} onChange={setMode} options={[{ value: 'seeded', label: 'Seeded' }, { value: 'manual', label: 'Manual' }]} />}>
          {mode === 'seeded' ? (
            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="sr-only">Seeded routes</legend>
              {demo.seededTrips.map((s) => {
                const a = placeById(s.pickupId)!;
                const b = placeById(s.dropoffId)!;
                return (
                  <label
                    key={s.id}
                    className={cx(
                      'flex cursor-pointer gap-3 rounded-md border px-3 py-2.5 transition-colors',
                      seededId === s.id ? 'border-ink bg-subtle' : 'border-line hover:border-[#bdbdbd]',
                    )}
                  >
                    <input type="radio" name="seeded" className="mt-1 accent-[#111]" checked={seededId === s.id} onChange={() => setSeededId(s.id)} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{s.label}</span>
                      <span className="block truncate text-[12px] text-muted">
                        {a.label} → {b.label}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : (
            <div className="flex flex-col gap-4">
              <EndpointInput id="pickup" label="Pickup" value={pickup} onChange={setPickup} />
              <EndpointInput id="dropoff" label="Drop-off" value={dropoff} onChange={setDropoff} />
            </div>
          )}

          <div className="mt-4 flex gap-2">
            <Button onClick={runPreview} disabled={busy !== null || 'error' in request}>
              {busy === 'preview' ? 'Requesting…' : 'Preview route'}
            </Button>
            <Button variant="primary" onClick={() => createTrip(false)} disabled={busy !== null || 'error' in request} data-testid="create-trip">
              {busy === 'create' ? 'Creating…' : 'Create trip'}
            </Button>
          </div>
          {'error' in request && mode === 'manual' && <p className="mt-2 text-[12px] text-danger-ink">{request.error}</p>}
          {setupError && (
            <div className="mt-3">
              <Notice tone="danger" title="Route request failed">
                {setupError}
              </Notice>
            </div>
          )}
          {replaceConfirm && activeTrip && (
            <div className="mt-3 flex flex-col gap-2">
              <Notice tone="warn" title={`Trip ${shortId(activeTrip.id)} is still ${activeTrip.status.toLowerCase()} on this device.`}>
                Replacing cancels it (reason REPLACED) and clears its guidance from the display.
              </Notice>
              <div className="flex gap-2">
                <Button variant="danger" size="sm" onClick={() => createTrip(true)}>
                  Replace active trip
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setReplaceConfirm(false)}>
                  Keep current
                </Button>
              </div>
            </div>
          )}
          {previewRoute && !activeTrip && (
            <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3">
              <KeyValue label="Distance">{distanceText(previewRoute.distanceM)}</KeyValue>
              <KeyValue label="Duration">{durationText(previewRoute.durationS)}</KeyValue>
              <KeyValue label="Manoeuvres">{previewRoute.steps.length}</KeyValue>
            </dl>
          )}
          <p className="mt-3 text-[12px] text-muted">Routing: {routeProviderLabel}</p>
        </Panel>
      </div>

      {/* ── Route + playback ──────────────────────────────────── */}
      <div className="flex min-w-0 flex-col gap-4">
        <Panel
          title={activeTrip ? 'Active route' : previewRoute ? 'Route preview' : 'Route'}
          bodyClassName="p-0"
          actions={mapRoute && <span className="text-[12px] text-muted">{mapRoute.providerLabel}</span>}
        >
          {mapRoute ? (
            <RouteMap
              palette="light"
              className="h-[300px] w-full md:h-[420px]"
              geometry={mapRoute.geometry}
              position={position ? { lat: position.lat, lng: position.lng, headingDeg: position.headingDeg } : null}
              alongM={(position as { alongM?: number } | null)?.alongM ?? null}
              mode="overview"
              theme="DAY"
            />
          ) : (
            <div className="flex h-[300px] items-center justify-center p-6 text-center text-sm text-muted md:h-[420px]">
              Preview a route or create a trip to see it here.
            </div>
          )}
        </Panel>

        <Panel
          title="Simulated GPS"
          actions={
            <Tag tone={playback.status.playing ? 'ok' : 'neutral'}>{playback.status.playing ? (playback.status.gpsEnabled ? 'Streaming' : 'Signal withheld') : 'Stopped'}</Tag>
          }
        >
          {!activeTrip ? (
            <p className="text-sm text-muted">Playback is available once a trip is created and started.</p>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {playback.status.playing ? (
                  <Button onClick={playback.stop} data-testid="playback-stop">
                    Stop feed
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={playback.play}
                    disabled={activeTrip.status !== 'NAVIGATING' || !!activeTrip.pausedAt || !activeRoute}
                    data-testid="playback-play"
                  >
                    Play feed
                  </Button>
                )}
                <Button onClick={playback.reset} disabled={activeTrip.status !== 'NAVIGATING'}>
                  Reset to start
                </Button>
                <div className="ml-auto">
                  <Segmented
                    label="Playback speed"
                    value={playback.status.speed}
                    onChange={playback.setSpeed}
                    options={PLAYBACK_SPEEDS.map((s) => ({ value: s, label: `${s}×` }))}
                  />
                </div>
              </div>
              <div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle" aria-hidden>
                  <div
                    className="h-full bg-ink transition-[width] duration-1000 ease-linear"
                    style={{ width: `${playback.status.totalTimeS ? (playback.status.simTimeS / playback.status.totalTimeS) * 100 : 0}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap justify-between gap-2 text-[12px] text-muted tabular">
                  <span>
                    Sim time {fmtClock(playback.status.simTimeS)} / {fmtClock(playback.status.totalTimeS)}
                  </span>
                  <span>
                    {playback.status.sent} fixes sent · {locationCount} logged
                  </span>
                </div>
              </div>
              {activeTrip.status === 'ASSIGNED' && <p className="text-sm text-muted">Start the trip to begin the GPS feed.</p>}
              {activeTrip.pausedAt && <p className="text-sm text-muted">Trip paused — the feed resumes with the trip.</p>}
              {playback.status.lastError && <Notice tone="warn" title="Last location update rejected">{playback.status.lastError}</Notice>}
            </div>
          )}
        </Panel>

        <Panel title="Fault injection">
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-ink">GPS signal</p>
              <p className="mt-0.5 text-[12px] text-muted">Withhold fixes while the vehicle keeps moving.</p>
              <div className="mt-2">
                <Segmented
                  label="GPS signal"
                  value={playback.status.gpsEnabled ? 'on' : 'off'}
                  onChange={(v) => void playback.setGpsEnabled(v === 'on')}
                  options={[
                    { value: 'on', label: 'Available' },
                    { value: 'off', label: 'Lost' },
                  ]}
                  disabled={!activeTrip}
                />
              </div>
            </div>
            <div>
              <p className="text-sm font-medium text-ink">Display network</p>
              <p className="mt-0.5 text-[12px] text-muted">Server refuses this unit&apos;s traffic for a period.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {outageLeft > 0 ? (
                  <>
                    <Tag tone="danger">Outage · {outageLeft} s</Tag>
                    <Button size="sm" onClick={() => setOutage(0)} data-testid="restore-network">
                      Restore now
                    </Button>
                  </>
                ) : (
                  [15, 30, 60].map((s) => (
                    <Button key={s} size="sm" onClick={() => setOutage(s)} data-testid={`outage-${s}`}>
                      Drop {s} s
                    </Button>
                  ))
                )}
              </div>
            </div>
          </div>
        </Panel>
      </div>

      {/* ── Trip control + timeline ───────────────────────────── */}
      <div className="flex flex-col gap-4">
        <Panel title="Trip control" actions={trip && <Tag tone={STATUS_TONE[trip.status]}>{trip.pausedAt ? 'Paused' : trip.status}</Tag>}>
          {!trip ? (
            <p className="text-sm text-muted">No trip on this device yet.</p>
          ) : (
            <div className="flex flex-col gap-4">
              <dl className="grid grid-cols-2 gap-3">
                <KeyValue label="Trip" mono>
                  {shortId(trip.id)}
                </KeyValue>
                <KeyValue label="Source">
                  <span className="flex items-center gap-1.5">{trip.source === 'SIMULATOR' ? 'Simulator' : 'Manual'} · simulated</span>
                </KeyValue>
                <KeyValue label="Destination">{trip.dropoff.label ?? '—'}</KeyValue>
                <KeyValue label="Route">
                  {distanceText(trip.distanceM)} · {durationText(trip.durationS)}
                </KeyValue>
              </dl>
              <div className="grid grid-cols-2 gap-2" data-testid="trip-controls">
                <Button variant="primary" disabled={!can('TRIP_STARTED')} onClick={() => sendEvent('TRIP_STARTED')}>
                  Start
                </Button>
                {trip.pausedAt ? (
                  <Button disabled={!can('TRIP_RESUMED')} onClick={() => sendEvent('TRIP_RESUMED')}>
                    Resume
                  </Button>
                ) : (
                  <Button disabled={!can('TRIP_PAUSED')} onClick={() => sendEvent('TRIP_PAUSED')}>
                    Pause
                  </Button>
                )}
                <Button disabled={!can('TRIP_ARRIVED')} onClick={() => sendEvent('TRIP_ARRIVED')}>
                  Mark arrived
                </Button>
                <Button disabled={!can('TRIP_COMPLETED')} onClick={() => sendEvent('TRIP_COMPLETED')}>
                  Complete
                </Button>
                <Button variant="danger" disabled={!can('TRIP_CANCELLED')} onClick={() => sendEvent('TRIP_CANCELLED')}>
                  Cancel trip
                </Button>
                <Button variant="danger" disabled={!can('TRIP_ERROR')} onClick={() => sendEvent('TRIP_ERROR', { reason: 'Simulated trip error' })}>
                  Simulate error
                </Button>
              </div>
              {controlError && <Notice tone="danger" title="Action rejected">{controlError}</Notice>}
              {isTerminal(trip.status) && <p className="text-[12px] text-muted">This trip has ended. Create a new trip to continue.</p>}
            </div>
          )}
        </Panel>

        <Panel title="Event timeline" actions={trip && <span className="text-[12px] text-muted tabular">{locationCount} location updates</span>} bodyClassName="p-0">
          {!lifecycle.length ? (
            <p className="p-4 text-sm text-muted">Events for the current trip appear here.</p>
          ) : (
            <ol className="max-h-[460px] divide-y divide-line overflow-y-auto" data-testid="timeline">
              {lifecycle.map((e) => (
                <li key={e.id} className="flex gap-3 px-4 py-2.5">
                  <span className="w-[62px] shrink-0 pt-px font-mono text-[12px] text-muted">{timeWithSeconds(e.occurredAt)}</span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-ink">{humanize(e.eventType)}</p>
                    <p className="truncate text-[12px] text-muted">{describeEvent(e)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}

function EndpointInput({ id, label, value, onChange }: { id: string; label: string; value: Endpoint; onChange: (v: Endpoint) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <Field label={label} htmlFor={`${id}-place`}>
        <select id={`${id}-place`} className={inputClass} value={value.placeId} onChange={(e) => onChange({ ...value, placeId: e.target.value })}>
          {PLACES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          <option value="">Custom coordinates…</option>
        </select>
      </Field>
      {value.placeId === '' && (
        <div className="grid grid-cols-2 gap-2">
          <input aria-label={`${label} latitude`} inputMode="decimal" placeholder="Latitude" className={inputClass} value={value.lat} onChange={(e) => onChange({ ...value, lat: e.target.value })} />
          <input aria-label={`${label} longitude`} inputMode="decimal" placeholder="Longitude" className={inputClass} value={value.lng} onChange={(e) => onChange({ ...value, lng: e.target.value })} />
        </div>
      )}
    </div>
  );
}

function fmtClock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function formatError(err: { code: string; message: string; details?: unknown } | null): string {
  if (!err) return 'Request failed.';
  const d = err.details as { fieldErrors?: Record<string, string[]>; formErrors?: string[] } | undefined;
  const fields = d?.fieldErrors ? Object.entries(d.fieldErrors).map(([k, v]) => `${k}: ${v.join(', ')}`) : [];
  return [err.message, ...(d?.formErrors ?? []), ...fields].join(' ');
}

function describeEvent(e: TripEventRecord): string {
  const p = e.payload as Record<string, unknown>;
  const parts: string[] = [e.source];
  if (p.from && p.to) parts.push(`${p.from} → ${p.to}`);
  else if (p.to) parts.push(`→ ${p.to}`);
  if (p.reason) parts.push(String(p.reason));
  if (p.attempted) parts.push(`rejected ${p.attempted}`);
  if (e.eventType === 'TRIP_ASSIGNED' && p.routeProvider) parts.push(`route ${p.routeProvider}, ${distanceText(Number(p.distanceM))}`);
  if (e.eventType === 'DISPLAY_STATE_APPLIED') parts.push(`display ${p.appliedPhase} in ${p.latencyMs} ms`);
  return parts.join(' · ');
}
