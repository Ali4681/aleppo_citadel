/**
 * Light / Dark / System theme. The choice is saved in localStorage ('theme'); with no choice the map follows the
 * system and the admin console and login use Light (DESIGN.md → Themes). The resolved theme is data-theme on
 * <html>, which switches every token in tokens.css. The damage scale and scene palette never change with it.
 */
export type ThemePreference = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';
export const THEME_STORAGE_KEY = 'theme';
export const THEME_PREFERENCES: ThemePreference[] = ['light', 'dark', 'system'];

/**
 * Resolves and applies the theme. Self-contained on purpose: it is serialised into an inline <head> script
 * (themeBootScript) so the right theme is set before the first paint, and the client store calls it too.
 */
export function applyTheme(storageKey: string) {
  const root = document.documentElement;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(storageKey);
  } catch {
    /* storage disabled */
  }
  // The map embedded in the field app (/embed/map?theme=light|dark) follows the app, never a saved choice.
  if (location.pathname.indexOf('/embed') === 0) {
    const forced = new URLSearchParams(location.search).get('theme');
    if (forced === 'light' || forced === 'dark') stored = forced;
  }
  const preference = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : location.pathname.indexOf('/admin') === 0 ? 'light' : 'system';
  let theme = preference === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : preference;
  // A map framed by the admin console takes the console's theme unless a choice was saved.
  try {
    if (!stored && window.parent !== window) {
      const framed = window.parent.document.documentElement.getAttribute('data-theme');
      if (framed === 'light' || framed === 'dark') theme = framed;
    }
  } catch {
    /* cross-origin parent */
  }
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-preference', preference);
  root.style.colorScheme = theme;
}

/**
 * The console's saved sidebar width (DESIGN.md §10), applied before paint so a collapsed sidebar never flashes open.
 * Self-contained for the same reason as applyTheme.
 */
export function applyConsoleLayout() {
  if (location.pathname.indexOf('/admin') !== 0) return;
  try {
    if (localStorage.getItem('console.sidebar') === 'collapsed') document.documentElement.setAttribute('data-sidebar', 'collapsed');
  } catch {
    /* storage disabled */
  }
}

/** Inline script for <head>: runs synchronously while the HTML is parsed, so there is no flash of the wrong theme. */
export const themeBootScript = `(${applyTheme.toString()})(${JSON.stringify(THEME_STORAGE_KEY)});(${applyConsoleLayout.toString()})()`;

const listeners = new Set<() => void>();
let started = false;

export const getTheme = (): Theme => (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
export const getThemePreference = (): ThemePreference => {
  const value = typeof document !== 'undefined' ? document.documentElement.dataset.themePreference : undefined;
  return value === 'light' || value === 'dark' ? value : 'system';
};

function refresh() {
  applyTheme(THEME_STORAGE_KEY);
  listeners.forEach((listener) => listener());
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getThemePreference() === 'system') refresh();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) refresh();
  });
}

export function subscribeTheme(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Applies the theme again without saving anything (the embedded map changes ?theme= and calls this). */
export function reapplyTheme() {
  start();
  refresh();
}

/** Saves the choice and applies it with a short colour cross-fade (skipped under prefers-reduced-motion). */
export function setThemePreference(preference: ThemePreference) {
  start();
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    /* the choice still applies to this page */
  }
  const root = document.documentElement;
  root.classList.add('theme-transition');
  refresh();
  window.setTimeout(() => root.classList.remove('theme-transition'), 250);
}
