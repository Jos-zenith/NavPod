import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Operator session: an HMAC-signed, HttpOnly cookie issued after entering POC_OPERATOR_PASSCODE.
 * Deliberately minimal for a POC; replace with Supabase Auth (email-based, POC_OPERATOR_EMAILS)
 * before any wider pilot.
 */
export const SESSION_COOKIE = 'poc_session';
export const SESSION_TTL_S = 12 * 60 * 60;

export type AuthMode = 'open' | 'passcode' | 'locked';
export interface AuthConfig {
  mode: AuthMode;
  reason?: string;
}

export function authConfig(): AuthConfig {
  const passcode = process.env.POC_OPERATOR_PASSCODE?.trim();
  if (passcode) {
    const secret = process.env.POC_SESSION_SECRET ?? '';
    if (secret.length < 32) {
      return { mode: 'locked', reason: 'POC_SESSION_SECRET must be at least 32 characters when a passcode is set.' };
    }
    return { mode: 'passcode' };
  }
  if (process.env.VERCEL) {
    return { mode: 'locked', reason: 'POC_OPERATOR_PASSCODE must be set for deployed environments.' };
  }
  return { mode: 'open' };
}

const sign = (payload: string) =>
  createHmac('sha256', process.env.POC_SESSION_SECRET ?? '').update(payload).digest('base64url');

function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function createSessionToken(now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ role: 'OPERATOR', exp: Math.floor(now / 1000) + SESSION_TTL_S })).toString(
    'base64url',
  );
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null, now = Date.now()): boolean {
  if (!token || authConfig().mode !== 'passcode') return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { role?: string; exp?: number };
    return data.role === 'OPERATOR' && typeof data.exp === 'number' && data.exp * 1000 > now;
  } catch {
    return false;
  }
}

export function checkPasscode(input: string): boolean {
  const expected = process.env.POC_OPERATOR_PASSCODE?.trim();
  return !!expected && safeEqual(input.trim(), expected);
}

export function checkDeviceKey(input: string | null): boolean {
  const expected = process.env.POC_DEVICE_KEY?.trim();
  return !!expected && !!input && safeEqual(input, expected);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
