/** Renders a component inside the app's real SettingsProvider, in a language (as if saved in Settings). */
import type { ReactElement } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { SettingsProvider, useSettings } from '@/lib/settings';
import type { Language } from '@/lib/i18n';
import { memory } from './memory-db';

function Ready({ language, children }: { language: Language; children: ReactElement }) {
  const settings = useSettings();
  return settings.ready && settings.language === language ? children : null;
}

export async function renderIn(language: Language, ui: ReactElement) {
  memory.clear();
  memory.set('settings', { language, theme: 'light', serverUrl: 'http://10.0.0.5:8000/api/v1', webUrl: null });
  // SettingsProvider checks the server once on start.
  globalThis.fetch = jest.fn(async () => ({ status: 401 })) as unknown as typeof fetch;
  const result = await render(
    <SettingsProvider>
      <Ready language={language}>{ui}</Ready>
    </SettingsProvider>,
  );
  // The provider loads the saved settings asynchronously: let it finish inside act, so no update is left pending
  // for a later test.
  for (let attempt = 0; attempt < 50 && screen.toJSON() === null; attempt++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(screen.toJSON()).not.toBeNull();
  return result;
}

/** The style a node ends up with (arrays flattened). */
export const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
