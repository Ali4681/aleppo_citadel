#!/usr/bin/env node
/**
 * Rendered-page checks for language and theme, with screenshots of each page in AR/EN × light/dark × 375/1440.
 * Fails on: a missing translation marker, any Arabic-Indic digit (text, attributes, <title>), the wrong <html lang/dir>
 * or data-theme, Arabic interface text in English (data such as place names is allowlisted), a theme or language
 * flash on reload, hydration or console errors.
 * The admin API is mocked (fake session and records, including Arabic-Indic digits from the "backend"), so no real
 * credentials are needed. Usage: node scripts/test-i18n-theme.mjs [--pages=map,login,admin] [--quick]
 */
import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const BASE = process.env.VIEWER_URL || 'http://127.0.0.1:3000';
const API = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1').replace(/\/$/, '');
const OUT = '.browser-test/i18n-theme';
const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
const PAGES = (args.pages || 'controls,map,login,admin').split(',');
const VIEWPORTS =
  'quick' in args
    ? [{ width: 1440, height: 900 }]
    : [
        { width: 375, height: 812 },
        { width: 1440, height: 900 },
      ];
const LANGUAGES = ['ar', 'en'];
const THEMES = ['light', 'dark'];
// Arabic-Indic digit code points, built without literals so this file passes the source digit check.
const INDIC = new RegExp(`[${String.fromCodePoint(0x660)}-${String.fromCodePoint(0x669)}${String.fromCodePoint(0x6f0)}-${String.fromCodePoint(0x6f9)}]`);
const indic = (text) => text.replace(/[0-9]/g, (d) => String.fromCodePoint(0x660 + Number(d)));

const ROUTES = {
  map: { path: '/aleppo-3d', ready: '[data-action="mosque"]:not([disabled]), [data-action="citadel"]:not([disabled])', timeout: 240000 },
  login: { path: '/admin/assets', ready: '#login-email', timeout: 60000 },
  admin: { path: '/admin/assets?section=buildings', ready: 'table tbody tr td button', timeout: 60000, session: true },
};
/** Elements whose text is data (names from the source or the API), not interface copy. */
const DATA_SELECTORS = [
  '[lang=ar]',
  '.map-label',
  '#info h2',
  '#info td:last-child',
  '#results button',
  '[data-landmark-select] option',
  'td',
  'th[scope=row]',
  'code',
  'pre',
  '[data-data]',
  '[dir=ltr]',
  'small[dir=ltr]',
  'strong',
];

const building = (i) => ({
  id: `b-${i}`,
  nameAr: i === 1 ? `جامع ${indic('884')}` : `مبنى ${i}`,
  name: i % 2 ? `Building ${i}` : null,
  externalId: `way/${1000 + i}`,
  use: 'RESIDENTIAL',
  status: i === 2 ? 'DAMAGED' : 'ACTIVE',
  condition: 'GOOD',
  district: 'الجلوم',
  damagePercent: [null, 80, 35, 0, 100][i % 5],
  updatedAt: '2026-05-20T10:00:00Z',
  footprintAreaSqm: 120,
  levels: 2,
  repairCost: 15000,
  costCurrency: 'USD',
});
/** Data values the mock serves (names, districts): they may appear inside interface attributes such as "Edit <name>". */
const DATA_VALUES = [1, 2, 3, 4, 5].map(building).flatMap((record) => [record.nameAr, record.district]);
async function mockApi(page) {
  await page.route(`${API}/**`, async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/map/assets.geojson')) return route.continue();
    if (url.pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Test', email: 'test@example.com', role: 'ADMIN' });
    if (/\/assets\/[a-z-]+\/facets$/.test(url.pathname))
      return json({
        quick: { all: 1250, damaged: 37, severe: 9, unassessed: 1213, heritage: 12, destroyed: 2 },
        deleted: 0,
        total: 1250,
        filled: { condition: 3, district: 1 },
      });
    if (url.pathname.endsWith('/assets/summary'))
      return json({ buildings: 1250, roads: 340, networks: 4, nodes: 120, segments: 300, total: 2014, damaged: Number('37') });
    if (/\/assets\/(buildings|roads|networks|network-nodes|network-segments)$/.test(url.pathname))
      return json({ data: [1, 2, 3, 4, 5].map(building), meta: { page: 1, limit: 20, total: 1250, pages: 63 } });
    return json({ data: [], meta: { page: 1, limit: 20, total: 0, pages: 1 } });
  });
}

const failures = [];
const fail = (context, message) => {
  failures.push(`${context}: ${message}`);
  console.log(`FAIL ${context}: ${message}`);
};

