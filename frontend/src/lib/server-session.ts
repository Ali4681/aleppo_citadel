/**
 * Server side of the console session: the access token in an httpOnly cookie, so pages and files served by Next
 * (the 3D map and its data) can require sign-in. A token is trusted only after the API confirms it (GET /auth/me);
 * the answer is cached for a minute so a map loading hundreds of tiles costs one API call.
 */
export const SESSION_COOKIE = 'aleppo_session';
const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');
const CACHE_MS = 60_000;
const cache = new Map<string, { ok: boolean; until: number }>();

/** The token's own expiry (exp), read without trusting it; the API does the real check. */
export function tokenExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: number };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export async function verifySession(token: string): Promise<boolean> {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return false;
  const expiry = tokenExpiry(token);
  if (!expiry || expiry <= Date.now()) return false;
  const now = Date.now();
  const hit = cache.get(token);
  if (hit && hit.until > now) return hit.ok;
  let ok = false;
  try {
    const response = await fetch(`${API}/auth/me`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    ok = response.ok;
  } catch {
    ok = false;
  }
  if (cache.size > 500) for (const [key, value] of cache) if (value.until <= now) cache.delete(key);
  cache.set(token, { ok, until: now + (ok ? CACHE_MS : 5_000) });
  return ok;
}

export function forgetSession(token: string | undefined) {
  if (token) cache.delete(token);
}
