/**
 * Signing in for the browser checks without the password ever reaching the browser. The API sign-in runs here, in
 * Node, and the page only gets the session it returns (token and account), written to sessionStorage before the
 * console loads, the way the console's own sign-in leaves it. No password is typed, filled, traced or shown in a page
 * snapshot. The access token does reach the browser, as in real use (every API call carries it, so a trace can hold
 * it); it expires after the API's session length.
 */
import { test, type Browser } from '@playwright/test';

export const API = (process.env.E2E_API_URL ?? 'http://localhost:8010/api/v1').replace(/\/$/, '');
const TOKEN_KEY = 'aleppo-assets-token',
  USER_KEY = 'aleppo-assets-user';

/** The API sign-in (never the form): the token and the account, or an error naming only the account and status. */
export async function apiSignIn(email: string, password: string): Promise<{ accessToken: string; user: unknown }> {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Sign-in for ${email} failed with ${response.status}.`);
  return (await response.json()) as { accessToken: string; user: unknown };
}

/**
 * A browser context signed in as `email`, on the console's first page. `storage` adds localStorage values (for
 * example the sidebar state); `locale` sets the interface language (Arabic is right to left).
 */
export async function signIn(browser: Browser, email: string, password: string, options: { locale?: 'en' | 'ar'; storage?: Record<string, string> } = {}) {
  const locale = options.locale ?? 'en';
  const { accessToken, user } = await apiSignIn(email, password);
  const baseURL = test.info().project.use.baseURL!;
  const context = await browser.newContext({ locale: locale === 'ar' ? 'ar-SY' : 'en-GB' });
  await context.addCookies([{ name: 'locale', value: locale, url: baseURL }]);
  await context.addInitScript(
    ({ origin, keys, token, account, language, storage }) => {
      if (location.origin !== origin) return;
      localStorage.setItem('locale', language);
      for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
      if (!sessionStorage.getItem(keys.token)) {
        sessionStorage.setItem(keys.token, token);
        sessionStorage.setItem(keys.user, JSON.stringify(account));
      }
    },
    {
      origin: new URL(baseURL).origin,
      keys: { token: TOKEN_KEY, user: USER_KEY },
      token: accessToken,
      account: user,
      language: locale,
      storage: options.storage ?? {},
    },
  );
  const page = await context.newPage();
  await page.goto('/admin/assets');
  await page.waitForSelector('#console-main h1', { timeout: 30_000 });
  return { page, token: accessToken, close: () => context.close() };
}
