/**
 * The NestJS API. The base URL is EXPO_PUBLIC_API_URL, else the computer that serves this app over Expo (its LAN
 * address, port 8000), and can be changed in Settings. Requests time out, so a bad network never hangs the app.
 */
import Constants from 'expo-constants';

/**
 * Why a request has no HTTP answer: `network` (the connection failed), `timeout` (no answer in time) or `request`
 * (the phone could not build or send the request, e.g. an unreadable photo file: nothing reached the network).
 */
export type FailureKind = 'http' | 'network' | 'timeout' | 'request';

export class ApiError extends Error {
  /** Seconds until the server accepts the request again (the throttle's Retry-After header), when it said so. */
  retryAfter: number | null = null;
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly body?: Record<string, unknown>,
    readonly kind: FailureKind = status ? 'http' : 'network',
    readonly detail?: string,
  ) {
    super(message);
  }
  /** No answer at all (offline, timeout, wrong address). A request the phone could not build is not a network failure. */
  get network() {
    return this.kind === 'network' || this.kind === 'timeout';
  }
  /** Worth trying again later: no answer, a server error or the rate limit. */
  get retryable() {
    return this.network || this.status >= 500 || this.status === 429 || this.status === 408;
  }
  /** For people: the HTTP status, or the kind of failure, and the cause. */
  describe() {
    if (this.kind === 'http') return `HTTP ${this.status}${this.message && this.message !== `HTTP ${this.status}` ? ` · ${this.message}` : ''}`;
    if (this.kind === 'request') return `request not sent · ${this.detail ?? this.message}`;
    return this.detail ? `${this.kind} · ${this.detail}` : this.kind;
  }
}

/** expo/fetch (the global fetch since SDK 52) throws FetchError for a failed connection; RN's fetch a TypeError. */
const isConnectionError = (error: unknown) =>
  error instanceof Error && (error.name === 'FetchError' || error.message.startsWith('fetch failed') || error.message === 'Network request failed');

/** The default: EXPO_PUBLIC_API_URL, or the Expo dev server's host on port 8000 (the backend on the same computer). */
export function defaultBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:8000/api/v1` : 'http://localhost:8000/api/v1';
}

/**
 * The web dashboard (Next.js), which serves the 3D map the app embeds (/embed/map): EXPO_PUBLIC_WEB_URL, or the Expo
 * dev server's host on port 3000. Changeable in Settings.
 */
export function defaultWebUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_WEB_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:3000` : 'http://localhost:3000';
}

export const normalizeBaseUrl = (url: string) => url.trim().replace(/\/+$/, '');
export const validBaseUrl = (url: string) => /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(normalizeBaseUrl(url));

