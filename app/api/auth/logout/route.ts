import { handler, json } from '@/lib/http/api';
import { SESSION_COOKIE } from '@/lib/auth/session';

export const POST = handler(async () =>
  json({ ok: true }, { headers: { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` } }),
);
