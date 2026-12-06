import 'server-only';
import { assertSourceEnabled } from '@/adapters/trip-source';
import { computeProgress, prepareRoute } from '@/domain/navigation/maneuver-progress';
import { RouteError, type NormalizedRoute, type RouteRequest } from '@/domain/navigation/route.types';
import { applyTripEvent } from '@/domain/trips/trip-state-machine';
import { isTerminal, type EventSource, type Trip, type TripTransitionEvent } from '@/domain/trips/trip.types';
import { MAX_FUTURE_SKEW_MS, type CreateTripInput, type TripEventInput } from '@/domain/trips/trip-validation';
import { getDb, type Queryable } from '@/lib/database/db';
import {
  bumpStateVersion,
  getActiveTripForDevice,
  getDevice,
  getTrip,
  getTripRoute,
  insertEvent,
  insertTrip,
  updateTripLocation,
  updateTripState,
} from '@/lib/database/repositories';
import { ApiError } from '@/lib/http/api';
import { notifyDevice } from '@/lib/realtime/bus';
import { fetchRoute, getRouteProvider } from '@/lib/routing/route-provider';

/** Requests a route and records the outcome (success or failure) for reliability metrics. */
export async function requestRoute(
  req: RouteRequest,
  ctx: { stage: 'preview' | 'trip'; deviceId: string | null },
): Promise<NormalizedRoute> {
  const db = await getDb();
  const started = Date.now();
  try {
    const route = await fetchRoute(req);
    await insertEvent(db, {
      tripId: null,
      deviceId: ctx.deviceId,
      eventType: 'ROUTE_LOADED',
      source: 'WEB_APP',
      payload: {
        stage: ctx.stage,
        provider: route.provider,
        distanceM: route.distanceM,
        durationS: route.durationS,
        steps: route.steps.length,
        elapsedMs: Date.now() - started,
      },
    });
    return route;
  } catch (err) {
    const e =
      err instanceof RouteError ? err : new RouteError('Route request failed.', 'UPSTREAM_ERROR', getRouteProvider().id);
    await insertEvent(db, {
      tripId: null,
      deviceId: ctx.deviceId,
      eventType: 'ROUTE_REQUEST_FAILED',
      source: 'WEB_APP',
      payload: { stage: ctx.stage, provider: e.provider, code: e.code, message: e.message, httpStatus: e.httpStatus ?? null },
    });
    throw e;
  }
}

