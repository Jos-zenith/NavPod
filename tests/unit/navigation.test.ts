import { describe, expect, it } from 'vitest';
import { cardinal, generateInstruction } from '@/domain/navigation/instructions';
import { createLocationReplay } from '@/domain/navigation/location-replay';
import { ARRIVAL_RADIUS_M, computeProgress, prepareRoute } from '@/domain/navigation/maneuver-progress';
import { normalizeDirectionsResponse } from '@/domain/navigation/normalize-directions';
import { haversineM, projectOntoPolyline } from '@/domain/navigation/geo';
import { RouteError } from '@/domain/navigation/route.types';
import { fixtureRoute, loadFixture } from '../helpers/fixtures';

const FIXTURES = ['prd-reference', 'central-marina', 'annanagar-egmore', 'guindy-airport', 'mylapore-besant'];

describe('normalizeDirectionsResponse (recorded OSRM responses)', () => {
  it.each(FIXTURES)('%s: produces a consistent route', (id) => {
    const route = fixtureRoute(id);
    const raw = (loadFixture(id).response as { routes: { distance: number; legs: { steps: unknown[] }[] }[] }).routes[0]!;
    expect(route.steps.length).toBe(raw.legs[0]!.steps.length);
    expect(route.steps[0]!.maneuverType).toBe('depart');
    expect(route.steps.at(-1)!.maneuverType).toBe('arrive');
    // Manoeuvre positions along the route are monotonic and span the whole geometry.
    const prepared = prepareRoute(route);
    for (let i = 1; i < route.steps.length; i++) {
      expect(route.steps[i]!.startAlongM).toBeGreaterThanOrEqual(route.steps[i - 1]!.startAlongM);
    }
    expect(route.steps.at(-1)!.startAlongM).toBeCloseTo(prepared.totalM, 3);
    // Our haversine length agrees with the provider's distance to within 1%.
    expect(Math.abs(prepared.totalM - raw.distance) / raw.distance).toBeLessThan(0.01);
    // Every manoeuvre lies on the route line.
    for (const s of route.steps) {
      expect(projectOntoPolyline(route.geometry, prepared.cumulative, s.location).offsetM).toBeLessThan(5);
    }
    for (const s of route.steps) expect(s.instruction.length).toBeGreaterThan(3);
  });

  it('prefers provider instruction text when present (Mapbox shape)', () => {
    const body = structuredClone(loadFixture('prd-reference').response) as {
      routes: { legs: { steps: { maneuver: { instruction?: string } }[] }[] }[];
    };
    body.routes[0]!.legs[0]!.steps[1]!.maneuver.instruction = 'Turn left onto Khader Nawaz Khan Road';
    const route = normalizeDirectionsResponse(body, 'mapbox', 'Mapbox Directions');
    expect(route.steps[1]!.instruction).toBe('Turn left onto Khader Nawaz Khan Road');
    expect(route.provider).toBe('mapbox');
  });

  it('rejects NoRoute and malformed responses with typed errors', () => {
    expect(() => normalizeDirectionsResponse({ code: 'NoRoute', routes: [] }, 'osrm-demo', 'x')).toThrowError(RouteError);
    try {
      normalizeDirectionsResponse({ code: 'NoRoute', routes: [] }, 'osrm-demo', 'x');
    } catch (e) {
      expect((e as RouteError).code).toBe('NO_ROUTE');
    }
    try {
      normalizeDirectionsResponse({ nonsense: true }, 'osrm-demo', 'x');
    } catch (e) {
      expect((e as RouteError).code).toBe('INVALID_RESPONSE');
    }
  });
});

