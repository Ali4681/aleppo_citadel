/**
 * Current interface language in the browser. One store for React and for the imperative map code.
 * On the server nothing here is mutated: React reads the request language from I18nProvider instead,
 * so one visitor's language never leaks into another's render.
 */
import { DEFAULT_LANGUAGE, LANGUAGE_COOKIE, LANGUAGE_STORAGE_KEY, directionOf, isLanguage, type Language } from './registry';

let current: Language = DEFAULT_LANGUAGE;
let initialized = false;
const listeners = new Set<() => void>();

export const getLanguage = (): Language => current;

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function persist(language: Language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    /* storage disabled: the cookie still carries it */
  }
  document.cookie = `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function apply(language: Language) {
  const root = document.documentElement;
  root.lang = language;
  root.dir = directionOf(language);
}

export function setLanguage(next: Language) {
  if (!isLanguage(next)) return;
  const changed = next !== current;
  current = next;
  if (typeof document !== 'undefined') {
    apply(next);
    persist(next);
  }
  if (changed) listeners.forEach((listener) => listener());
}

/**
 * Called once in the browser with the language the server rendered (from the cookie).
 * A choice saved only in localStorage (from before the cookie existed) wins and is written back to the cookie.
 */
export function initializeLanguage(serverLanguage: Language) {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  current = serverLanguage;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LANGUAGE_STORAGE_KEY) ?? localStorage.getItem('aleppo-language');
  } catch {
    /* ignore */
  }
  window.addEventListener('storage', (event) => {
    if (event.key === LANGUAGE_STORAGE_KEY && isLanguage(event.newValue)) setLanguage(event.newValue);
  });
  if (isLanguage(saved) && saved !== serverLanguage) queueMicrotask(() => setLanguage(saved));
  else persist(serverLanguage);
}
