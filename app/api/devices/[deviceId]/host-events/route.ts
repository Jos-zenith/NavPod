import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseBody, parseId } from '@/lib/http/api';
import { hostEventSchema, recordHostEvent } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** Host-observed events: peripheral link changes, reconnection, stale-state display, display acks. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const input = await parseBody(req, hostEventSchema);
  return json(await recordHostEvent(deviceId, input), 202);
});
