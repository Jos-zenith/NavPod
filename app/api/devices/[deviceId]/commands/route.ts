import { deviceCommandSchema } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { listCommands } from '@/lib/database/repositories';
import { handler, json, parseBody, parseId } from '@/lib/http/api';
import { createCommand, requireDevice } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** DEV-05: queue a peripheral command. Delivered to the host over SSE; acknowledged or TIMED_OUT. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const input = await parseBody(req, deviceCommandSchema);
  const command = await createCommand(deviceId, input);
  return json({ command }, 202);
});

export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const db = await getDb();
  await requireDevice(db, deviceId);
  return json({ commands: await listCommands(db, deviceId, 50) });
});
