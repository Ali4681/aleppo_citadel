'use client';
/**
 * Console session: the bearer token and the signed-in user, kept in sessionStorage. The user, with their roles,
 * permissions, neighbourhoods and landing page, is refreshed from GET /auth/me on every load, so a role change made
 * by an administrator applies at the next page load. The same token is also handed to /session, which keeps it in an
 * httpOnly cookie so the map page and its data files (served by Next, see src/proxy.ts) are signed-in only too.
 */
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/i18n/react';
import { apiErrorMessage } from '../admin/errors';

import { accessOf, type Access, type Permission, type UtilityType } from '@/lib/access';

export type { Access, Permission };
export type RoleSummary = { id?: string; key: string; nameAr: string; nameEn: string; landing?: string };
export type ConsoleUser = {
  id: string;
  name: string;
  email: string;
  roles?: RoleSummary[];
  permissions?: Permission[];
  allAreas?: boolean;
  districts?: string[];
  mustChangePassword?: boolean;
  landing?: string;
  /** The utility networks the person works with (from the API; the console derives the same from the permissions). */
  utilityTypes?: UtilityType[];
};
export type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
export type Can = (permission: Permission) => boolean;

export const TOKEN_KEY = 'aleppo-assets-token';
export const USER_KEY = 'aleppo-assets-user';
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');

/** A person's name as shown in the console: the stored name if it has letters, otherwise the e-mail's local part. */
export function displayName(user: Pick<ConsoleUser, 'name' | 'email'> | null): string {
  if (!user) return '';
  const name = (user.name || '').trim();
  if (/\p{L}/u.test(name)) return name;
  return (user.email || '').split('@')[0] || '';
}

/** One or two initials from the display name (first letter of the first two words). */
export function initials(user: Pick<ConsoleUser, 'name' | 'email'> | null): string {
  const words = displayName(user).split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
}

/** The role names, in the interface language ("Field engineer", "مهندس كشف ميداني"). */
export const roleNames = (roles: RoleSummary[] | undefined, language: string) =>
  (roles ?? []).map((role) => (language === 'en' ? role.nameEn : role.nameAr) || role.key).join(language === 'en' ? ', ' : '، ');

/** System administrators may also decide their own change requests; everyone else needs another reviewer. */
export const isSystemAdmin = (user: Pick<ConsoleUser, 'roles'> | null) => (user?.roles ?? []).some((role) => role.key === 'system_admin');

/** What the signed-in person may see and use (src/lib/access.ts). */
export const accessFor = (user: ConsoleUser | null): Access => accessOf(user?.permissions);
export const permissionsOf = (user: ConsoleUser | null): Can => accessFor(user).can;

/** Hands the token to the Next server (httpOnly cookie for the map and its files), or clears it. */
async function syncServerSession(token: string) {
  try {
    await fetch('/session', {
      method: token ? 'POST' : 'DELETE',
      headers: token ? { 'Content-Type': 'application/json' } : undefined,
      body: token ? JSON.stringify({ token }) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    /* the console still works; the map asks to sign in again */
  }
}

export function useConsoleSession() {
  const { t } = useI18n();
  const [token, setToken] = useState('');
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [ready, setReady] = useState(false);
  /** True when the server ended the session (401): the sign-in screen says so instead of starting blank. */
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const stored = sessionStorage.getItem(TOKEN_KEY);
    if (stored) {
      setToken(stored);
      void syncServerSession(stored);
    }
    const storedUser = sessionStorage.getItem(USER_KEY);
    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch {
        sessionStorage.removeItem(USER_KEY);
      }
    }
    setReady(true);
  }, []);

  const signOut = useCallback((reason?: 'ended') => {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    setToken('');
    setUser(null);
    setEnded(reason === 'ended');
    void syncServerSession('');
  }, []);

  const signIn = useCallback((nextToken: string, nextUser: ConsoleUser) => {
    sessionStorage.setItem(TOKEN_KEY, nextToken);
    sessionStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
    setEnded(false);
    void syncServerSession(nextToken);
  }, []);

  const request: Request = useCallback(
    async <T>(path: string, init: RequestInit = {}): Promise<T> => {
      let response: Response;
      try {
        response = await fetch(`${API_BASE}${path}`, {
          ...init,
          headers: {
            ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...init.headers,
          },
          cache: 'no-store',
        });
      } catch {
        throw new Error(t('admin.error.server'));
      }
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 && token) signOut('ended');
      // The administrator reset this password (or the policy changed) while the console was open: show the update screen.
      if (response.status === 403 && body.code === 'PASSWORD_CHANGE_REQUIRED') setUser((old) => (old ? { ...old, mustChangePassword: true } : old));
      if (!response.ok) {
        const raw = Array.isArray(body.message) ? body.message.join(' ') : String(body.message || '');
        const error = new Error(apiErrorMessage(t, raw, 'admin.error.request', { status: String(response.status) }, body));
        // status and code for callers that branch on them; raw (the API's English sentence) for pages that place a known error under its field.
        Object.assign(error, { status: response.status, raw, code: body.code, body });
        throw error;
      }
      return body as T;
    },
    [signOut, t, token],
  );

  // Who is signed in, and what they may do, comes from the server, not only from the copy saved at sign-in.
  const refresh = useCallback(() => {
    if (!token) return Promise.resolve();
    return request<ConsoleUser>('/auth/me')
      .then((me) => {
        if (!me?.id) return;
        setUser(me);
        sessionStorage.setItem(USER_KEY, JSON.stringify(me));
      })
      .catch(() => {
        /* a 401 already signs out; other failures keep the stored copy */
      });
  }, [request, token]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { token, user, ready, ended, request, signIn, signOut, refresh };
}
