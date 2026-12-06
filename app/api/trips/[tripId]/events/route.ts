import { z } from 'zod';
import { tripEventInputSchema } from '@/domain/trips/trip-validation';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { listEvents } from '@/lib/database/repositories';
import { handler, json, parseBody, parseId, parseWith } from '@/lib/http/api';
import { handleTripEvent } from '@/lib/services/trip-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ tripId: string }> };

/** Apply a canonical trip event (state change, simulated location, GPS annotation). */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const tripId = parseId((await ctx.params).tripId, 'tripId');
  const input = await parseBody(req, tripEventInputSchema);
  const result = await handleTripEvent(tripId, input);
  return json({
    tripId,
    status: result.trip.status,
    paused: result.trip.pausedAt !== null,
    event: result.event,
    progress: 'progress' in result ? result.progress : undefined,
  });
});

const query = z.object({
  afterSeq: z.coerce.number().int().min(0).optional(),
  includeLocations: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

/** Trip timeline (ascending). Location updates are excluded unless includeLocations=true. */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const tripId = parseId((await ctx.params).tripId, 'tripId');
  const q = parseWith(query, Object.fromEntries(new URL(req.url).searchParams));
  const events = await listEvents(await getDb(), { tripId, afterSeq: q.afterSeq, limit: q.limit ?? 500, order: 'asc' });
  return json({ events: q.includeLocations === 'true' ? events : events.filter((e) => e.eventType !== 'LOCATION_UPDATED') });
});
