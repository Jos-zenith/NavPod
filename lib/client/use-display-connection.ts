'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CONNECTION_STALE_AFTER_MS, type DisplayState } from '@/domain/display/display-state';
import { api } from './api-client';

export type ConnectionStatus = 'connecting' | 'live' | 'lost';

interface LossRecord {
  /** Client time of the last message received before the loss. */
  since: number;
  /** Client time at which the CONNECTION LOST state became visible. */
  shownAt: number;
  cause: 'NETWORK' | 'SERVER' | 'UNKNOWN';
}

/**
 * Display ↔ server link. Server-Sent Events carry state + pings; a watchdog marks the link LOST
 * when nothing arrives for CONNECTION_STALE_AFTER_MS (or immediately when the browser goes
 * offline). On recovery the display re-requests the authoritative state before showing it as live.
 */
export function useDisplayConnection(deviceId: string) {
  const [state, setState] = useState<DisplayState | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [lastMessageAt, setLastMessageAt] = useState<number | null>(null);
  const [fatal, setFatal] = useState<{ status: number; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const lastMsg = useRef<number | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const loss = useRef<LossRecord | null>(null);
  const recovering = useRef(false);
  const everLive = useRef(false);
  const es = useRef<EventSource | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoff = useRef(1000);
  const stateRef = useRef<DisplayState | null>(null);
  const disposed = useRef(false);

  const touch = useCallback((serverTime?: string) => {
    const t = Date.now();
    lastMsg.current = t;
    setLastMessageAt(t);
    if (serverTime) setOffsetMs(Date.parse(serverTime) - t);
  }, []);

  const apply = useCallback(
    (s: DisplayState) => {
      stateRef.current = s;
      setState(s);
      touch(s.serverTime);
    },
    [touch],
  );

  const markLost = useCallback((cause: LossRecord['cause']) => {
    if (!everLive.current || loss.current) return;
    loss.current = { since: lastMsg.current ?? Date.now(), shownAt: Date.now(), cause };
    setStatus('lost');
  }, []);

  const recover = useCallback(
    async (reopenedAt: number) => {
      if (!loss.current || recovering.current) return;
      recovering.current = true;
      const res = await api<DisplayState>(`/api/devices/${deviceId}/display-state`);
      recovering.current = false;
      if (!res.ok || !res.data) return; // still unreachable; watchdog keeps LOST visible
      apply(res.data);
      const l = loss.current;
      loss.current = null;
      setStatus('live');
      if (l) {
        const t = Date.now();
        void api(`/api/devices/${deviceId}/host-events`, {
          body: { type: 'STALE_STATE_SHOWN', payload: { shownAfterMs: Math.round(l.shownAt - l.since), phase: res.data.phase, staleDurationMs: Math.round(t - l.shownAt) } },
        });
        void api(`/api/devices/${deviceId}/host-events`, {
          body: { type: 'HOST_RECONNECTED', payload: { downtimeMs: Math.round(t - l.since), recoveryMs: Math.round(t - reopenedAt), cause: l.cause } },
        });
      }
    },
    [apply, deviceId],
  );

  const connectRef = useRef<() => void>(() => {});
  const connect = useCallback(() => {
    if (disposed.current) return;
    es.current?.close();
    const source = new EventSource(`/api/devices/${deviceId}/stream`);
    es.current = source;
    source.onopen = () => {
      backoff.current = 1000;
      if (loss.current) void recover(Date.now());
    };
    source.addEventListener('state', (e) => {
      const s = JSON.parse((e as MessageEvent).data) as DisplayState;
      apply(s);
      everLive.current = true;
      if (!loss.current) setStatus('live');
    });
    source.addEventListener('ping', (e) => touch((JSON.parse((e as MessageEvent).data) as { serverTime: string }).serverTime));
    source.addEventListener('outage', () => {
      markLost('SERVER');
      source.close();
      schedule();
    });
    source.onerror = () => {
      source.close();
      if (!navigator.onLine) markLost('NETWORK');
      schedule();
    };
    function schedule() {
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => connectRef.current(), backoff.current);
      backoff.current = Math.min(backoff.current * 2, 5000);
    }
  }, [apply, deviceId, markLost, recover, touch]);
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  useEffect(() => {
    disposed.current = false;
    let cancelled = false;
    (async () => {
      const res = await api<DisplayState>(`/api/devices/${deviceId}/display-state`);
      if (cancelled) return;
      if (res.ok && res.data) {
        apply(res.data);
        everLive.current = true;
        setStatus('live');
      } else if (res.status === 401 || res.status === 404 || res.status === 400) {
        setFatal({ status: res.status, message: res.error?.message ?? 'Unavailable' });
        return;
      }
      connect();
    })();

    const watchdog = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (lastMsg.current !== null && t - lastMsg.current > CONNECTION_STALE_AFTER_MS) {
        markLost(navigator.onLine ? 'SERVER' : 'NETWORK');
      }
    }, 1000);
    const onOffline = () => markLost('NETWORK');
    const onOnline = () => {
      backoff.current = 1000;
      connect();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      disposed.current = true;
      clearInterval(watchdog);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      es.current?.close();
    };
  }, [apply, connect, deviceId, markLost]);

  return {
    state,
    status,
    fatal,
    lastMessageAt,
    /** Client clock tick (1 Hz) for relative-time rendering. */
    now,
    /** Best estimate of the current server time (ms). */
    serverNow: now + offsetMs,
    serverOffsetMs: offsetMs,
  };
}
