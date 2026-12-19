/**
 * Sign-in with the backend's /auth/login. The access token lives in expo-secure-store (never in SQLite). Only accounts
 * with assessments.submit may use the app. When the session ends (401), the token is dropped but every local
 * assessment stays on the phone and is sent after the next sign-in.
 *
 * A required password change (the login answer's passwordChangeRequired, or a 403 PASSWORD_CHANGE_REQUIRED later,
 * the same signals the dashboard uses) keeps the session but sets `mustChange`: the root layout then shows only the
 * "Update your password" screen until POST /me/change-password succeeds. The flag is stored, so closing the app
 * does not skip it. That endpoint signs every other session out and returns a new token for this one.
 */
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, configureApi, currentToken, type Actor, type LoginResponse, type PasswordChangeResponse } from './api';
import type { MessageKey } from './i18n';
import { passwordServerError } from './password';

const TOKEN = 'field.token';
const USER = 'field.user';
const MUST_CHANGE = 'field.mustChangePassword';
export const REQUIRED_PERMISSION = 'assessments.submit';

export type LoginProblem =
  { kind: 'invalid' } | { kind: 'locked'; minutes: number } | { kind: 'network' } | { kind: 'notAllowed' } | { kind: 'server'; message: string };

/** Why a password change did not go through. `field` marks the input the message belongs under. */
export type PasswordProblem =
  | { kind: 'refused'; key: MessageKey; field: 'current' | 'new' | null }
  | { kind: 'rateLimited'; seconds: number | null }
  | { kind: 'locked'; minutes: number }
  | { kind: 'network' }
  | { kind: 'session' }
  | { kind: 'server'; detail: string };

/** `signedIn` false: the server gave no new token and signing in again with the new password failed (the user must sign in). */
export type PasswordChanged = { otherSessionsSignedOut: boolean; signedIn: boolean };

type AuthValue = {
  ready: boolean;
  user: Actor | null;
  token: string | null;
  expired: boolean;
  lastEmail: string | null;
  /** The account must change its password before using the app. */
  mustChange: boolean;
  login: (email: string, password: string) => Promise<LoginProblem | null>;
  changePassword: (form: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<{ ok: true; result: PasswordChanged } | { ok: false; problem: PasswordProblem }>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Actor | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [lastEmail, setLastEmail] = useState<string | null>(null);
  const [mustChange, setMustChange] = useState(false);
  const userRef = useRef<Actor | null>(null);

  const clear = useCallback(async (sessionEnded: boolean) => {
    await SecureStore.deleteItemAsync(TOKEN).catch(() => undefined);
    await SecureStore.deleteItemAsync(MUST_CHANGE).catch(() => undefined);
    configureApi({ token: null });
    setToken(null);
    setUser(null);
    userRef.current = null;
    setMustChange(false);
    setExpired(sessionEnded);
  }, []);

  const requireChange = useCallback((required: boolean) => {
    setMustChange(required);
    void (required ? SecureStore.setItemAsync(MUST_CHANGE, '1') : SecureStore.deleteItemAsync(MUST_CHANGE)).catch(() => undefined);
  }, []);

  /** Stores a session. The API client gets the token first, so the next request already uses it. */
  const adopt = useCallback(async (accessToken: string, actor: Actor) => {
    configureApi({ token: accessToken });
    setToken(accessToken);
    setUser(actor);
    userRef.current = actor;
    setExpired(false);
    setLastEmail(actor.email);
    await SecureStore.setItemAsync(TOKEN, accessToken);
    await SecureStore.setItemAsync(USER, JSON.stringify(actor));
  }, []);

  useEffect(() => {
    configureApi({
      // A request still in flight with a replaced token (just after a password change) must not end the new session.
      onUnauthorized: (used) => {
        if (used === currentToken()) void clear(true);
      },
      onPasswordChangeRequired: () => {
        if (currentToken()) requireChange(true);
      },
    });
    void (async () => {
      try {
        const [savedToken, savedUser, savedMust] = await Promise.all([
          SecureStore.getItemAsync(TOKEN),
          SecureStore.getItemAsync(USER),
          SecureStore.getItemAsync(MUST_CHANGE),
        ]);
        const parsed = savedUser ? (JSON.parse(savedUser) as Actor) : null;
        if (parsed) setLastEmail(parsed.email);
        if (savedToken && parsed) {
          configureApi({ token: savedToken });
          setToken(savedToken);
          setUser(parsed);
          userRef.current = parsed;
          setMustChange(savedMust === '1' || parsed.mustChangePassword);
        }
      } catch {
        /* start signed out */
      }
      setReady(true);
    })();
  }, [clear, requireChange]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginProblem | null> => {
      try {
        const result = await api<LoginResponse>('/auth/login', {
          method: 'POST',
          body: { email: email.trim().toLowerCase(), password },
          auth: false,
          timeoutMs: 20_000,
        });
        if (!result.user.permissions.includes(REQUIRED_PERMISSION)) return { kind: 'notAllowed' };
        // Set before the session, so the first frame signed in is already the password screen when a change is due.
        requireChange(Boolean(result.passwordChangeRequired || result.user.mustChangePassword));
        await adopt(result.accessToken, result.user);
        return null;
      } catch (error) {
        if (!(error instanceof ApiError)) return { kind: 'server', message: String(error) };
        if (error.network) return { kind: 'network' };
        if (error.status === 401 || error.status === 400) return { kind: 'invalid' };
        if (error.status === 423) return { kind: 'locked', minutes: Number(error.body?.retryAfterMinutes ?? 15) };
        return { kind: 'server', message: error.message };
      }
    },
    [adopt, requireChange],
  );

  const changePassword = useCallback<AuthValue['changePassword']>(
    async (form) => {
      let result: PasswordChangeResponse;
      try {
        result = await api<PasswordChangeResponse>('/me/change-password', { method: 'POST', body: form, timeoutMs: 20_000 });
      } catch (error) {
        if (!(error instanceof ApiError)) return { ok: false, problem: { kind: 'server', detail: String(error) } };
        if (error.network) return { ok: false, problem: { kind: 'network' } };
        if (error.status === 401) return { ok: false, problem: { kind: 'session' } };
        if (error.status === 429) return { ok: false, problem: { kind: 'rateLimited', seconds: error.retryAfter } };
        if (error.status === 423) return { ok: false, problem: { kind: 'locked', minutes: Number(error.body?.retryAfterMinutes ?? 15) } };
        const refused = passwordServerError(error.message, error.status);
        if (refused) return { ok: false, problem: { kind: 'refused', ...refused } };
        return { ok: false, problem: { kind: 'server', detail: error.describe() } };
      }
      const previous = userRef.current;
      if (result.accessToken) {
        await adopt(result.accessToken, result.user ?? { ...previous!, mustChangePassword: false });
        requireChange(false);
        return { ok: true, result: { otherSessionsSignedOut: result.otherSessionsSignedOut !== false, signedIn: true } };
      }
      // No token in the answer (an older API): sign in again with the new password, else ask for a sign-in.
      requireChange(false);
      const again = previous ? await login(previous.email, form.newPassword) : { kind: 'invalid' as const };
      if (again) await clear(true);
      return { ok: true, result: { otherSessionsSignedOut: result.otherSessionsSignedOut !== false, signedIn: !again } };
    },
    [adopt, clear, login, requireChange],
  );

  const logout = useCallback(() => clear(false), [clear]);

  const value = useMemo(
    () => ({ ready, user, token, expired, lastEmail, mustChange, login, changePassword, logout }),
    [ready, user, token, expired, lastEmail, mustChange, login, changePassword, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
