/**
 * The language switch (AR | EN) and theme switch (light / dark / system), built once and used everywhere:
 * the map header and scene panel (imperative DOM) and the admin console and login (via PreferenceControls.tsx).
 * Each switch is a radio group: one Tab stop, arrow keys move and select (mirrored in RTL), Home/End jump.
 * Every option is a 44px target with an aria-label and a visible tooltip on hover and keyboard focus.
 */
import { LANGUAGES, endonymOf, type Language } from '@/i18n/registry';
import { getLanguage, setLanguage, subscribeLanguage } from '@/i18n/state';
import { attr, label, localizeTree } from '@/i18n/dom';
import type { MessageKey } from '@/i18n/translate';
import { THEME_PREFERENCES, getThemePreference, setThemePreference, subscribeTheme, type ThemePreference } from '@/theme/theme';
import { viewerIconMarkup, type ViewerIconName } from '@/lib/map/viewer-icons';

/** label: a message key, or plain text for language options, which name themselves in their own language. */
type Option<T extends string> = { value: T; label: MessageKey | { text: string }; content: (button: HTMLButtonElement) => void; lang?: string };

const THEME_LABEL: Record<ThemePreference, MessageKey> = {
  light: 'preferences.theme.light',
  dark: 'preferences.theme.dark',
  system: 'preferences.theme.system',
};
const THEME_ICON: Record<ThemePreference, ViewerIconName> = { light: 'sun', dark: 'moon', system: 'system' };

function radioGroup<T extends string>(groupLabel: MessageKey, options: Option<T>[], current: () => T, choose: (value: T) => void) {
  const group = document.createElement('div');
  group.className = 'pref-group';
  group.setAttribute('role', 'radiogroup');
  attr(group, 'aria-label', groupLabel);
  const buttons = options.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pref-option';
    button.setAttribute('role', 'radio');
    button.dataset.value = option.value;
    if (option.lang) button.lang = option.lang;
    if (typeof option.label === 'string') label(button, option.label);
    else {
      button.setAttribute('aria-label', option.label.text);
      button.dataset.tooltip = option.label.text;
    }
    option.content(button);
    button.addEventListener('click', () => {
      if (option.value !== current()) choose(option.value);
    });
    group.append(button);
    return button;
  });
  const sync = () => {
    const value = current();
    for (const button of buttons) {
      const checked = button.dataset.value === value;
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = checked ? 0 : -1;
    }
  };
  group.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const rtl = getComputedStyle(group).direction === 'rtl';
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
    const next =
      step !== undefined ? (index + step + buttons.length) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
    buttons[next].click();
  });
  sync();
  return { group, sync };
}

/** Mounts both switches into container; returns the cleanup. */
export function mountPreferenceControls(container: HTMLElement): () => void {
  const wrapper = document.createElement('div');
  wrapper.className = 'pref-controls';
  const language = radioGroup<Language>(
    'preferences.language.label',
    LANGUAGES.map((value) => ({
      value,
      label: { text: endonymOf(value) },
      lang: value,
      // The visible code (AR / EN) is the language code itself, the same in every interface language.
      content: (button) => {
        const code = document.createElement('span');
        code.textContent = value.toUpperCase();
        code.setAttribute('aria-hidden', 'true');
        button.append(code);
      },
    })),
    getLanguage,
    setLanguage,
  );
  const theme = radioGroup<ThemePreference>(
    'preferences.theme.label',
    THEME_PREFERENCES.map((value) => ({
      value,
      label: THEME_LABEL[value],
      content: (button) => {
        button.innerHTML = viewerIconMarkup(THEME_ICON[value]);
      },
    })),
    getThemePreference,
    setThemePreference,
  );
  wrapper.append(language.group, theme.group);
  container.append(wrapper);
  const stopText = localizeTree(wrapper);
  const stopLanguage = subscribeLanguage(language.sync);
  const stopTheme = subscribeTheme(theme.sync);
  return () => {
    stopText();
    stopLanguage();
    stopTheme();
    wrapper.remove();
  };
}