export async function createTrip(input: CreateTripInput): Promise<{ trip: Trip; replacedTripId: string | null }> {
  const adapter = assertSourceEnabled(input.source);
  const db = await getDb();
  const device = await getDevice(db, input.deviceId);
  if (!device) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device does not exist.');

  // Fast-fail before spending a route request.
  const existing = await getActiveTripForDevice(db, input.deviceId);
  if (existing && !input.replaceActive) {
    throw new ApiError(409, 'ACTIVE_TRIP_EXISTS', 'Device already has an active trip. Cancel it or set replaceActive.', {
      activeTripId: existing.id,
    });
  }

  const route = await requestRoute({ pickup: input.pickup, dropoff: input.dropoff }, { stage: 'trip', deviceId: input.deviceId });

  let result: { trip: Trip; replacedTripId: string | null };
  try {
    result = await db.tx(async (q) => {
      await getDevice(q, input.deviceId, true); // serialise trip creation per device
      const active = await getActiveTripForDevice(q, input.deviceId, true);
      let replacedTripId: string | null = null;
      if (active) {
        if (!input.replaceActive) {
          throw new ApiError(409, 'ACTIVE_TRIP_EXISTS', 'Device already has an active trip.', { activeTripId: active.id });
        }
        await updateTripState(q, active.id, {
          status: 'CANCELLED',
          pausedAt: null,
          endedAt: new Date().toISOString(),
          endReason: 'REPLACED',
        });
        await insertEvent(q, {
          tripId: active.id,
          deviceId: input.deviceId,
          eventType: 'TRIP_CANCELLED',
          source: 'WEB_APP',
          payload: { from: active.status, to: 'CANCELLED', reason: 'REPLACED' },
        });
        replacedTripId = active.id;
      }
      const trip = await insertTrip(q, {
        source: input.source,
        deviceId: input.deviceId,
        pickup: input.pickup,
        dropoff: input.dropoff,
        route,
      });
      await insertEvent(q, {
        tripId: trip.id,
        deviceId: trip.deviceId,
        eventType: 'TRIP_ASSIGNED',
        source: input.source === 'SIMULATOR' ? 'SIMULATOR' : 'WEB_APP',
        payload: {
          to: 'ASSIGNED',
          tripSource: input.source,
          simulated: adapter.simulated,
          routeProvider: route.provider,
          distanceM: route.distanceM,
          durationS: route.durationS,
          replacedTripId,
        },
      });
      await bumpStateVersion(q, trip.deviceId);
      return { trip, replacedTripId };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ApiError(409, 'ACTIVE_TRIP_EXISTS', 'Another trip was created for this device concurrently.');
    }
    throw err;
  }
  notifyDevice(input.deviceId);
  return result;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

function checkSkew(occurredAt: string | undefined) {
  if (occurredAt && Date.parse(occurredAt) - Date.now() > MAX_FUTURE_SKEW_MS) {
    throw new ApiError(400, 'TIMESTAMP_IN_FUTURE', 'occurredAt is too far in the future.');
  }
}

export async function handleTripEvent(tripId: string, input: TripEventInput) {
  checkSkew(input.occurredAt);
  if (input.source === 'UBER_APPROVED' || input.source === 'OLA_APPROVED') {
    assertSourceEnabled(input.source); // always throws while provider adapters are disabled
  }
  switch (input.type) {
    case 'LOCATION_UPDATED':
      return recordLocation(tripId, input.payload, input.source, input.occurredAt);
    case 'GPS_INTERRUPTION_SIMULATED':
    case 'GPS_RESTORED':
      return recordAnnotation(tripId, input.type, input.source, input.occurredAt);
    default:
      return transitionTrip(tripId, input.type, input.source, input.payload, input.occurredAt);
  }
}

async function recordAnnotation(
  tripId: string,
  type: 'GPS_INTERRUPTION_SIMULATED' | 'GPS_RESTORED',
  source: EventSource,
  occurredAt?: string,
) {
  const db = await getDb();
  const trip = await getTrip(db, tripId);
  if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip does not exist.');
  if (isTerminal(trip.status)) throw new ApiError(409, 'TRIP_ENDED', `Trip is ${trip.status}.`);
  const event = await insertEvent(db, { tripId, deviceId: trip.deviceId, eventType: type, source, occurredAt });
  return { trip, event };
}

export async function transitionTrip(
  tripId: string,
  type: TripTransitionEvent,
  source: EventSource,
  payload: { reason?: string } = {},
  occurredAt?: string,
) {
  const db = await getDb();
  const outcome = await db.tx(async (q) => {
    const trip = await getTrip(q, tripId, true);
    if (!trip) return { kind: 'not_found' as const };
    const res = applyTripEvent({ status: trip.status, paused: trip.pausedAt !== null }, type);
    if (!res.ok) return { kind: 'invalid' as const, trip, reason: res.reason };
    const now = new Date().toISOString();
    const terminal = isTerminal(res.next.status);
    const updated = await updateTripState(q, trip.id, {
      status: res.next.status,
      pausedAt: res.next.paused ? now : null,
      startedAt: type === 'TRIP_STARTED' ? now : undefined,
      endedAt: terminal ? now : undefined,
      endReason: terminal ? (payload.reason ?? defaultEndReason(type, source)) : undefined,
    });
    const event = await insertEvent(q, {
      tripId: trip.id,
      deviceId: trip.deviceId,
      eventType: type,
      source,
      occurredAt,
      payload: { from: trip.status, to: res.next.status, paused: res.next.paused, ...payload },
    });
    await bumpStateVersion(q, trip.deviceId);
    return { kind: 'ok' as const, trip: updated, event };
  });

  if (outcome.kind === 'not_found') throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip does not exist.');
  if (outcome.kind === 'invalid') {
    await insertEvent(db, {
      tripId: outcome.trip.id,
      deviceId: outcome.trip.deviceId,
      eventType: 'SECURITY_INVALID_TRANSITION',
      source,
      payload: { attempted: type, status: outcome.trip.status, reason: outcome.reason },
    });
    throw new ApiError(409, 'INVALID_TRANSITION', outcome.reason, { status: outcome.trip.status });
  }
  notifyDevice(outcome.trip.deviceId);
  return { trip: outcome.trip, event: outcome.event };
}

function defaultEndReason(type: TripTransitionEvent, source: EventSource): string {
  if (type === 'TRIP_COMPLETED') return 'COMPLETED';
  if (type === 'TRIP_ERROR') return 'ERROR';
  return source === 'SIMULATOR' ? 'CANCELLED_BY_OPERATOR' : 'CANCELLED';
}

export async function recordLocation(
  tripId: string,
  loc: { lat: number; lng: number; headingDeg?: number | null; speedMps?: number | null },
  source: EventSource,
  occurredAt?: string,
) {
  const db = await getDb();
  const route = await getTripRoute(db, tripId);
  const outcome = await db.tx(async (q: Queryable) => {
    const trip = await getTrip(q, tripId, true);
    if (!trip) return { kind: 'not_found' as const };
    const accepting = (trip.status === 'NAVIGATING' && !trip.pausedAt) || trip.status === 'ARRIVED';
    if (!accepting) return { kind: 'rejected' as const, trip };
    if (!route) return { kind: 'no_route' as const, trip };

    const prevAlong = (trip.lastLocation as { alongM?: number } | null)?.alongM;
    const progress = computeProgress(prepareRoute(route), [loc.lng, loc.lat], prevAlong);
    // Freshness is judged on server receive time so client clock skew cannot make stale data look live.
    const recordedAt = new Date().toISOString();
    await updateTripLocation(q, trip.id, {
      lat: loc.lat,
      lng: loc.lng,
      headingDeg: loc.headingDeg ?? null,
      speedMps: loc.speedMps ?? null,
      recordedAt,
      alongM: progress.alongM,
    });
    const event = await insertEvent(q, {
      tripId: trip.id,
      deviceId: trip.deviceId,
      eventType: 'LOCATION_UPDATED',
      source,
      occurredAt,
      payload: {
        lat: loc.lat,
        lng: loc.lng,
        headingDeg: loc.headingDeg ?? null,
        speedMps: loc.speedMps ?? null,
        alongM: Math.round(progress.alongM),
        offsetM: Math.round(progress.offsetM * 10) / 10,
        nextStepIndex: progress.next?.stepIndex ?? null,
      },
    });
    let current = trip;
    if (trip.status === 'NAVIGATING' && progress.arrived) {
      current = await updateTripState(q, trip.id, { status: 'ARRIVED', pausedAt: null });
      await insertEvent(q, {
        tripId: trip.id,
        deviceId: trip.deviceId,
        eventType: 'TRIP_ARRIVED',
        source: 'WEB_APP',
        payload: { from: 'NAVIGATING', to: 'ARRIVED', reason: 'GEOFENCE', remainingM: Math.round(progress.remainingDistanceM) },
      });
    }
    await bumpStateVersion(q, trip.deviceId);
    return { kind: 'ok' as const, trip: current, event, progress };
  });

  if (outcome.kind === 'not_found') throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip does not exist.');
  if (outcome.kind === 'no_route') throw new ApiError(409, 'ROUTE_MISSING', 'Trip has no stored route.');
  if (outcome.kind === 'rejected') {
    const t = outcome.trip;
    throw new ApiError(
      409,
      'LOCATION_NOT_ACCEPTED',
      t.pausedAt ? 'Trip is paused; resume before sending locations.' : `Locations are not accepted while ${t.status}.`,
      { status: t.status, paused: t.pausedAt !== null },
    );
  }
  notifyDevice(outcome.trip.deviceId);
  return { trip: outcome.trip, event: outcome.event, progress: outcome.progress };
}
