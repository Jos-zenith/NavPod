import { HOST_STALE_AFTER_MS } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { getActiveTripForDevice, getDevice, listCommands, recentTelemetry } from '@/lib/database/repositories';
import { handler, json, parseId } from '@/lib/http/api';
import { deviceStaleAfterMs, reconcileDevice, requireDevice } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const db = await getDb();
  let device = await requireDevice(db, deviceId);
  if (await reconcileDevice(db, device)) device = (await getDevice(db, deviceId))!;
  const now = Date.now();
  return json({
    serverTime: new Date(now).toISOString(),
    staleAfterMs: deviceStaleAfterMs(),
    device: { ...device, hostConnected: !!device.hostLastSeenAt && now - Date.parse(device.hostLastSeenAt) <= HOST_STALE_AFTER_MS },
    activeTrip: await getActiveTripForDevice(db, deviceId),
    telemetry: await recentTelemetry(db, deviceId, 30),
    commands: await listCommands(db, deviceId, 15),
  });
});
