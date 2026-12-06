import { commandAckSchema } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseBody, parseId } from '@/lib/http/api';
import { acknowledgeCommand } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string; commandId: string }> };

export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const params = await ctx.params;
  const deviceId = parseId(params.deviceId, 'deviceId');
  const commandId = parseId(params.commandId, 'commandId');
  const ack = await parseBody(req, commandAckSchema);
  return json({ command: await acknowledgeCommand(deviceId, commandId, ack) });
});
