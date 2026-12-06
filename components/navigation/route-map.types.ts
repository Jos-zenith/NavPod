import type { LngLat } from '@/domain/navigation/geo';

export interface RouteMapProps {
  geometry: LngLat[];
  position: { lat: number; lng: number; headingDeg: number | null } | null;
  /** Distance travelled along the route (m); splits travelled / remaining styling. */
  alongM?: number | null;
  nextManeuver?: LngLat | null;
  mode: 'follow' | 'overview';
  /** Position is stale (GPS or connection): drawn hollow / muted. */
  stale?: boolean;
  theme?: 'DAY' | 'NIGHT';
  className?: string;
}
