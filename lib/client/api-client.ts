/** Browser-side JSON fetch with structured error handling (mirrors lib/http/api.ts). */
export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: { code: string; message: string; details?: unknown } | null;
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      signal: init.signal,
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: ApiResult<T>['error'] }) | null;
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: json?.error ?? { code: `HTTP_${res.status}`, message: res.statusText || 'Request failed' } };
    }
    return { ok: true, status: res.status, data: json as T, error: null };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return { ok: false, status: 0, data: null, error: { code: 'NETWORK_ERROR', message: 'Network request failed.' } };
  }
}
