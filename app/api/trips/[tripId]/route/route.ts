import { resolveRoles } from '@/lib/auth/guard';
import { ApiError, handler, json, parseId } from '@/lib/http/api';
import { requireRole } from '@/lib/auth/guard';
import { getCachedTripRoute } from '@/lib/services/display-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ tripId: string }> };

/** Full route geometry + manoeuvres for a trip (fetched once and cached by the display). */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  if (!resolveRoles(req).includes('OPERATOR')) await requireRole(req, 'DEVICE');
  const tripId = parseId((await ctx.params).tripId, 'tripId');
  const route = await getCachedTripRoute(tripId);
  if (!route) throw new ApiError(404, 'ROUTE_NOT_FOUND', 'Trip or route does not exist.');
  return json({ tripId, route });
});
