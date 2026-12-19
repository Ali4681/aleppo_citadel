import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, forgetSession, tokenExpiry, verifySession } from '@/lib/server-session';

/**
 * POST { token }: the console signed in; keep its access token in an httpOnly cookie for the map pages and files.
 * DELETE: signed out. Same-origin only (the browser sends the console's Origin header).
 */
function sameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ message: 'Cross-site request refused.' }, { status: 403 });
  const body = (await request.json().catch(() => ({}))) as { token?: unknown };
  const token = typeof body.token === 'string' ? body.token : '';
  if (!token || !(await verifySession(token))) return NextResponse.json({ message: 'Sign in to continue.' }, { status: 401 });
  const response = NextResponse.json({ ok: true });
  const expiry = tokenExpiry(token)!;
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: request.nextUrl.protocol === 'https:',
    path: '/',
    expires: new Date(expiry),
  });
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ message: 'Cross-site request refused.' }, { status: 403 });
  forgetSession(request.cookies.get(SESSION_COOKIE)?.value);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}
