import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySession } from './lib/server-session';

/**
 * No anonymous access to the map. Every page and file this app serves needs a signed-in session, except the
 * console page itself (it shows the sign-in screen), the session route that sets the cookie, and the build assets.
 * The 3D map page answers with a redirect to sign-in; its data files (footprints, voxel models, overlays) with 401.
 * The cookie holds the console's access token and is checked against the API (cached for a minute).
 */
// /embed/map is only the field app's page shell: it loads no data until the app hands it a token over the bridge,
// which it trades for this same cookie at /session; every data file stays behind the check below.
const OPEN = [/^\/admin\/assets\/?$/, /^\/session\/?$/, /^\/embed\/map\/?$/, /^\/$/];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === '/') return NextResponse.redirect(new URL('/admin/assets', request.url));
  if (OPEN.some((pattern) => pattern.test(pathname))) return NextResponse.next();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token && (await verifySession(token))) return NextResponse.next();
  const page = request.headers.get('accept')?.includes('text/html') && !/\.[a-z0-9]+$/i.test(pathname);
  if (page) {
    const target = new URL('/admin/assets', request.url);
    if (pathname.startsWith('/aleppo-3d')) target.searchParams.set('section', 'map');
    if (search && pathname.startsWith('/aleppo-3d')) target.searchParams.set('focus', request.nextUrl.searchParams.get('focus') ?? '');
    return NextResponse.redirect(target);
  }
  return new NextResponse('Sign in to continue.', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export const config = {
  // Everything except Next's own build output and the tab icon.
  matcher: ['/((?!_next/static|_next/image|icon.svg|favicon.ico).*)'],
};
