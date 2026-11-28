/**
 * The 3D map's view of the console session. The map is opened from the console (framed, same origin), so it reads
 * the console's access token and permissions from sessionStorage. Without a session it sends the person to sign in
 * (the proxy already refuses the page and its files without one). ?pending=1 asks for submitted assessments too;
 * the API honours it only for approvers.
 */
const TOKEN_KEY = 'aleppo-assets-token';
const USER_KEY = 'aleppo-assets-user';
const API = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');

export function mapSession() {
  const token = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(TOKEN_KEY) ?? '';
  let permissions: string[] = [];
  try { permissions = (JSON.parse(sessionStorage.getItem(USER_KEY) ?? '{}') as { permissions?: string[] }).permissions ?? []; } catch { permissions = []; }
  const includePending = new URLSearchParams(window.location.search).get('pending') === '1' && permissions.includes('assessments.approve');
  const signIn = () => {
    const target = window.parent !== window ? window.parent : window;
    target.location.href = '/admin/assets?section=map';
  };
  if (!token) signIn();
  const call = async (path: string, signal?: AbortSignal) => {
    const response = await fetch(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal, cache: 'no-store' });
    if (response.status === 401) signIn();
    return response;
  };
  return {
    token, includePending,
    can: (permission: string) => permissions.includes(permission),
    fetch: call,
    /** Saves an authenticated export (GeoJSON) as a file. */
    async download(path: string, filename: string) {
      const response = await call(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
  };
}
