import { mockConfigPatchSchema } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseBody, parseId } from '@/lib/http/api';
import { updateMockConfig } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** v0.1 simulation controls: peripheral link, ambient light, simulated network outage. */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'OPERATOR');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const patch = await parseBody(req, mockConfigPatchSchema);
  return json({ mockConfig: await updateMockConfig(deviceId, patch) });
});
