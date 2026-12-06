import 'server-only';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeDirectionsResponse } from '@/domain/navigation/normalize-directions';
import { RouteError, type NormalizedRoute, type RouteProviderId, type RouteRequest } from '@/domain/navigation/route.types';

export interface RouteProvider {
  readonly id: RouteProviderId;
  readonly label: string;
  getRoute(req: RouteRequest): Promise<NormalizedRoute>;
}

const TIMEOUT_MS = 10_000;
const coords = (r: RouteRequest) => `${r.pickup.lng},${r.pickup.lat};${r.dropoff.lng},${r.dropoff.lat}`;

async function fetchJson(url: string, provider: RouteProviderId, headers?: Record<string, string>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new RouteError(
      timeout ? 'Route service timed out.' : 'Route service is unreachable.',
      timeout ? 'TIMEOUT' : 'UPSTREAM_ERROR',
      provider,
    );
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // OSRM uses 400 + code "NoRoute" for unroutable pairs; Mapbox uses 422 / 200 + NoRoute.
    const code = (body as { code?: string } | null)?.code;
    if (code === 'NoRoute' || code === 'NoSegment') {
      throw new RouteError('No drivable route between these points.', 'NO_ROUTE', provider, res.status);
    }
    const msg = (body as { message?: string } | null)?.message;
    throw new RouteError(
      res.status === 401 || res.status === 403
        ? 'Route service rejected the access token.'
        : `Route service error (HTTP ${res.status})${msg ? `: ${msg}` : ''}.`,
      'UPSTREAM_ERROR',
      provider,
      res.status,
    );
  }
  return body;
}

export class MapboxRouteProvider implements RouteProvider {
  readonly id = 'mapbox' as const;
  readonly label = 'Mapbox Directions';
  constructor(private readonly token: string | undefined) {}
  async getRoute(req: RouteRequest) {
    if (!this.token) {
      throw new RouteError(
        'Mapbox is not configured. Set MAPBOX_SERVER_TOKEN (or NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN), or choose another ROUTE_PROVIDER.',
        'NOT_CONFIGURED',
        this.id,
      );
    }
    const url =
      `https://api.mapbox.com/directions/v5/mapbox/driving/${coords(req)}` +
      `?geometries=geojson&overview=full&steps=true&language=en&access_token=${encodeURIComponent(this.token)}`;
    return normalizeDirectionsResponse(await fetchJson(url, this.id), this.id, this.label);
  }
}

export class OsrmDemoRouteProvider implements RouteProvider {
  readonly id = 'osrm-demo' as const;
  readonly label = 'OSRM public demo server (development only)';
  async getRoute(req: RouteRequest) {
    const url = `https://router.project-osrm.org/route/v1/driving/${coords(req)}?geometries=geojson&overview=full&steps=true`;
    const body = await fetchJson(url, this.id, { 'User-Agent': 'ride-navigation-poc/0.1' });
    return normalizeDirectionsResponse(body, this.id, this.label);
  }
}

/** Serves recorded real OSRM responses for the seeded trips only (tests and offline demos). */
export class FixtureRouteProvider implements RouteProvider {
  readonly id = 'fixture' as const;
  readonly label = 'Recorded OSRM fixture (offline)';
  private cache: Promise<{ request: RouteRequest; response: unknown; recordedAt: string }[]> | null = null;

  private load() {
    this.cache ??= (async () => {
      const dir = path.join(process.cwd(), 'tests', 'fixtures', 'routes');
      const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
      return Promise.all(
        files.map(async (f) => {
          const j = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
          return { request: j.request, response: j.response, recordedAt: j._recorded.recordedAt };
        }),
      );
    })();
    return this.cache;
  }

  async getRoute(req: RouteRequest) {
    const close = (a: number, b: number) => Math.abs(a - b) < 1e-5;
    const match = (await this.load()).find(
      (f) =>
        close(f.request.pickup.lat, req.pickup.lat) &&
        close(f.request.pickup.lng, req.pickup.lng) &&
        close(f.request.dropoff.lat, req.dropoff.lat) &&
        close(f.request.dropoff.lng, req.dropoff.lng),
    );
    if (!match) {
      throw new RouteError(
        'No recorded route for these coordinates. The fixture provider only serves the seeded trips.',
        'NO_ROUTE',
        this.id,
      );
    }
    return normalizeDirectionsResponse(match.response, this.id, `${this.label}, recorded ${match.recordedAt.slice(0, 10)}`);
  }
}

// ─── Selection + caching ───────────────────────────────────────────────────

let override: RouteProvider | null = null;
/** Tests only: substitute the provider. */
export function setRouteProviderForTests(p: RouteProvider | null) {
  override = p;
  cache.clear();
}

export function configuredRouteProviderId(): RouteProviderId {
  const v = (process.env.ROUTE_PROVIDER ?? 'mapbox').trim();
  return v === 'osrm-demo' || v === 'fixture' ? v : 'mapbox';
}

export function getRouteProvider(): RouteProvider {
  if (override) return override;
  switch (configuredRouteProviderId()) {
    case 'osrm-demo':
      return new OsrmDemoRouteProvider();
    case 'fixture':
      return (fixtureSingleton ??= new FixtureRouteProvider());
    default:
      return new MapboxRouteProvider(
        process.env.MAPBOX_SERVER_TOKEN?.trim() || process.env.NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN?.trim() || undefined,
      );
  }
}
let fixtureSingleton: FixtureRouteProvider | null = null;

/**
 * Short-lived cache so a preview followed by trip creation does not double-bill the route API.
 * Per-instance only; a cache miss simply re-requests the route.
 */
const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; route: NormalizedRoute }>();

export async function fetchRoute(req: RouteRequest): Promise<NormalizedRoute> {
  const provider = getRouteProvider();
  const key = `${provider.id}|${req.pickup.lat.toFixed(6)},${req.pickup.lng.toFixed(6)}|${req.dropoff.lat.toFixed(6)},${req.dropoff.lng.toFixed(6)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.route;
  const route = await provider.getRoute(req);
  cache.set(key, { at: Date.now(), route });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return route;
}
