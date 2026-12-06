import { beforeAll, describe, expect, it } from 'vitest';
import { POST as createTripRoute } from '@/app/api/trips/route';
import { GET as getEvents, POST as postEvent } from '@/app/api/trips/[tripId]/events/route';
import { GET as getRoute } from '@/app/api/trips/[tripId]/route/route';
import { POST as previewRoute } from '@/app/api/routes/preview/route';
import { GET as displayState } from '@/app/api/devices/[deviceId]/display-state/route';
import { createLocationReplay } from '@/domain/navigation/location-replay';
import { prepareRoute } from '@/domain/navigation/maneuver-progress';
import type { Db } from '@/lib/database/db';
import { body, ctx, freshDb, req } from '../helpers/api';
import { BENCH_DEVICE, DEMO_DEVICE, fixtureRoute, loadFixture } from '../helpers/fixtures';

const fx = loadFixture('prd-reference').request;
const createBody = (over: Record<string, unknown> = {}) => ({
  source: 'SIMULATOR',
  deviceId: DEMO_DEVICE,
  pickup: { ...fx.pickup, label: 'Demo pickup' },
  dropoff: { ...fx.dropoff, label: 'T. Nagar' },
  ...over,
});
const send = (tripId: string, payload: Record<string, unknown>) =>
  postEvent(req(`/api/trips/${tripId}/events`, { body: { source: 'SIMULATOR', ...payload } }), ctx({ tripId }));
const state = async (deviceId = DEMO_DEVICE) =>
  body(await displayState(req(`/api/devices/${deviceId}/display-state`), ctx({ deviceId })));

let db: Db;
beforeAll(async () => {
  db = await freshDb();
});

describe('POST /api/trips (TRP-01)', () => {
  it('creates an ASSIGNED trip with a stored route and events', async () => {
    const res = await createTripRoute(req('/api/trips', { body: createBody() }));
    expect(res.status).toBe(201);
    const b = await body(res);
    expect(b.status).toBe('ASSIGNED');
    expect(b.source).toBe('SIMULATOR');
    expect(b.tripId).toMatch(/^[0-9a-f-]{36}$/);
    const events = await body(await getEvents(req(`/api/trips/${b.tripId}/events`), ctx({ tripId: b.tripId })));
    expect(events.events.map((e: { eventType: string }) => e.eventType)).toEqual(['TRIP_ASSIGNED']);
    const route = await body(await getRoute(req(`/api/trips/${b.tripId}/route`), ctx({ tripId: b.tripId })));
    expect(route.route.steps.length).toBe(fixtureRoute().steps.length);
    const s = await state();
    expect(s.phase).toBe('ASSIGNED');
    expect(s.routeRef.tripId).toBe(b.tripId);
    // cancel to leave the device free for the next tests
    expect((await send(b.tripId, { type: 'TRIP_CANCELLED' })).status).toBe(200);
  });

  it('rejects invalid payloads with structured errors', async () => {
    for (const bad of [
      createBody({ dropoff: undefined }),
      createBody({ pickup: { lat: 200, lng: 80 } }),
      createBody({ dropoff: { ...fx.pickup } }),
      '{not json',
    ]) {
      const res = await createTripRoute(req('/api/trips', { body: bad }));
      expect(res.status).toBe(400);
      const b = await body(res);
      expect(['VALIDATION_FAILED', 'INVALID_JSON']).toContain(b.error.code);
      expect(typeof b.error.message).toBe('string');
    }
  });

  it('refuses unauthorised provider sources (INT-03)', async () => {
    const res = await createTripRoute(req('/api/trips', { body: createBody({ source: 'UBER_APPROVED' }) }));
    expect(res.status).toBe(403);
    expect((await body(res)).error.code).toBe('PROVIDER_NOT_AUTHORISED');
  });

  it('returns 404 for an unknown device', async () => {
    const res = await createTripRoute(req('/api/trips', { body: createBody({ deviceId: '00000000-0000-0000-0000-0000000000ff' }) }));
    expect(res.status).toBe(404);
  });

  it('records route failures and returns a recoverable error', async () => {
    const res = await createTripRoute(
      req('/api/trips', { body: createBody({ deviceId: BENCH_DEVICE, dropoff: { lat: 13.05, lng: 80.2 } }) }),
    );
    expect(res.status).toBe(422);
    expect((await body(res)).error.code).toBe('ROUTE_NO_ROUTE');
    const rows = await db.query<{ n: string | number }>(`select count(*) as n from trip_events where event_type = 'ROUTE_REQUEST_FAILED'`);
    expect(Number(rows[0]!.n)).toBe(1);
  });

  it('route preview returns distance and duration (TRP-04)', async () => {
    const res = await previewRoute(req('/api/routes/preview', { body: { pickup: fx.pickup, dropoff: fx.dropoff } }));
    expect(res.status).toBe(200);
    const b = await body(res);
    expect(b.route.distanceM).toBeGreaterThan(1000);
    expect(b.route.durationS).toBeGreaterThan(60);
  });

  it('one active trip per device; replaceActive cancels the old one (Journey D)', async () => {
    const first = await body(await createTripRoute(req('/api/trips', { body: createBody() })));
    const conflict = await createTripRoute(req('/api/trips', { body: createBody() }));
    expect(conflict.status).toBe(409);
    expect((await body(conflict)).error.details.activeTripId).toBe(first.tripId);
    const second = await body(await createTripRoute(req('/api/trips', { body: createBody({ replaceActive: true }) })));
    expect(second.replacedTripId).toBe(first.tripId);
    const old = await db.query<{ status: string; end_reason: string }>(`select status, end_reason from trips where id = $1`, [first.tripId]);
    expect(old[0]).toEqual({ status: 'CANCELLED', end_reason: 'REPLACED' });
    const s = await state();
    expect(s.trip.id).toBe(second.tripId);
    await send(second.tripId, { type: 'TRIP_CANCELLED' });
  });
});

