'use client';

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { directionOf, type Language } from './registry';
import { getLanguage, initializeLanguage, setLanguage, subscribeLanguage } from './state';
import { translate, type MessageKey, type MessageParams } from './translate';

const ServerLanguage = createContext<Language>('ar');

/** Wraps the app in the root layout with the language the server resolved from the cookie. */
export function I18nProvider({ language, children }: { language: Language; children: ReactNode }) {
  // Seeds the browser store before the first client render, so hydration matches the server HTML.
  if (typeof window !== 'undefined') initializeLanguage(language);
  return <ServerLanguage.Provider value={language}>{children}</ServerLanguage.Provider>;
}

export function useI18n() {
  const serverLanguage = useContext(ServerLanguage);
  const language = useSyncExternalStore(subscribeLanguage, getLanguage, () => serverLanguage);
  const t = useCallback((key: MessageKey, params?: MessageParams) => translate(language, key, params), [language]);
  return { language, dir: directionOf(language), t, setLanguage };
}

/** Keeps document.title in the interface language when it is switched without a reload. */
export function useDocumentTitle(key: MessageKey) {
  const { t } = useI18n();
  useEffect(() => {
    document.title = t(key);
  }, [key, t]);
}
