import { hostHeartbeatSchema } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseBody, parseId } from '@/lib/http/api';
import { recordHostHeartbeat } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** Display-host heartbeat. Returns pending peripheral commands as a delivery fallback to SSE. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const body = await parseBody(req, hostHeartbeatSchema);
  return json(await recordHostHeartbeat(deviceId, body));
});
