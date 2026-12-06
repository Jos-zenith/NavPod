import 'server-only';
import { z } from 'zod';
import { parseWith } from './api';

/** DEV-03: filter events by device, trip, event type(s) and time range. */
export const eventFilterQuery = z.object({
  deviceId: z.guid().optional(),
  tripId: z.guid().optional(),
  type: z
    .string()
    .regex(/^[A-Z_,]+$/, 'Comma-separated event types')
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined)),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  beforeSeq: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(10_000).optional(),
  excludeLocations: z.enum(['true', 'false']).optional(),
});

export function parseEventFilters(req: Request) {
  const raw = Object.fromEntries([...new URL(req.url).searchParams].filter(([, v]) => v !== ''));
  return parseWith(eventFilterQuery, raw);
}
