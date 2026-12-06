import { z } from 'zod';
import { cumulativeDistances, projectOntoPolyline, type LngLat } from './geo';
import { generateInstruction } from './instructions';
import { RouteError, type NormalizedRoute, type RouteProviderId, type RouteStep } from './route.types';

/**
 * Normalises an OSRM-compatible directions response. Mapbox Directions v5 and OSRM v5 share this
 * shape (Mapbox adds `maneuver.instruction`). Requests must use geometries=geojson&steps=true&overview=full.
 */

const coord = z.tuple([z.number(), z.number()]);

const directionsResponseSchema = z.object({
  code: z.string(),
  message: z.string().optional(),
  routes: z
    .array(
      z.object({
        distance: z.number(),
        duration: z.number(),
        geometry: z.object({ type: z.literal('LineString'), coordinates: z.array(coord).min(2) }),
        legs: z
          .array(
            z.object({
              steps: z.array(
                z.object({
                  distance: z.number(),
                  duration: z.number(),
                  name: z.string().optional().default(''),
                  ref: z.string().optional(),
                  maneuver: z.object({
                    type: z.string(),
                    modifier: z.string().optional(),
                    location: coord,
                    bearing_after: z.number().optional(),
                    exit: z.number().optional(),
                    instruction: z.string().optional(),
                  }),
                }),
              ),
            }),
          )
          .min(1),
      }),
    )
    .optional(),
});

export function normalizeDirectionsResponse(
  body: unknown,
  provider: RouteProviderId,
  providerLabel: string,
  fetchedAt: Date = new Date(),
): NormalizedRoute {
  const parsed = directionsResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new RouteError('Route service returned an unexpected response shape.', 'INVALID_RESPONSE', provider);
  }
  const data = parsed.data;
  if (data.code !== 'Ok' || !data.routes?.length) {
    const noRoute = data.code === 'NoRoute' || data.code === 'NoSegment' || !data.routes?.length;
    throw new RouteError(
      data.message ?? `Route service returned code ${data.code}.`,
      noRoute ? 'NO_ROUTE' : 'UPSTREAM_ERROR',
      provider,
    );
  }
  const r = data.routes[0]!;
  const geometry = r.geometry.coordinates.map((c) => [c[0], c[1]] as LngLat);
  const cumulative = cumulativeDistances(geometry);
  const total = cumulative[cumulative.length - 1]!;

  // Multi-leg routes are flattened; intermediate 'arrive' steps become waypoint notifications.
  const rawSteps = r.legs.flatMap((leg, legIndex) =>
    leg.steps.map((s) => ({ ...s, isFinalLeg: legIndex === r.legs.length - 1 })),
  );

  let prevAlong = 0;
  const steps: RouteStep[] = rawSteps.map((s, index) => {
    const location: LngLat = [s.maneuver.location[0], s.maneuver.location[1]];
    let startAlongM: number;
    if (index === 0) startAlongM = 0;
    else if (index === rawSteps.length - 1) startAlongM = total;
    else {
      // Monotonic projection: a manoeuvre can never occur before the previous one.
      const proj = projectOntoPolyline(geometry, cumulative, location, prevAlong, 1500);
      startAlongM = Math.min(total, Math.max(prevAlong, proj.alongM));
    }
    prevAlong = startAlongM;
    const name = (s.name || s.ref || '').trim() || null;
    const modifier = s.maneuver.modifier ?? null;
    const exit = s.maneuver.exit ?? null;
    const bearingAfter = s.maneuver.bearing_after ?? null;
    const type = s.maneuver.type === 'arrive' && !s.isFinalLeg ? 'notification' : s.maneuver.type;
    return {
      index,
      maneuverType: type,
      modifier,
      instruction:
        s.maneuver.instruction?.trim() || generateInstruction({ type, modifier, name, exit, bearingAfter }),
      roadName: name,
      exit,
      location,
      bearingAfter,
      distanceM: s.distance,
      durationS: s.duration,
      startAlongM,
    };
  });

  if (steps.length < 2) {
    throw new RouteError('Route has no manoeuvres.', 'INVALID_RESPONSE', provider);
  }

  return {
    provider,
    providerLabel,
    fetchedAt: fetchedAt.toISOString(),
    geometry,
    distanceM: Math.round(r.distance),
    durationS: Math.round(r.duration),
    steps,
  };
}
