'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import VoxelCity, { type EmbedHooks } from './VoxelCity';
import styles from './EmbedMap.module.css';
import { useI18n } from '@/i18n/react';
import type { Language } from '@/i18n/registry';
import { claimBridge, embeddedApiBase, listenToApp, sendToApp, type AppMessage, type Area } from '@/lib/map/embed-bridge';
import { setEmbeddedSession } from '@/lib/map/map-session';
import { reapplyTheme } from '@/theme/theme';

type Phase = 'waiting' | 'signing' | 'ready' | 'outside' | 'failed';
type FocusTarget = { id: string; externalId?: string | null };
type FocusApi = { focusBuilding: (target: FocusTarget) => void };

/** Keeps ?theme= / ?lang= in step with what the app sent, so a reload or the theme boot script agrees with it. */
function setQuery(key: string, value: string) {
  const url = new URL(window.location.href);
  url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, '', url);
}

/**
 * The field app's map: waits for the app's bridge, signs in with the token it sends (the token stays in memory and
 * in the httpOnly session cookie that guards the map's files, never in the URL or localStorage), then shows the
 * same VoxelCity as the dashboard with phone settings. Taps on buildings go to the app; the app can focus a building
 * and switch theme and language.
 */
export default function EmbedMap({ language }: { language: Language | null }) {
  const { t, dir, setLanguage } = useI18n();
  const [phase, setPhase] = useState<Phase>('waiting');
  const [area, setArea] = useState<Area | null>(null);
  const focusApi = useRef<FocusApi | null>(null);
  // The last building the app asked for, replayed whenever the map mounts again (React dev mode mounts it twice).
  const lastFocus = useRef<FocusTarget | null>(null);

  useEffect(() => {
    if (language) setLanguage(language);
  }, [language, setLanguage]);

  useEffect(() => {
    let stop = () => {};
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const signIn = async (message: Extract<AppMessage, { type: 'auth' }>) => {
      const current = ++attempt;
      const apiBase = embeddedApiBase(message.apiUrl);
      setPhase((old) => (old === 'ready' ? old : 'signing'));
      try {
        // The cookie lets the proxy serve the model files; /auth/me gives the permissions the map's layers check.
        const [session, me] = await Promise.all([
          fetch('/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: message.token }),
            credentials: 'same-origin',
            cache: 'no-store',
          }),
          fetch(`${apiBase}/auth/me`, { headers: { Authorization: `Bearer ${message.token}` }, cache: 'no-store' }),
        ]);
        if (current !== attempt) return;
        if (session.status === 401 || me.status === 401) throw new Error('unauthorized');
        if (!session.ok || !me.ok) throw new Error(`sign-in failed: session HTTP ${session.status}, API HTTP ${me.status}`);
        const actor = (await me.json()) as { permissions?: string[] };
        setEmbeddedSession({
          token: message.token,
          permissions: actor.permissions ?? [],
          apiBase,
          onUnauthorized: () => sendToApp({ type: 'error', message: 'unauthorized' }),
        });
        setArea(message.area ?? null);
        setPhase('ready');
      } catch (reason) {
        if (current !== attempt) return;
        const detail = reason instanceof Error ? reason.message : String(reason);
        // A failed fetch (no answer, or refused by CORS) says which API address was tried.
        sendToApp({ type: 'error', message: reason instanceof TypeError ? `api unreachable: ${apiBase} (${detail})` : detail });
        setPhase('failed');
      }
    };

    const receive = (message: AppMessage) => {
      switch (message.type) {
        case 'auth':
          void signIn(message);
          break;
        case 'focus': {
          const target = { id: message.buildingId, externalId: message.externalId };
          lastFocus.current = target;
          focusApi.current?.focusBuilding(target);
          break;
        }
        case 'theme':
          setQuery('theme', message.value);
          reapplyTheme();
          break;
        case 'lang':
          setQuery('lang', message.value);
          setLanguage(message.value);
          break;
      }
    };

    // The app injects its nonce before the page loads; on some Android WebViews it lands a moment later.
    const start = () => {
      if (!claimBridge()) {
        if (++tries > 40) {
          setPhase('outside');
          return;
        }
        timer = setTimeout(start, 100);
        return;
      }
      stop = listenToApp(receive);
      sendToApp({ type: 'ready' });
    };
    start();
    return () => {
      clearTimeout(timer);
      stop();
      setEmbeddedSession(null);
    };
  }, [setLanguage]);

  const hooks = useMemo<EmbedHooks>(
    () => ({
      onSelect: (building) => {
        sendToApp({ type: 'building:selected', id: building.id, externalId: building.externalId });
        return true;
      },
      onError: (message) => sendToApp({ type: 'error', message }),
      onLoaded: () => sendToApp({ type: 'loaded' }),
      register: (api) => {
        focusApi.current = api;
        if (api && lastFocus.current) api.focusBuilding(lastFocus.current);
      },
      area,
    }),
    [area],
  );

  if (phase === 'ready') return <VoxelCity citadelSource="local_scan" embed={hooks} />;
  return (
    <main className={styles.root} dir={dir}>
      <p role={phase === 'failed' || phase === 'outside' ? 'alert' : 'status'}>
        {t(phase === 'outside' ? 'embed.outsideApp' : phase === 'failed' ? 'embed.failed' : 'embed.connecting')}
      </p>
    </main>
  );
}
