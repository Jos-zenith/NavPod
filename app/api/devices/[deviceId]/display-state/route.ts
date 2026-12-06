import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { handler, json, parseId } from '@/lib/http/api';
import { assertReachable, requireDevice } from '@/lib/services/device-service';
import { getDisplayState } from '@/lib/services/display-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** Server-authoritative display state (PRD §11). Used on load and after every reconnection. */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  assertReachable(await requireDevice(await getDb(), deviceId));
  return json(await getDisplayState(deviceId));
});
