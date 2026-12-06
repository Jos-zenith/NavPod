import 'server-only';
import { z } from 'zod';
import { ProviderNotAuthorisedError } from '@/adapters/trip-source';
import { RouteError } from '@/domain/navigation/route.types';

/** Structured API error: { error: { code, message, details? } } */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function json(body: unknown, init?: number | ResponseInit): Response {
  const opts = typeof init === 'number' ? { status: init } : init;
  return Response.json(body, { ...opts, headers: { 'Cache-Control': 'no-store', ...(opts?.headers ?? {}) } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  if (err instanceof RouteError) {
    const status = err.code === 'NO_ROUTE' ? 422 : err.code === 'NOT_CONFIGURED' ? 503 : err.code === 'TIMEOUT' ? 504 : 502;
    return json({ error: { code: `ROUTE_${err.code}`, message: err.message, details: { provider: err.provider } } }, status);
  }
  if (err instanceof ProviderNotAuthorisedError) {
    return json({ error: { code: 'PROVIDER_NOT_AUTHORISED', message: err.message } }, 403);
  }
  console.error('[api] unhandled error', err);
  return json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } }, 500);
}

/** Wraps a route handler so thrown errors become structured responses. */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  return parseWith(schema, raw);
}

export function parseWith<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(400, 'VALIDATION_FAILED', 'Request failed validation.', z.flattenError(result.error as z.ZodError<Record<string, unknown>>));
  }
  return result.data;
}

export const uuidParam = z.guid();
export function parseId(value: string, name = 'id'): string {
  if (!uuidParam.safeParse(value).success) throw new ApiError(400, 'INVALID_ID', `${name} must be a UUID.`);
  return value.toLowerCase();
}

export function clientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local';
}
