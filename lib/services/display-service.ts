import 'server-only';
import { buildDisplayState, type DisplayState } from '@/domain/display/display-state';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import { isTerminal } from '@/domain/trips/trip.types';
import { getDb } from '@/lib/database/db';
import {
  getDevice,
  getLatestTripForDevice,
  getTripRoute,
  latestLifecycleEvent,
  pendingCommands,
} from '@/lib/database/repositories';
import { reconcileDevice, requireDevice } from './device-service';

/** Routes are immutable once stored on a trip, so they can be cached per instance. */
type G = typeof globalThis & { __pocRouteCache?: Map<string, NormalizedRoute> };
const g = globalThis as G;
const routeCache = (g.__pocRouteCache ??= new Map());

export async function getCachedTripRoute(tripId: string): Promise<NormalizedRoute | null> {
  const hit = routeCache.get(tripId);
  if (hit) return hit;
  const route = await getTripRoute(await getDb(), tripId);
  if (route) {
    routeCache.set(tripId, route);
    if (routeCache.size > 100) routeCache.delete(routeCache.keys().next().value!);
  }
  return route;
}

/** Server-authoritative display state for a device (GET /api/devices/{id}/display-state and SSE). */
export async function getDisplayState(deviceId: string): Promise<DisplayState> {
  const db = await getDb();
  let device = await requireDevice(db, deviceId);
  if (await reconcileDevice(db, device)) device = (await getDevice(db, deviceId))!;
  const now = new Date();
  const trip = await getLatestTripForDevice(db, deviceId);
  const route = trip && !isTerminal(trip.status) ? await getCachedTripRoute(trip.id) : null;
  const lastTripEvent = trip ? await latestLifecycleEvent(db, trip.id) : null;
  const pending = await pendingCommands(db, deviceId);
  return buildDisplayState({
    device,
    // Stored status (kept current by reconcileDevice) also reflects explicit link-loss reports.
    peripheralStatus: device.lastSeenAt ? device.status : 'UNKNOWN',
    latestTrip: trip,
    route,
    lastTripEvent,
    host: {
      mockPeripheral: { linked: device.mockConfig.peripheralLinked, ambientLux: device.mockConfig.ambientLux },
      pendingCommands: pending.map((c) => ({ id: c.id, command: c.command, value: c.value, createdAt: c.createdAt })),
    },
    now,
  });
}