const config = {
  baseUrl: defaultBaseUrl(),
  token: null as string | null,
  /** A 401 for a request sent with `token`. Only the current token ends the session (a request still in flight with the token a password change replaced must not sign the new session out). */
  onUnauthorized: ((_token: string) => undefined) as (token: string) => void,
  /** The server answered 403 PASSWORD_CHANGE_REQUIRED: the account must change its password before anything else. */
  onPasswordChangeRequired: (() => undefined) as () => void,
};
export function configureApi(next: Partial<typeof config>) {
  Object.assign(config, next);
}
export const apiBase = () => config.baseUrl;
/** The access token requests are sent with now. */
export const currentToken = () => config.token;
/** A path the API returned (signed photo links are relative to the API base) as a full URL. */
export const apiUrl = (path: string) => (/^https?:\/\//.test(path) ? path : `${config.baseUrl}${path}`);

/**
 * Whether a signed file link (…?exp=<unix seconds>&sig=…) has expired or will within `marginMs`. Links without an
 * expiry never count as stale.
 */
export function linkStale(link: string | null | undefined, marginMs = 10 * 60_000, now = Date.now()) {
  const exp = link ? Number(/[?&]exp=(\d+)/.exec(link)?.[1]) : NaN;
  return Number.isFinite(exp) && exp * 1000 - marginMs < now;
}

type Options = { method?: string; body?: unknown; timeoutMs?: number; token?: string | null; auth?: boolean };

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 20_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const token = options.token !== undefined ? options.token : config.token;
  const form = typeof FormData !== 'undefined' && options.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
        ...(token && options.auth !== false ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body === undefined ? undefined : form ? (options.body as FormData) : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (controller.signal.aborted) throw new ApiError('network', 0, 'TIMEOUT', undefined, 'timeout', `no answer within ${Math.round(timeoutMs / 1000)} s`);
    if (isConnectionError(error)) throw new ApiError('network', 0, undefined, undefined, 'network', detail);
    throw new ApiError(detail, 0, 'REQUEST', undefined, 'request', detail);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text().catch(() => '');
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const message = Array.isArray(record.message) ? record.message.join(' ') : typeof record.message === 'string' ? record.message : `HTTP ${response.status}`;
    const code = typeof record.code === 'string' ? record.code : undefined;
    if (response.status === 401 && token && options.auth !== false) config.onUnauthorized(token);
    if (response.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') config.onPasswordChangeRequired();
    const failure = new ApiError(message, response.status, code, record);
    const retry = Number(response.headers.get('retry-after'));
    if (Number.isFinite(retry) && retry > 0) failure.retryAfter = Math.ceil(retry);
    throw failure;
  }
  return body as T;
}

/* ---- API shapes (the backend's DTOs) ---- */

export type Actor = {
  id: string;
  email: string;
  name: string;
  permissions: string[];
  districts: string[];
  allAreas: boolean;
  mustChangePassword: boolean;
  roles: { key: string; nameAr: string; nameEn: string }[];
};
export type LoginResponse = { accessToken: string; expiresIn: number; passwordChangeRequired: boolean; user: Actor };
/** POST /me/change-password: this session continues with the new token; every other session was signed out. */
export type PasswordChangeResponse = { changed: boolean; otherSessionsSignedOut: boolean; accessToken?: string; expiresIn?: number; user?: Actor };
export type Area = { id: string; name: string; nameEn: string | null; buildings: number };
export type AssessmentStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type FieldBuilding = {
  id: string;
  externalId: string | null;
  name: string | null;
  nameAr: string | null;
  use: string;
  status: string;
  condition: string;
  material: string;
  district: string | null;
  address: string | null;
  levels: number | null;
  damagePercent: number | null;
  heritageProtected: boolean;
  inspectionDate: string | null;
  updatedAt: string;
  latitude: number;
  longitude: number;
  lastAssessment: { id: string; status: AssessmentStatus; updatedAt: string; mine: boolean } | null;
  myLastAssessment: { id: string; status: AssessmentStatus; updatedAt: string } | null;
  pendingReview: { id: string; mine: boolean; submittedAt: string | null } | null;
};
export type HistoryItem = {
  id: string;
  status: AssessmentStatus;
  changes: Record<string, unknown>;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  clientId: string | null;
  aiLabel: string | null;
  aiConfidence: number | null;
  aiSevereProbability: number | null;
  aiConfident: boolean | null;
  aiModelVersion: string | null;
  aiOverridden: boolean | null;
  author: { id: string; name: string };
  reviewer: { id: string; name: string } | null;
  mine: boolean;
  photoCount: number;
};
export type BuildingDetail = FieldBuilding & {
  damageNotes: string | null;
  constructionYear: number | null;
  footprintAreaSqm: number | null;
  history: HistoryItem[];
};
export type ServerPhoto = {
  id: string;
  clientId: string | null;
  url: string;
  heatmapUrl: string | null;
  width: number | null;
  height: number | null;
  ai: { label: string; confidence: number | null; probabilities: Record<string, number> | null; modelVersion: string | null } | null;
};
export type ServerAssessment = {
  id: string;
  clientId: string | null;
  entityType: string;
  entityId: string;
  status: AssessmentStatus;
  changes: Record<string, unknown>;
  rejectionReason: string | null;
  district: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  createdAt: string;
  aiLabel: string | null;
  aiConfidence: number | null;
  aiModelVersion: string | null;
  aiOverridden: boolean | null;
  aiProbabilities?: Record<string, number> | null;
  aiSevereProbability?: number | null;
  aiConfident?: boolean | null;
  capturedLat?: number | null;
  capturedLng?: number | null;
  capturedAccuracy?: number | null;
  capturedAt?: string | null;
  building?: {
    id: string;
    name: string | null;
    nameAr: string | null;
    externalId: string | null;
    district: string | null;
    damagePercent: number | null;
  } | null;
  record?: Record<string, unknown> | null;
  photos?: ServerPhoto[];
  _count?: { photos: number };
  reviewer?: { id: string; name: string } | null;
};
export type Page<T> = { data: T[]; meta: { page: number; limit: number; total: number; pages: number } };
export type ModelMetrics = { n?: number; accuracy?: number; macro_f1?: number; f1?: Record<string, number> };
/** `gate` is the building gate (photos that do not show a building are refused); absent on servers before it. */
export type AiStatus = {
  available: boolean;
  modelVersion: string | null;
  classes: string[];
  confidenceThreshold: number;
  heatmap: boolean;
  metrics: ModelMetrics | null;
  gate?: { available: boolean; threshold: number };
};
export type Counts = { pending: number; mine: Record<AssessmentStatus, number> };
