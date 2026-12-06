import { z } from 'zod';
import { createTripSchema } from '@/domain/trips/trip-validation';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { insertEvent, listTrips } from '@/lib/database/repositories';
import { ApiError, clientIp, handler, json, parseBody, parseWith } from '@/lib/http/api';
import { rateLimit } from '@/lib/http/rate-limit';
import { createTrip } from '@/lib/services/trip-service';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const rl = rateLimit(`trip-create:${clientIp(req)}`, 20, 60_000);
  if (!rl.ok) {
    const db = await getDb();
    await insertEvent(db, { tripId: null, deviceId: null, eventType: 'SECURITY_RATE_LIMITED', source: 'WEB_APP', payload: { endpoint: 'POST /api/trips' } });
    throw new ApiError(429, 'RATE_LIMITED', `Too many trips created. Retry in ${rl.retryAfterS}s.`);
  }
  const input = await parseBody(req, createTripSchema);
  const { trip, replacedTripId } = await createTrip(input);
  return json(
    { tripId: trip.id, status: trip.status, source: trip.source, createdAt: trip.createdAt, replacedTripId, trip },
    201,
  );
});

const listQuery = z.object({
  deviceId: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const GET = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const q = parseWith(listQuery, Object.fromEntries(new URL(req.url).searchParams));
  const trips = await listTrips(await getDb(), q);
  return json({ trips });
});
