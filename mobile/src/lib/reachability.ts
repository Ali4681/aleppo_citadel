/**
 * Online means "our API answers", not "the phone has internet": the field network may be a LAN with no internet.
 * The check is a short unauthenticated GET of /ai/status. Any HTTP answer (401 included) means the server is
 * reachable; no answer within the timeout (wrong address, server down, no network) means offline.
 * Every check is recorded (address, HTTP status, time, error) for Settings → Diagnostics.
 */
import { useSyncExternalStore } from 'react';
import { apiBase } from './api';

const TIMEOUT_MS = 4_000;

export const reachabilityUrl = (base = apiBase()) => `${base}/ai/status`;

export type ReachabilityCheck = {
  url: string;
  at: string;
  ok: boolean;
  /** The HTTP status the server answered with (401 is expected: the check sends no token). */
  status: number | null;
  ms: number;
  error: string | null;
};

/** null until the first check finishes (treated as online, so nothing is blocked on start). */
let reachable: boolean | null = null;
let lastCheck: ReachabilityCheck | null = null;
let inFlight: { base: string; promise: Promise<boolean> } | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** Asks the server now (one request at a time per address) and returns whether it answered. */
export function checkServer(): Promise<boolean> {
  const base = apiBase();
  if (inFlight && inFlight.base === base) return inFlight.promise;
  const url = reachabilityUrl(base);
  const promise = (async (): Promise<ReachabilityCheck> => {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const done = (fields: Pick<ReachabilityCheck, 'ok' | 'status' | 'error'>): ReachabilityCheck => ({
      url,
      at: new Date().toISOString(),
      ms: Date.now() - started,
      ...fields,
    });
    try {
      const response = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal });
      return done({ ok: true, status: response.status, error: null });
    } catch (error) {
      const message = controller.signal.aborted ? `no answer within ${TIMEOUT_MS / 1000} s` : error instanceof Error ? error.message : String(error);
      return done({ ok: false, status: null, error: message });
    } finally {
      clearTimeout(timer);
    }
  })().then((check) => {
    // A check against an address that has since changed in Settings says nothing about the current one.
    if (apiBase() === base) {
      reachable = check.ok;
      lastCheck = check;
      notify();
    }
    if (inFlight?.promise === promise) inFlight = null;
    return check.ok;
  });
  inFlight = { base, promise };
  return promise;
}

export const serverReachable = () => reachable;
export const lastReachabilityCheck = () => lastCheck;

export function subscribeReachability(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The server answered the last check (assumed true until the first check finishes). */
export function useServerReachable() {
  return useSyncExternalStore(subscribeReachability, () => reachable) !== false;
}

/** The last check, for Diagnostics. */
export function useLastReachabilityCheck() {
  return useSyncExternalStore(subscribeReachability, () => lastCheck);
}
