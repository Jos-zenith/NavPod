import { getDb, resetDbForTests } from '@/lib/database/db';
import { resetRateLimitsForTests } from '@/lib/http/rate-limit';

export const BASE = 'http://localhost:3000';

export function req(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`${BASE}${path}`, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  });
}

export const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests assert on loosely typed JSON
export async function body<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Fresh in-memory database per test file. */
export async function freshDb() {
  await resetDbForTests();
  resetRateLimitsForTests();
  return getDb();
}
