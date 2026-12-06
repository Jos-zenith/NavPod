import { HOST_STALE_AFTER_MS } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { listDevices } from '@/lib/database/repositories';
import { handler, json } from '@/lib/http/api';
import { reconcileDevice } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const db = await getDb();
  let devices = await listDevices(db);
  let changed = false;
  for (const d of devices) changed = (await reconcileDevice(db, d)) || changed;
  if (changed) devices = await listDevices(db);
  const now = Date.now();
  return json({
    serverTime: new Date(now).toISOString(),
    devices: devices.map((d) => ({
      ...d,
      hostConnected: !!d.hostLastSeenAt && now - Date.parse(d.hostLastSeenAt) <= HOST_STALE_AFTER_MS,
    })),
  });
});
