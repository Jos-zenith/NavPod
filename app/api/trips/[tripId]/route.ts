import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { getTrip } from '@/lib/database/repositories';
import { ApiError, handler, json, parseId } from '@/lib/http/api';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ tripId: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const tripId = parseId((await ctx.params).tripId, 'tripId');
  const trip = await getTrip(await getDb(), tripId);
  if (!trip) throw new ApiError(404, 'TRIP_NOT_FOUND', 'Trip does not exist.');
  return json({ trip });
});