describe('generateInstruction', () => {
  it('covers the common manoeuvre types', () => {
    expect(generateInstruction({ type: 'turn', modifier: 'left', name: 'Anna Salai', exit: null, bearingAfter: null })).toBe(
      'Turn left onto Anna Salai',
    );
    expect(generateInstruction({ type: 'turn', modifier: 'uturn', name: null, exit: null, bearingAfter: null })).toBe('Make a U-turn');
    expect(generateInstruction({ type: 'depart', modifier: null, name: 'X Road', exit: null, bearingAfter: 90 })).toBe('Head east on X Road');
    expect(generateInstruction({ type: 'roundabout', modifier: 'right', name: 'Y', exit: 2, bearingAfter: null })).toBe(
      'At the roundabout, take the second exit onto Y',
    );
    expect(generateInstruction({ type: 'arrive', modifier: 'left', name: null, exit: null, bearingAfter: null })).toBe(
      'Arrive at destination, on the left',
    );
    expect(generateInstruction({ type: 'fork', modifier: 'slight right', name: null, exit: null, bearingAfter: null })).toBe(
      'Keep right at the fork',
    );
    expect(cardinal(359)).toBe('north');
    expect(cardinal(225)).toBe('southwest');
  });
});

describe('computeProgress', () => {
  const route = fixtureRoute('prd-reference');
  const prepared = prepareRoute(route);

  it('at the start, the next manoeuvre is step 1', () => {
    const p = computeProgress(prepared, route.geometry[0]!);
    expect(p.alongM).toBeCloseTo(0, 1);
    expect(p.next!.stepIndex).toBe(1);
    expect(p.next!.distanceM).toBeCloseTo(route.steps[1]!.startAlongM, 1);
    expect(p.arrived).toBe(false);
    expect(p.remainingDurationS).toBeCloseTo(route.steps.reduce((a, s) => a + s.durationS, 0), 0);
  });

  it('just past a manoeuvre, the next manoeuvre advances', () => {
    const replay = createLocationReplay(prepared);
    const s3 = route.steps[3]!;
    const t = replay.timeAtAlong(s3.startAlongM + 5);
    const p = computeProgress(prepared, replay.sampleAt(t).position);
    expect(p.currentStepIndex).toBe(3);
    expect(p.next!.stepIndex).toBe(4);
    expect(p.next!.distanceM).toBeCloseTo(route.steps[4]!.startAlongM - (s3.startAlongM + 5), 0);
  });

  it('at the destination, reports arrival with zero remaining time', () => {
    const p = computeProgress(prepared, route.geometry.at(-1)!);
    expect(p.arrived).toBe(true);
    expect(p.remainingDistanceM).toBeLessThanOrEqual(ARRIVAL_RADIUS_M);
    expect(p.remainingDurationS).toBe(0);
    expect(p.next!.maneuverType).toBe('arrive');
  });

  it('flags positions far from the route as off-route', () => {
    const [lng, lat] = route.geometry[10]!;
    const p = computeProgress(prepared, [lng + 0.002, lat + 0.002]);
    expect(p.offRoute).toBe(true);
  });
});

describe('createLocationReplay', () => {
  it.each(FIXTURES)('%s: deterministic, monotonic and on-route', (id) => {
    const prepared = prepareRoute(fixtureRoute(id));
    const replay = createLocationReplay(prepared);
    const a = replay.sampleAt(42.5);
    const b = replay.sampleAt(42.5);
    expect(a).toEqual(b);
    let prev = -1;
    for (let t = 0; t <= replay.totalTimeS + 5; t += 3) {
      const s = replay.sampleAt(t);
      expect(s.alongM).toBeGreaterThanOrEqual(prev);
      prev = s.alongM;
      expect(projectOntoPolyline(prepared.route.geometry, prepared.cumulative, s.position).offsetM).toBeLessThan(1);
    }
    const end = replay.sampleAt(replay.totalTimeS);
    expect(end.done).toBe(true);
    expect(haversineM(end.position, prepared.route.geometry.at(-1)!)).toBeLessThan(1);
    // Replay duration follows the route service's own estimate (within 2%).
    const routeDuration = prepared.route.steps.reduce((acc, s) => acc + s.durationS, 0);
    expect(Math.abs(replay.totalTimeS - routeDuration) / routeDuration).toBeLessThan(0.02);
  });

  it('timeAtAlong is the inverse of sampleAt', () => {
    const replay = createLocationReplay(prepareRoute(fixtureRoute()));
    for (const t of [0, 10, 100, 250]) {
      const s = replay.sampleAt(t);
      expect(replay.timeAtAlong(s.alongM)).toBeCloseTo(t, 3);
    }
  });
});
