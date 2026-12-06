import 'server-only';

/**
 * Fixed-window in-memory rate limiter. Per server instance: adequate for a single-node POC and as
 * a first line of defence on serverless, but not a global quota. Use a shared store (e.g. Redis /
 * Postgres) before any public deployment with real traffic.
 */
type G = typeof globalThis & { __pocRate?: Map<string, { start: number; count: number }> };
const g = globalThis as G;
const windows = (g.__pocRate ??= new Map());

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfterS: number } {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) windows.delete(windows.keys().next().value!);
    return { ok: true, retryAfterS: 0 };
  }
  w.count += 1;
  if (w.count > limit) return { ok: false, retryAfterS: Math.ceil((w.start + windowMs - now) / 1000) };
  return { ok: true, retryAfterS: 0 };
}

export function resetRateLimitsForTests() {
  windows.clear();
}