describe('trip lifecycle (TRP-02, TRP-03, DSP-06)', () => {
  it('runs start → pause → resume → geofence arrival → complete, with display following', async () => {
    const { tripId } = await body(await createTripRoute(req('/api/trips', { body: createBody() })));

    // Invalid transition from ASSIGNED is rejected and logged as a security event.
    const bad = await send(tripId, { type: 'TRIP_COMPLETED' });
    expect(bad.status).toBe(409);
    expect((await body(bad)).error.code).toBe('INVALID_TRANSITION');

    // Locations before start are refused.
    expect((await send(tripId, { type: 'LOCATION_UPDATED', payload: fx.pickup })).status).toBe(409);

    expect((await body(await send(tripId, { type: 'TRIP_STARTED' }))).status).toBe('NAVIGATING');
    let s = await state();
    expect(s.phase).toBe('NAVIGATING');
    expect(s.position).toBeNull(); // no fabricated GPS before the first fix

    const prepared = prepareRoute(fixtureRoute());
    const replay = createLocationReplay(prepared);
    const sample = (t: number) => {
      const p = replay.sampleAt(t);
      return { lat: p.position[1], lng: p.position[0], headingDeg: Math.round(p.headingDeg), speedMps: p.speedMps };
    };

    const r1 = await body(await send(tripId, { type: 'LOCATION_UPDATED', payload: sample(30) }));
    expect(r1.status).toBe('NAVIGATING');
    s = await state();
    expect(s.progress.next.stepIndex).toBeGreaterThan(0);
    expect(s.progress.remainingDistanceM).toBeLessThan(prepared.totalM);

    expect((await body(await send(tripId, { type: 'TRIP_PAUSED' }))).paused).toBe(true);
    expect((await state()).trip.paused).toBe(true);
    const whilePaused = await send(tripId, { type: 'LOCATION_UPDATED', payload: sample(60) });
    expect(whilePaused.status).toBe(409);
    expect((await body(whilePaused)).error.code).toBe('LOCATION_NOT_ACCEPTED');
    expect((await body(await send(tripId, { type: 'TRIP_RESUMED' }))).paused).toBe(false);

    // Replay to the destination: server detects the geofence and moves to ARRIVED.
    let last: { status: string } = { status: 'NAVIGATING' };
    for (let t = 60; t <= replay.totalTimeS + 1; t += 20) {
      last = await body(await send(tripId, { type: 'LOCATION_UPDATED', payload: sample(Math.min(t, replay.totalTimeS)) }));
      if (last.status === 'ARRIVED') break;
    }
    if (last.status !== 'ARRIVED') last = await body(await send(tripId, { type: 'LOCATION_UPDATED', payload: sample(replay.totalTimeS) }));
    expect(last.status).toBe('ARRIVED');
    expect((await state()).phase).toBe('ARRIVED');

    expect((await body(await send(tripId, { type: 'TRIP_COMPLETED' }))).status).toBe('COMPLETED');
    s = await state();
    expect(s.phase).toBe('COMPLETED');
    expect(s.routeRef).toBeNull();
    expect(s.progress).toBeNull();

    // Terminal: no further transitions.
    expect((await send(tripId, { type: 'TRIP_CANCELLED' })).status).toBe(409);

    const timeline = await body(await getEvents(req(`/api/trips/${tripId}/events`), ctx({ tripId })));
    const types = timeline.events.map((e: { eventType: string }) => e.eventType);
    expect(types).toEqual([
      'TRIP_ASSIGNED',
      'SECURITY_INVALID_TRANSITION',
      'TRIP_STARTED',
      'TRIP_PAUSED',
      'TRIP_RESUMED',
      'TRIP_ARRIVED',
      'TRIP_COMPLETED',
      'SECURITY_INVALID_TRANSITION',
    ]);
    const arrived = timeline.events.find((e: { eventType: string }) => e.eventType === 'TRIP_ARRIVED');
    expect(arrived.payload.reason).toBe('GEOFENCE');
    for (const e of timeline.events) expect(e.occurredAt).toMatch(/Z$/);
  });

  it('cancellation clears route and guidance from the display (Journey D)', async () => {
    // Wait out the previous trip's terminal hold is not required: a new active trip takes precedence.
    const { tripId } = await body(await createTripRoute(req('/api/trips', { body: createBody() })));
    await send(tripId, { type: 'TRIP_STARTED' });
    await send(tripId, { type: 'LOCATION_UPDATED', payload: { lat: fx.pickup.lat, lng: fx.pickup.lng } });
    expect((await state()).progress).not.toBeNull();
    const res = await body(await send(tripId, { type: 'TRIP_CANCELLED', payload: { reason: 'Passenger no-show (simulated)' } }));
    expect(res.status).toBe('CANCELLED');
    const s = await state();
    expect(s.phase).toBe('CANCELLED');
    expect(s.trip.endReason).toBe('Passenger no-show (simulated)');
    expect(s.routeRef).toBeNull();
    expect(s.progress).toBeNull();
    expect(s.position).toBeNull();
  });

  it('rejects timestamps far in the future', async () => {
    const { tripId } = await body(await createTripRoute(req('/api/trips', { body: createBody({ deviceId: BENCH_DEVICE }) })));
    const res = await send(tripId, { type: 'TRIP_STARTED', occurredAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(res.status).toBe(400);
    expect((await body(res)).error.code).toBe('TIMESTAMP_IN_FUTURE');
    await send(tripId, { type: 'TRIP_ERROR', payload: { reason: 'test cleanup' } });
  });
});
