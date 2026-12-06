import { z } from 'zod';
import { getDb } from '@/lib/database/db';
import { insertEvent } from '@/lib/database/repositories';
import { ApiError, clientIp, handler, json, parseBody } from '@/lib/http/api';
import { rateLimit } from '@/lib/http/rate-limit';
import { authConfig, checkPasscode, createSessionToken, SESSION_COOKIE, SESSION_TTL_S } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export const POST = handler(async (req: Request) => {
  const cfg = authConfig();
  if (cfg.mode === 'open') return json({ ok: true, mode: 'open' });
  if (cfg.mode === 'locked') throw new ApiError(503, 'AUTH_NOT_CONFIGURED', cfg.reason ?? 'Authentication not configured.');
  const ip = clientIp(req);
  const rl = rateLimit(`login:${ip}`, 10, 10 * 60_000);
  if (!rl.ok) throw new ApiError(429, 'RATE_LIMITED', `Too many attempts. Retry in ${rl.retryAfterS}s.`);
  const { passcode } = await parseBody(req, z.object({ passcode: z.string().min(1).max(200) }).strict());
  if (!checkPasscode(passcode)) {
    await insertEvent(await getDb(), {
      tripId: null,
      deviceId: null,
      eventType: 'SECURITY_AUTH_FAILED',
      source: 'WEB_APP',
      payload: { path: '/api/auth/login', reason: 'BAD_PASSCODE' },
    }).catch(() => undefined);
    throw new ApiError(401, 'INVALID_PASSCODE', 'Incorrect passcode.');
  }
  const secure = new URL(req.url).protocol === 'https:';
  return json(
    { ok: true, mode: 'passcode' },
    {
      headers: {
        'Set-Cookie': `${SESSION_COOKIE}=${createSessionToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_S}${secure ? '; Secure' : ''}`,
      },
    },
  );
});
