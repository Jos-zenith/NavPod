import { z } from 'zod';
import { haversineM } from '../navigation/geo';
import { EVENT_SOURCES, placeSchema, TRIP_SOURCES } from './trip.types';

/** Minimum straight-line separation between pickup and drop-off. */
export const MIN_TRIP_SEPARATION_M = 100;
/** Maximum straight-line separation accepted for a city POC trip. */
export const MAX_TRIP_SEPARATION_M = 100_000;

/** UUID-shaped identifier (accepts the all-zero demo IDs used in the PRD examples). */
export const idSchema = z.guid({ error: 'Must be a UUID.' });

export const createTripSchema = z
  .object({
    source: z.enum(TRIP_SOURCES),
    deviceId: idSchema,
    pickup: placeSchema,
    dropoff: placeSchema,
    /** Cancel any active trip on the device (reason REPLACED) before creating this one. */
    replaceActive: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    const d = haversineM([v.pickup.lng, v.pickup.lat], [v.dropoff.lng, v.dropoff.lat]);
    if (d < MIN_TRIP_SEPARATION_M) {
      ctx.addIssue({
        code: 'custom',
        path: ['dropoff'],
        message: `Drop-off must be at least ${MIN_TRIP_SEPARATION_M} m from pickup.`,
      });
    }
    if (d > MAX_TRIP_SEPARATION_M) {
      ctx.addIssue({
        code: 'custom',
        path: ['dropoff'],
        message: `Drop-off must be within ${MAX_TRIP_SEPARATION_M / 1000} km of pickup for this POC.`,
      });
    }
  });
export type CreateTripInput = z.infer<typeof createTripSchema>;

export const routePreviewSchema = z
  .object({ pickup: placeSchema, dropoff: placeSchema })
  .strict()
  .superRefine((v, ctx) => {
    const d = haversineM([v.pickup.lng, v.pickup.lat], [v.dropoff.lng, v.dropoff.lat]);
    if (d < MIN_TRIP_SEPARATION_M || d > MAX_TRIP_SEPARATION_M) {
      ctx.addIssue({
        code: 'custom',
        path: ['dropoff'],
        message: `Pickup and drop-off must be ${MIN_TRIP_SEPARATION_M} m – ${MAX_TRIP_SEPARATION_M / 1000} km apart.`,
      });
    }
  });

const isoTimestamp = z.iso.datetime({ offset: true, error: 'Must be an ISO-8601 timestamp.' });

const reasonPayload = z.object({ reason: z.string().trim().min(1).max(200).optional() }).strict();
const emptyPayload = z.object({}).strict();

export const locationPayloadSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    headingDeg: z.number().min(0).max(360).nullable().optional(),
    speedMps: z.number().min(0).max(90).nullable().optional(),
  })
  .strict();

const base = {
  source: z.enum(EVENT_SOURCES),
  occurredAt: isoTimestamp.optional(),
};

export const tripEventInputSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('TRIP_STARTED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_PAUSED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_RESUMED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_ARRIVED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_COMPLETED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_CANCELLED'), payload: reasonPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('TRIP_ERROR'), payload: reasonPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('LOCATION_UPDATED'), payload: locationPayloadSchema }).strict(),
  z.object({ ...base, type: z.literal('GPS_INTERRUPTION_SIMULATED'), payload: emptyPayload.default({}) }).strict(),
  z.object({ ...base, type: z.literal('GPS_RESTORED'), payload: emptyPayload.default({}) }).strict(),
]);
export type TripEventInput = z.infer<typeof tripEventInputSchema>;

/** Reject timestamps implausibly far in the future (clock-skew guard). */
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;
