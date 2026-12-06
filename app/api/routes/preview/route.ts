import { routePreviewSchema } from '@/domain/trips/trip-validation';
import { requireRole } from '@/lib/auth/guard';
import { ApiError, clientIp, handler, json, parseBody } from '@/lib/http/api';
import { rateLimit } from '@/lib/http/rate-limit';
import { requestRoute } from '@/lib/services/trip-service';

export const dynamic = 'force-dynamic';

/** Route preview for the simulator (distance, duration, geometry) before a trip is created. */
export const POST = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const rl = rateLimit(`route:${clientIp(req)}`, 30, 60_000);
  if (!rl.ok) throw new ApiError(429, 'RATE_LIMITED', `Too many route requests. Retry in ${rl.retryAfterS}s.`);
  const body = await parseBody(req, routePreviewSchema);
  const route = await requestRoute({ pickup: body.pickup, dropoff: body.dropoff }, { stage: 'preview', deviceId: null });
  return json({ route });
});
