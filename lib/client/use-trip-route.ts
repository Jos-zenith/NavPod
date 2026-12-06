'use client';

import { useEffect, useState } from 'react';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import { api } from './api-client';

const memory = new Map<string, NormalizedRoute>();
const storageKey = (tripId: string) => `poc:route:${tripId}`;

function readStored(tripId: string): NormalizedRoute | null {
  try {
    const raw = window.localStorage.getItem(storageKey(tripId));
    return raw ? (JSON.parse(raw) as NormalizedRoute) : null;
  } catch {
    return null;
  }
}

function store(tripId: string, route: NormalizedRoute) {
  try {
    // Keep only the current trip's route (continuity across a reload during a short outage).
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith('poc:route:') && k !== storageKey(tripId)) window.localStorage.removeItem(k);
    }
    window.localStorage.setItem(storageKey(tripId), JSON.stringify(route));
  } catch {
    /* storage unavailable: in-memory cache still works */
  }
}

/** Fetches a trip's route once and caches it (memory + localStorage). */
export function useTripRoute(tripId: string | null) {
  const [route, setRoute] = useState<{ tripId: string; route: NormalizedRoute } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tripId) return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      if (cancelled) return;
      const cached = memory.get(tripId) ?? readStored(tripId);
      if (cached) {
        memory.set(tripId, cached);
        setRoute({ tripId, route: cached });
        return;
      }
      const res = await api<{ route: NormalizedRoute }>(`/api/trips/${tripId}/route`);
      if (cancelled) return;
      if (res.ok && res.data) {
        memory.set(tripId, res.data.route);
        store(tripId, res.data.route);
        setRoute({ tripId, route: res.data.route });
        setError(null);
      } else {
        setError(res.error?.message ?? 'Route unavailable');
        attempt++;
        timer = setTimeout(() => void load(), Math.min(1000 * 2 ** attempt, 8000));
      }
    };
    timer = setTimeout(() => void load(), 0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tripId]);

  // Never return a route for a different trip than requested.
  return { route: route && route.tripId === tripId ? route.route : null, error: tripId ? error : null };
}
