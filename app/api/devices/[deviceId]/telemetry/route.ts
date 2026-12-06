import { telemetrySchema } from '@/domain/devices/device.types';
import { requireRole } from '@/lib/auth/guard';
import { ApiError, handler, json, parseBody, parseId } from '@/lib/http/api';
import { rateLimit } from '@/lib/http/rate-limit';
import { ingestTelemetry } from '@/lib/services/device-service';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ deviceId: string }> };

/** DEV-04: peripheral telemetry, relayed by the display host. Out-of-range values are rejected. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const rl = rateLimit(`telemetry:${deviceId}`, 60, 60_000);
  if (!rl.ok) throw new ApiError(429, 'RATE_LIMITED', `Telemetry rate exceeded. Retry in ${rl.retryAfterS}s.`);
  const reading = await parseBody(req, telemetrySchema);
  await ingestTelemetry(deviceId, reading);
  return json({ accepted: true }, 202);
});
