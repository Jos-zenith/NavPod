import { NextResponse, type NextRequest } from 'next/server';
import { authConfig, readCookie, SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session';

/**
 * Optimistic page-level gate: redirects unauthenticated visitors of operator and display pages to
 * /login. API route handlers enforce roles themselves (requireRole); this is not the only check.
 */
export function proxy(request: NextRequest) {
  const cfg = authConfig();
  if (cfg.mode === 'open') return NextResponse.next();
  const ok = cfg.mode === 'passcode' && verifySessionToken(readCookie(request.headers.get('cookie'), SESSION_COOKIE));
  if (ok) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = `?next=${encodeURIComponent(request.nextUrl.pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/simulator/:path*', '/devices/:path*', '/tests/:path*', '/display/:path*'],
};
