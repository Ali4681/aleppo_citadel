/**
 * Types and the one fetch helper for the admin console. Errors become ApiError: a plain-language sentence for the
 * screen (in the interface language) plus technical detail that is only copied for support, never shown.
 */
import type { MessageKey, MessageParams } from '@/i18n/translate';
import { apiErrorMessage } from './errors';

export type Kind = 'buildings' | 'roads' | 'networks' | 'network-nodes' | 'network-segments' | 'audit' | 'users';
export type ListKind = 'buildings' | 'roads' | 'networks';
export type EditableKind = Exclude<Kind, 'audit' | 'users'>;
export type Section = 'overview' | 'map' | Kind;

export type Asset = Record<string, unknown> & {
  id?: string;
  name?: string | null;
  nameAr?: string | null;
  externalId?: string | null;
  status?: string;
  condition?: string;
  utilityType?: string;
  updatedAt?: string;
  createdAt?: string;
  deletedAt?: string | null;
  damagePercent?: number | null;
};
export type PageMeta = { page: number; limit: number; total: number; pages: number };
export type PageResult<T = Asset> = { data: T[]; meta?: PageMeta };
export type Facets = { quick: Record<string, number>; deleted: number; total: number; filled: Record<string, number> };
export type User = {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'EDITOR' | string;
  isActive?: boolean;
  lastLoginAt?: string | null;
  createdAt?: string;
};
export type AuditEvent = {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE';
  entityType: string;
  entityId: string | null;
  actor: string | null;
  actorName: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
  building?: { name?: string | null; nameAr?: string | null; externalId?: string | null } | null;
  road?: { name?: string | null; nameAr?: string | null } | null;
};
export type DamageTone = 'none' | 'light' | 'moderate' | 'heavy' | 'severe' | 'destroyed';
export type Overview = {
  buildings: {
    total: number;
    assessed: number;
    unassessed: number;
    damaged: number;
    heritage: number;
    averageDamage: number | null;
    distribution: Record<DamageTone, number>;
    costs: { currency: string; total: number; buildings: number }[];
  };
  roads: { total: number; attention: number };
  networks: { total: number; nodes: number; segments: number };
  mostDamaged: (Asset & { damagePercent: number; repairCost: number | null; costCurrency: string | null })[];
  recentChanges: AuditEvent[] | null;
  lastChangeAt: string | null;
};

export const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');
export const TOKEN_KEY = 'aleppo-assets-token';
export const USER_KEY = 'aleppo-assets-user';

type Translate = (key: MessageKey, params?: MessageParams) => string;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly detail: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** What support needs, copied by "Copy error details": never rendered on screen. */
export function errorDetails(error: unknown): string {
  const base = { time: new Date().toISOString(), page: typeof location === 'undefined' ? '' : location.pathname + location.search };
  if (error instanceof ApiError) return JSON.stringify({ ...base, status: error.status, detail: error.detail }, null, 2);
  return JSON.stringify({ ...base, detail: error instanceof Error ? error.message : String(error) }, null, 2);
}

export function createRequest(token: string, t: Translate, onUnauthorized: () => void) {
  return async function request<T>(path: string, init: RequestInit = {}, fallback: MessageKey = 'admin.error.request'): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${apiBase}${path}`, {
        ...init,
        headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
        cache: 'no-store',
      });
    } catch (reason) {
      throw new ApiError(t('admin.error.offline'), `${init.method || 'GET'} ${path}: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && token) onUnauthorized();
    if (!response.ok) {
      const raw = Array.isArray(body.message) ? body.message.join(' · ') : String(body.message || '');
      throw new ApiError(
        apiErrorMessage(t, raw, fallback, undefined, body),
        `${init.method || 'GET'} ${path} → HTTP ${response.status}${raw ? `: ${raw}` : ''}`,
        response.status,
      );
    }
    return body as T;
  };
}
export type Request = ReturnType<typeof createRequest>;
