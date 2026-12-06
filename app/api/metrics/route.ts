import { z } from 'zod';
import { requireRole } from '@/lib/auth/guard';
import { handler, json, parseWith } from '@/lib/http/api';
import { computeMetrics } from '@/lib/services/metrics-service';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const q = parseWith(z.object({ deviceId: z.guid().optional() }), Object.fromEntries(new URL(req.url).searchParams));
  return json(await computeMetrics(q));
});
