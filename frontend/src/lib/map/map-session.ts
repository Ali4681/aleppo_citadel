/**
 * The 3D map's view of the console session. The map is opened from the console (framed, same origin), so it reads
 * the console's access token and permissions from sessionStorage. Without a session it sends the person to sign in
 * (the proxy already refuses the page and its files without one). ?pending=1 asks for submitted assessments too;
 * the API honours it only for approvers.
 */
import { accessOf } from '../access';

const TOKEN_KEY = 'aleppo-assets-token';
const USER_KEY = 'aleppo-assets-user';
const API = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');

/**
 * The map embedded in the field app (/embed/map) has no console session: the app hands it a token over the bridge,
 * kept here in memory only. While it is set, mapSession() uses it (and its API address) instead of sessionStorage,
 * and an expired session is reported to the app instead of navigating to the console's sign-in.
 */
export type EmbeddedSession = { token: string; permissions: string[]; apiBase: string; onUnauthorized: () => void };
let embedded: EmbeddedSession | null = null;
export function setEmbeddedSession(session: EmbeddedSession | null) {
  embedded = session;
}
export const embeddedSession = () => embedded;

export function mapSession() {
  const token = embedded ? embedded.token : typeof sessionStorage === 'undefined' ? '' : (sessionStorage.getItem(TOKEN_KEY) ?? '');
  let permissions: string[] = [];
  if (embedded) permissions = embedded.permissions;
  else
    try {
      permissions = (JSON.parse(sessionStorage.getItem(USER_KEY) ?? '{}') as { permissions?: string[] }).permissions ?? [];
    } catch {
      permissions = [];
    }
  const includePending = new URLSearchParams(window.location.search).get('pending') === '1' && permissions.includes('assessments.approve');
  const api = embedded ? embedded.apiBase : API;
  const signIn = () => {
    if (embedded) {
      embedded.onUnauthorized();
      return;
    }
    const target = window.parent !== window ? window.parent : window;
    target.location.href = '/admin/assets?section=map';
  };
  if (!token) signIn();
  /** GET by default; `init` sends a JSON body with another method (the network what-if analysis, source marks). */
  const call = async (path: string, signal?: AbortSignal, init?: { method: string; body?: unknown }) => {
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    if (init?.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${api}${path}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal,
      cache: 'no-store',
    });
    if (response.status === 401) signIn();
    return response;
  };
  const access = accessOf(permissions);
  return {
    token,
    includePending,
    /** The same helper as the console (src/lib/access.ts): layers, panels and actions follow it. */
    access,
    can: (permission: string) => permissions.includes(permission),
    fetch: call,
    /** Saves an authenticated export (GeoJSON) as a file. */
    async download(path: string, filename: string) {
      const response = await call(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
  };
}
