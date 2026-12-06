import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseId } from '@/lib/http/api';
import { notifyDevice } from '@/lib/realtime/bus';
import { purgeDeviceData } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** PRD §14.2: delete all recorded test data (trips, events, telemetry, commands) for a device. */
export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const deleted = await purgeDeviceData(deviceId);
  notifyDevice(deviceId);
  return json({ deleted });
});
