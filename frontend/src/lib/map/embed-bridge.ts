/**
 * The bridge between the 3D map embedded at /embed/map and the field app (react-native-webview).
 *
 * App → map: the app runs `window.postMessage(json, '*')` inside the page (WebView injectJavaScript). Every message
 * carries the nonce the app set before the page's own scripts ran (injectedJavaScriptBeforeContentLoaded); the page
 * takes it once, removes it from window, and drops any message whose source is not this window, that is not JSON,
 * or whose nonce differs: a framing page or another frame cannot drive the map or hand it a token.
 * Map → app: only through window.ReactNativeWebView.postMessage, which exists only inside the app's WebView.
 */
export type Area = [number, number, number, number];
export type AppMessage =
  | { type: 'auth'; token: string; apiUrl?: string; area?: Area | null }
  | { type: 'focus'; buildingId: string; externalId?: string | null }
  | { type: 'theme'; value: 'light' | 'dark' }
  | { type: 'lang'; value: 'ar' | 'en' };
export type MapMessage =
  { type: 'ready' } | { type: 'loaded' } | { type: 'error'; message: string } | { type: 'building:selected'; id: string | null; externalId: string | null };

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
    __ALEPPO_BRIDGE_NONCE__?: string;
    __ALEPPO_BRIDGE_CLAIMED__?: boolean;
  }
}

let nonce: string | null = null;

/** Takes the nonce the app injected (once). False outside the app's WebView or before the app has injected it. */
export function claimBridge(): boolean {
  if (nonce) return true;
  const value = window.__ALEPPO_BRIDGE_NONCE__;
  if (!window.ReactNativeWebView || typeof value !== 'string' || value.length < 16) return false;
  nonce = value;
  delete window.__ALEPPO_BRIDGE_NONCE__;
  window.__ALEPPO_BRIDGE_CLAIMED__ = true;
  return true;
}

export function sendToApp(message: MapMessage) {
  if (nonce) window.ReactNativeWebView?.postMessage(JSON.stringify(message));
}

const isArea = (value: unknown): value is Area => Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === 'number' && Number.isFinite(n));

function parse(raw: unknown): AppMessage | null {
  if (typeof raw !== 'string' || raw.length > 20_000) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || !nonce || data.nonce !== nonce) return null;
  switch (data.type) {
    case 'auth':
      if (typeof data.token !== 'string' || !data.token) return null;
      return { type: 'auth', token: data.token, apiUrl: typeof data.apiUrl === 'string' ? data.apiUrl : undefined, area: isArea(data.area) ? data.area : null };
    case 'focus':
      if (typeof data.buildingId !== 'string' || !data.buildingId) return null;
      return { type: 'focus', buildingId: data.buildingId, externalId: typeof data.externalId === 'string' ? data.externalId : null };
    case 'theme':
      return data.value === 'light' || data.value === 'dark' ? { type: 'theme', value: data.value } : null;
    case 'lang':
      return data.value === 'ar' || data.value === 'en' ? { type: 'lang', value: data.value } : null;
    default:
      return null;
  }
}

/** Calls handler for each valid message from the app; returns the unsubscribe function. */
export function listenToApp(handler: (message: AppMessage) => void) {
  const receive = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const message = parse(event.data);
    if (message) handler(message);
  };
  window.addEventListener('message', receive);
  return () => window.removeEventListener('message', receive);
}

/**
 * The API address for the embedded map: the app's own (it knows the address that works on this network), else the
 * build's NEXT_PUBLIC_API_URL with a loopback host replaced by the host this page was loaded from (the LAN address).
 */
export function embeddedApiBase(fromApp?: string): string {
  if (fromApp && /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(fromApp)) return fromApp.replace(/\/+$/, '');
  const url = new URL(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1');
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) url.hostname = window.location.hostname;
  return url.toString().replace(/\/+$/, '');
}
