/** Renders a console component in a language, with the console's real session hook (its request function). */
import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@/i18n/react';
import type { Language } from '@/i18n/registry';
import { setLanguage } from '@/i18n/state';
import { TOKEN_KEY, USER_KEY, useConsoleSession, type ConsoleUser, type Request } from '@/components/console/session';
import { TEST_TOKEN } from './fixtures';
import { route } from './api';
import { server } from './server';

/** The browser language store is set once per page load; each test sets it, as a reload in that language would. */
export function renderIn(language: Language, ui: ReactNode) {
  setLanguage(language);
  const user = userEvent.setup();
  return { user, ...render(<I18nProvider language={language}>{ui}</I18nProvider>) };
}

function Session({ children }: { children: (request: Request) => ReactNode }) {
  const session = useConsoleSession();
  return session.ready ? <>{children(session.request)}</> : null;
}

/**
 * Signs a user in (the token in sessionStorage, as after a real sign-in), then renders with session.request.
 * The session asks /auth/me on start, as in the console; it answers with the same user.
 */
export function renderSignedIn(language: Language, signedIn: ConsoleUser, children: (request: Request) => ReactNode) {
  server.use(route('get', '/auth/me', () => signedIn));
  sessionStorage.setItem(TOKEN_KEY, TEST_TOKEN);
  sessionStorage.setItem(USER_KEY, JSON.stringify(signedIn));
  return renderIn(language, <Session>{children}</Session>);
}