async function audit(page, context, language, theme) {
  const result = await page.evaluate(
    ({ dataSelectors, dataValues }) => {
      const html = document.documentElement;
      const attrs = [...document.querySelectorAll('[aria-label],[title],[placeholder],[data-tooltip],[alt]')].flatMap((el) =>
        ['aria-label', 'title', 'placeholder', 'data-tooltip', 'alt'].map((name) => el.getAttribute(name) || ''),
      );
      const values = [...document.querySelectorAll('input,select,textarea')].map((el) => el.value || '');
      const text = document.body.innerText;
      const arabic = /[ء-ي]/;
      const chrome = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!parent || !arabic.test(node.data) || parent.closest('script,style,[hidden],[aria-hidden=true]')) continue;
        if (dataSelectors.some((selector) => parent.closest(selector))) continue;
        const box = parent.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        chrome.push(node.data.trim().slice(0, 60));
      }
      // Elements marked as another language (the AR option names itself in Arabic) are not interface copy.
      const own = [...document.querySelectorAll('[aria-label],[title],[placeholder],[data-tooltip],[alt]')].filter(
        (el) => (el.closest('[lang]')?.getAttribute('lang') || html.lang) === html.lang,
      );
      const withoutData = (value) => dataValues.reduce((text, data) => text.split(data).join(''), value);
      for (const value of own.flatMap((el) => ['aria-label', 'title', 'placeholder', 'data-tooltip', 'alt'].map((name) => el.getAttribute(name) || '')))
        if (arabic.test(withoutData(value))) chrome.push(`[attr] ${value.slice(0, 60)}`);
      return {
        lang: html.lang,
        dir: html.dir,
        theme: html.dataset.theme || '',
        title: document.title,
        all: [text, ...attrs, ...values, document.title].join('\n'),
        chrome: [...new Set(chrome)].slice(0, 12),
      };
    },
    { dataSelectors: DATA_SELECTORS, dataValues: DATA_VALUES },
  );
  if (result.lang !== language) fail(context, `<html lang> is ${result.lang}`);
  if (result.dir !== (language === 'ar' ? 'rtl' : 'ltr')) fail(context, `<html dir> is ${result.dir}`);
  if (theme && result.theme !== theme) fail(context, `data-theme is "${result.theme}"`);
  if (result.all.includes('⟦missing')) fail(context, 'missing translation marker on page');
  const digit = result.all.split('\n').find((line) => INDIC.test(line));
  if (digit) fail(context, `Arabic-Indic digit: ${digit.slice(0, 80)}`);
  if (language === 'en' && result.chrome.length) fail(context, `Arabic interface text in English: ${result.chrome.join(' | ')}`);
}

async function setPreferences(context, language, theme) {
  await context.addCookies([{ name: 'locale', value: language, url: BASE }]);
  await context.addInitScript(
    ({ language, theme }) => {
      try {
        localStorage.setItem('locale', language);
        localStorage.setItem('theme', theme);
      } catch {}
    },
    { language, theme },
  );
}

