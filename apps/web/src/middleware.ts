import { NextResponse, type NextRequest } from 'next/server';

/** Lightweight gate: real authorization happens in the API. sc_csrf lives as long as the refresh session. */
export function middleware(req: NextRequest) {
  const hasSession = req.cookies.has('sc_csrf') || req.cookies.has('sc_access');
  const { pathname, search } = req.nextUrl;
  if (!hasSession && pathname !== '/login') {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!api/|_next/|favicon|.*\\.(?:svg|png|ico|jpg|webp)$).*)'] };
