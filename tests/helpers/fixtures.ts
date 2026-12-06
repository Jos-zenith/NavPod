import { readFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeDirectionsResponse } from '@/domain/navigation/normalize-directions';
import type { NormalizedRoute } from '@/domain/navigation/route.types';

export const DEMO_DEVICE = '00000000-0000-0000-0000-000000000001';
export const BENCH_DEVICE = '00000000-0000-0000-0000-000000000002';

export function loadFixture(id: string) {
  return JSON.parse(readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'routes', `${id}.json`), 'utf8')) as {
    request: { pickup: { lat: number; lng: number }; dropoff: { lat: number; lng: number } };
    response: unknown;
  };
}

export function fixtureRoute(id = 'prd-reference'): NormalizedRoute {
  return normalizeDirectionsResponse(loadFixture(id).response, 'fixture', 'test fixture', new Date('2026-12-06T00:00:00Z'));
}
