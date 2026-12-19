/**
 * Language (Arabic by default), appearance (follows the system by default), the API address and the dashboard
 * address (3D map). Changing the language saves it, then reloads the app so the direction applies everywhere
 * (see lib/rtl.ts).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { configureApi, defaultBaseUrl, defaultWebUrl, normalizeBaseUrl } from './api';
import { kvGet, kvSet } from './db';
import { checkServer } from './reachability';
import { translate, type Language, type MessageKey, type Params } from './i18n';
import { applyDirectionAndReload, nativeRTL, syncNativeDirectionAtBoot } from './rtl';
import { fontFamilies, palettes, typeScale, type Palette, type ThemeName } from './theme';

export type ThemePreference = 'system' | 'light' | 'dark';
type Stored = { language: Language; theme: ThemePreference; serverUrl: string | null; webUrl: string | null };

type SettingsValue = {
  ready: boolean;
  language: Language;
  rtl: boolean;
  nativeRtl: boolean;
  theme: ThemePreference;
  scheme: ThemeName;
  colors: Palette;
  fonts: (typeof fontFamilies)[Language];
  type: (typeof typeScale)[Language];
  serverUrl: string;
  customServer: boolean;
  webUrl: string;
  customWeb: boolean;
  t: (key: MessageKey, params?: Params) => string;
  /** Saves the language, then reloads the app (the direction changes with it). */
  setLanguage: (language: Language) => Promise<void>;
  setTheme: (theme: ThemePreference) => void;
  setServerUrl: (url: string | null) => void;
  setWebUrl: (url: string | null) => void;
};

const SettingsContext = createContext<SettingsValue | null>(null);
const KEY = 'settings';
const DEFAULTS: Stored = { language: 'ar', theme: 'system', serverUrl: null, webUrl: null };

export function SettingsProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [stored, setStored] = useState<Stored>(DEFAULTS);
  const storedRef = useRef<Stored>(DEFAULTS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      let value: Stored | null = null;
      try {
        value = await kvGet<Stored>(KEY);
      } catch {
        /* defaults */
      }
      const next: Stored = value
        ? { language: value.language === 'en' ? 'en' : 'ar', theme: value.theme ?? 'system', serverUrl: value.serverUrl ?? null, webUrl: value.webUrl ?? null }
        : DEFAULTS;
      storedRef.current = next;
      setStored(next);
      configureApi({ baseUrl: next.serverUrl ? normalizeBaseUrl(next.serverUrl) : defaultBaseUrl() });
      await syncNativeDirectionAtBoot(next.language === 'ar').catch(() => undefined);
      setReady(true);
    })();
  }, []);

  const save = useCallback(async (patch: Partial<Stored>) => {
    const next = { ...storedRef.current, ...patch };
    storedRef.current = next;
    setStored(next);
    await kvSet(KEY, next).catch(() => undefined);
  }, []);

  const setLanguage = useCallback(
    async (language: Language) => {
      if (language === storedRef.current.language) return;
      await save({ language });
      await applyDirectionAndReload(language === 'ar');
    },
    [save],
  );

  const serverUrl = stored.serverUrl ? normalizeBaseUrl(stored.serverUrl) : defaultBaseUrl();
  const webUrl = stored.webUrl ? normalizeBaseUrl(stored.webUrl) : defaultWebUrl();
  useEffect(() => {
    configureApi({ baseUrl: serverUrl });
    void checkServer();
  }, [serverUrl]);

  const scheme: ThemeName = stored.theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : stored.theme;
  const value = useMemo<SettingsValue>(
    () => ({
      ready,
      language: stored.language,
      rtl: stored.language === 'ar',
      nativeRtl: nativeRTL(),
      theme: stored.theme,
      scheme,
      colors: palettes[scheme],
      fonts: fontFamilies[stored.language],
      type: typeScale[stored.language],
      serverUrl,
      customServer: Boolean(stored.serverUrl),
      webUrl,
      customWeb: Boolean(stored.webUrl),
      t: (key, params) => translate(stored.language, key, params),
      setLanguage,
      setTheme: (theme) => {
        void save({ theme });
      },
      setServerUrl: (url) => {
        void save({ serverUrl: url ? normalizeBaseUrl(url) : null });
      },
      setWebUrl: (url) => {
        void save({ webUrl: url ? normalizeBaseUrl(url) : null });
      },
    }),
    [ready, stored, scheme, serverUrl, webUrl, save, setLanguage],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings outside SettingsProvider');
  return value;
}

/** The style that makes a native root (screen, modal, sheet) lay out in the language's direction. */
export function useDirection() {
  const { rtl } = useSettings();
  return { direction: rtl ? ('rtl' as const) : ('ltr' as const) };
}
