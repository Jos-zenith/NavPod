import 'server-only';
import { authConfig } from '@/lib/auth/session';
import { configuredRouteProviderId } from '@/lib/routing/route-provider';

/** Non-secret runtime summary shown to operators so the environment is never ambiguous. */
export function runtimeSummary() {
  const routeProvider = configuredRouteProviderId();
  const mapboxConfigured = !!(process.env.MAPBOX_SERVER_TOKEN?.trim() || process.env.NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN?.trim());
  return {
    routeProvider,
    routeProviderLabel:
      routeProvider === 'mapbox'
        ? mapboxConfigured
          ? 'Mapbox Directions'
          : 'Mapbox Directions — token missing'
        : routeProvider === 'osrm-demo'
          ? 'OSRM public demo server (development only)'
          : 'Recorded OSRM fixtures (seeded trips only)',
    routeProviderReady: routeProvider !== 'mapbox' || mapboxConfigured,
    mapRenderer: process.env.NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN?.trim() ? ('mapbox-gl' as const) : ('schematic' as const),
    database: process.env.DATABASE_URL?.trim() ? ('postgres' as const) : ('pglite' as const),
    authMode: authConfig().mode,
    demoMode: (process.env.POC_DEMO_MODE ?? 'true') !== 'false',
  };
}
export type RuntimeSummary = ReturnType<typeof runtimeSummary>;
