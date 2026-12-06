import { z } from 'zod';
import type { LngLat } from './geo';

export const ROUTE_PROVIDERS = ['mapbox', 'osrm-demo', 'fixture'] as const;
export type RouteProviderId = (typeof ROUTE_PROVIDERS)[number];

export const MANEUVER_TYPES = [
  'depart',
  'arrive',
  'turn',
  'new name',
  'continue',
  'merge',
  'on ramp',
  'off ramp',
  'fork',
  'end of road',
  'roundabout',
  'rotary',
  'roundabout turn',
  'exit roundabout',
  'exit rotary',
  'notification',
  'use lane',
] as const;
export type ManeuverType = (typeof MANEUVER_TYPES)[number];

export const MODIFIERS = [
  'uturn',
  'sharp right',
  'right',
  'slight right',
  'straight',
  'slight left',
  'left',
  'sharp left',
] as const;
export type ManeuverModifier = (typeof MODIFIERS)[number];

const lngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const routeStepSchema = z.object({
  index: z.number().int().nonnegative(),
  maneuverType: z.string(),
  modifier: z.string().nullable(),
  instruction: z.string(),
  roadName: z.string().nullable(),
  exit: z.number().int().nullable(),
  location: lngLat,
  bearingAfter: z.number().nullable(),
  distanceM: z.number().nonnegative(),
  durationS: z.number().nonnegative(),
  /** Distance along the full route geometry at which this step's manoeuvre occurs. */
  startAlongM: z.number().nonnegative(),
});
export type RouteStep = z.infer<typeof routeStepSchema>;

export const normalizedRouteSchema = z.object({
  provider: z.enum(ROUTE_PROVIDERS),
  /** Human-readable attribution of where the route came from. */
  providerLabel: z.string(),
  fetchedAt: z.string(),
  geometry: z.array(lngLat).min(2),
  distanceM: z.number().nonnegative(),
  durationS: z.number().nonnegative(),
  steps: z.array(routeStepSchema).min(2),
});
export type NormalizedRoute = z.infer<typeof normalizedRouteSchema> & { geometry: LngLat[] };

export interface RouteRequest {
  pickup: { lat: number; lng: number };
  dropoff: { lat: number; lng: number };
}

export class RouteError extends Error {
  constructor(
    message: string,
    readonly code: 'NOT_CONFIGURED' | 'NO_ROUTE' | 'UPSTREAM_ERROR' | 'TIMEOUT' | 'INVALID_RESPONSE',
    readonly provider: RouteProviderId,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'RouteError';
  }
}