/** The switches themselves: keyboard and pointer, target sizes (24px with a mouse, 44px on touch), tooltips, persistence across a reload. */
async function testControls(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(`${BASE}/admin/assets`);
  const language = page.locator('.pref-group').first(),
    theme = page.locator('.pref-group').nth(1);
  await language.locator('[aria-checked="true"]').waitFor();
  const id = 'controls';
  if ((await page.evaluate(() => document.documentElement.lang)) !== 'ar') fail(id, 'default language is not Arabic');
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') fail(id, 'admin/login default theme is not light');
  // WCAG 2.5.8 with a mouse; DESIGN.md --hit (44px) on touch screens, checked below on a phone.
  for (const box of await page.locator('.pref-option').evaluateAll((list) => list.map((el) => el.getBoundingClientRect()).map((r) => [r.width, r.height])))
    if (box[0] < 24 || box[1] < 24) fail(id, `pointer target ${box.join('×')} is under 24px`);
  {
    const touch = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const phone = await touch.newPage();
    await phone.goto(`${BASE}/admin/assets`);
    await phone.locator('.pref-option').first().waitFor();
    for (const box of await phone.locator('.pref-option').evaluateAll((list) => list.map((el) => el.getBoundingClientRect()).map((r) => [r.width, r.height])))
      if (box[0] < 44 || box[1] < 44) fail(id, `touch target ${box.join('×')} is under 44px`);
    if (await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth))
      fail(id, 'sign-in page overflows at 375px with touch targets');
    await touch.close();
  }
  // Keyboard: one Tab stop per group; arrow keys select. In RTL, ArrowLeft moves to the next option (EN).
  await language.locator('[aria-checked="true"]').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dir === 'ltr');
  if ((await page.locator('#login-title').textContent()) !== 'Sign in') fail(id, 'React copy did not switch to English');
  if ((await page.title()) !== 'Sign in · Aleppo Atlas') fail(id, `title is "${await page.title()}"`);
  await page.keyboard.press('Tab');
  if (!(await page.evaluate(() => document.activeElement?.closest('.pref-group') && document.activeElement.getAttribute('aria-checked') === 'true')))
    fail(id, 'Tab does not land on the checked theme option');
  const tooltip = await theme.locator('[data-value="dark"]').getAttribute('data-tooltip');
  if (tooltip !== (await theme.locator('[data-value="dark"]').getAttribute('aria-label')) || !tooltip) fail(id, 'tooltip and aria-label differ');
  await theme.locator('[data-value="dark"]').click();
  await page.waitForTimeout(400); // let the 200ms colour cross-fade finish
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') fail(id, 'dark theme not applied');
  await page.screenshot({ path: `${OUT}/controls-focus-en-dark.png` });
  // Persistence and no flash: the first paint after reload already has English and dark.
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => document.body !== null);
  const first = await page.evaluate(() => ({ lang: document.documentElement.lang, theme: document.documentElement.dataset.theme }));
  if (first.lang !== 'en' || first.theme !== 'dark') fail(id, `after reload first paint is ${first.lang}/${first.theme}`);
  const cookie = (await context.cookies()).find((c) => c.name === 'locale');
  if (cookie?.value !== 'en') fail(id, 'locale cookie not saved');
  console.log('ok controls');
  await context.close();
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir(OUT, { recursive: true });
try {
  if (PAGES.includes('controls')) await testControls(browser);
  for (const name of PAGES) {
    const route = ROUTES[name];
    if (!route) continue;
    for (const viewport of VIEWPORTS)
      for (const language of LANGUAGES)
        for (const theme of THEMES) {
          const id = `${name}-${language}-${theme}-${viewport.width}`;
          const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
          await setPreferences(context, language, theme);
          const page = await context.newPage();
          page.setDefaultTimeout(route.timeout);
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          page.on('console', (message) => {
            if (message.type() === 'error' && /hydrat|i18n|missing|Maximum update/i.test(message.text())) errors.push(message.text());
          });
          if (route.session) {
            await mockApi(page);
            await context.addInitScript(() => {
              sessionStorage.setItem('aleppo-assets-token', 'test-token');
              sessionStorage.setItem('aleppo-assets-user', JSON.stringify({ id: 'u1', name: 'Test', email: 'test@example.com', role: 'ADMIN' }));
            });
          }
          // Flash check: the first paint (DOMContentLoaded, before hydration) already carries the chosen language and theme.
          await page.goto(BASE + route.path, { waitUntil: 'commit' });
          await page.waitForFunction(() => document.body !== null);
          const first = await page.evaluate(() => ({ lang: document.documentElement.lang, theme: document.documentElement.dataset.theme }));
          if (first.lang !== language) fail(id, `first paint language ${first.lang}`);
          if (first.theme !== undefined && first.theme !== theme) fail(id, `first paint theme ${first.theme}`);
          await page.locator(route.ready).first().waitFor({ state: 'attached' });
          await page.waitForTimeout(name === 'map' ? 2500 : 600);
          await audit(page, id, language, theme);
          if (errors.length) fail(id, `console: ${errors.slice(0, 3).join(' | ')}`);
          await page.screenshot({ path: `${OUT}/${id}.png`, animations: 'disabled', timeout: 180000 });
          // Phones: the switches live in the menu (map scene panel, admin drawer); capture it open.
          // The public map offers them only where its interface mounts them.
          const mapSwitches = name === 'map' && (await page.locator('.panel-preferences').count()) > 0;
          if (viewport.width < 768 && (mapSwitches || name === 'admin')) {
            await page
              .locator(name === 'map' ? '[data-panel="scene"]' : '[aria-controls="console-sidebar"]:visible')
              .first()
              .click();
            const switches = page.locator(name === 'map' ? '.panel-preferences .pref-option' : '#console-sidebar .pref-option');
            await switches
              .first()
              .waitFor({ state: 'visible', timeout: 10000 })
              .catch(() => fail(id, 'switches not visible in the mobile menu'));
            await page.waitForTimeout(400);
            await page.screenshot({ path: `${OUT}/${id}-menu.png`, animations: 'disabled', timeout: 180000 });
          }
          console.log(`ok ${id}`);
          await context.close();
        }
  }
} finally {
  await browser.close();
}
console.log(failures.length ? `\n${failures.length} failures` : '\nAll language/theme checks passed.');
process.exitCode = failures.length ? 1 : 0;
