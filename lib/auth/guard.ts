import 'server-only';
import { getDb } from '@/lib/database/db';
import { insertEvent } from '@/lib/database/repositories';
import { ApiError, clientIp } from '@/lib/http/api';
import { rateLimit } from '@/lib/http/rate-limit';
import { authConfig, checkDeviceKey, readCookie, SESSION_COOKIE, verifySessionToken } from './session';

/** OPERATOR: simulator / console / tests. DEVICE: display host + peripheral endpoints. */
export type Role = 'OPERATOR' | 'DEVICE';

export function resolveRoles(req: Request): Role[] {
  const cfg = authConfig();
  if (cfg.mode === 'locked') return [];
  if (cfg.mode === 'open') return ['OPERATOR', 'DEVICE'];
  const roles: Role[] = [];
  if (verifySessionToken(readCookie(req.headers.get('cookie'), SESSION_COOKIE))) {
    // The driver display is set up by an operator while parked; that browser acts as the device host.
    roles.push('OPERATOR', 'DEVICE');
  }
  if (checkDeviceKey(req.headers.get('x-device-key'))) roles.push('DEVICE');
  return [...new Set(roles)];
}

export async function requireRole(req: Request, role: Role): Promise<void> {
  const cfg = authConfig();
  if (cfg.mode === 'locked') throw new ApiError(503, 'AUTH_NOT_CONFIGURED', cfg.reason ?? 'Authentication is not configured.');
  if (resolveRoles(req).includes(role)) return;
  // Security event log (throttled per client so failed probes cannot flood the table).
  const ip = clientIp(req);
  if (rateLimit(`authlog:${ip}`, 5, 60_000).ok) {
    try {
      const db = await getDb();
      await insertEvent(db, {
        tripId: null,
        deviceId: null,
        eventType: 'SECURITY_AUTH_FAILED',
        source: 'WEB_APP',
        payload: { path: new URL(req.url).pathname, method: req.method, requiredRole: role },
      });
    } catch {
      /* logging must never mask the auth failure */
    }
  }
  throw new ApiError(401, 'UNAUTHORISED', `This endpoint requires the ${role} role.`);
}
