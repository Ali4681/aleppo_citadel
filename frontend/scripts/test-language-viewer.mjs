import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  const trigger = page.locator('#language-switch'),
    popup = page.locator('.language-popover');
  const choose = async (language) => {
    await trigger.click();
    await popup.locator(`[data-language-option="${language}"]`).click();
    await page.waitForFunction((value) => document.documentElement.lang === value, language);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  };
  const assertMenu = async (language) => {
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await popup.locator(`[data-language-option="${language}"]`).getAttribute('aria-selected'), 'true');
    assert.equal(await popup.locator('[aria-selected="true"]').count(), 1);
    assert.ok(
      await popup.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      }),
      'menu fits viewport',
    );
    assert.ok(
      await popup.locator('[data-language-option="en"]').evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }),
      'options remain clickable over open viewer panels',
    );
  };
  const assertHeaderLayout = async () =>
    assert.ok(
      await page.locator('#app-header').evaluate((header) => {
        const box = header.getBoundingClientRect(),
          search = header.querySelector('.header-search').getBoundingClientRect(),
          button = header.querySelector('#language-switch').getBoundingClientRect();
        return search.bottom <= box.bottom && button.left >= box.left && button.right <= box.right && button.bottom < search.top;
      }),
      'mobile header keeps controls above its search field',
    );
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /hydration|maximum|loop|shader|GLSL/i.test(m.text())) errors.push(m.text());
  });
  let modelRequests = 0;
  page.on('request', (request) => {
    if (/aleppo-model-\dm\//.test(request.url())) modelRequests++;
  });
  await page.goto(process.env.VIEWER_URL || 'http://127.0.0.1:3000/');
  await page.locator('#language-switch').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  console.log('City loaded; checking language menu and live switching.');
  await page.evaluate(() => {
    window.testCanvas = document.querySelector('canvas');
  });
  const requests = modelRequests;
  await page.locator('[data-panel="model"]').click();
  assert.match(await page.locator('[data-voxel-model-panel]').textContent(), /الفوكسلات المشغولة/);
  assert.equal(await page.locator('html').getAttribute('lang'), 'ar');
  assert.deepEqual(
    await page.locator('[data-landmark-select] option').evaluateAll((list) => list.map((n) => n.textContent).filter((v) => /[A-Za-z]/.test(v))),
    [],
  );
  assert.deepEqual(await page.locator('#labels .map-label').evaluateAll((list) => list.map((n) => n.textContent).filter((v) => /[A-Za-z]/.test(v))), []);
  await mkdir('.browser-test', { recursive: true });
  await trigger.click();
  await assertMenu('ar');
  await page.screenshot({ path: '.browser-test/language-menu-arabic.png', animations: 'disabled', timeout: 180000 });
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator(':focus').getAttribute('data-language-option'), 'en');
  await page.keyboard.press('Home');
  assert.equal(await page.locator(':focus').getAttribute('data-language-option'), 'ar');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  assert.equal(await page.locator('[data-voxel-model-panel]').evaluate((e) => e.open), true);
  await trigger.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => document.documentElement.lang === 'en' && document.querySelector('[data-voxel-model-panel]')?.textContent.includes('Occupied voxels'),
  );
  assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
  assert.equal(await page.locator('[data-voxel-model-panel]').evaluate((e) => e.open), true);
  assert.deepEqual(
    await page.locator('[data-landmark-select] option').evaluateAll((list) => list.map((n) => n.textContent).filter((v) => /[\u0621-\u064a]/.test(v))),
    [],
  );
  assert.deepEqual(await page.locator('#labels .map-label').evaluateAll((list) => list.map((n) => n.textContent).filter((v) => /[\u0621-\u064a]/.test(v))), []);
  assert.equal(await page.evaluate(() => document.querySelector('canvas') === window.testCanvas), true);
  assert.equal(modelRequests, requests);
  await trigger.click();
  await assertMenu('en');
  await page.screenshot({ path: '.browser-test/language-menu-english.png', animations: 'disabled', timeout: 180000 });
  await page.locator('.app-brand').click();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await trigger.click();
  await page.keyboard.press('Tab');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  console.log('Menu selection, keyboard and outside dismissal passed; checking fullscreen.');
  await page.locator('#fullscreen-toggle').click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await trigger.click();
  await assertMenu('en');
  assert.equal(await popup.evaluate((element) => document.fullscreenElement?.contains(element)), true);
  await popup.locator('[data-language-option="en"]').click();
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  console.log('Fullscreen containment passed; checking metadata and persistence.');
  await page.locator('[data-panel="networks"]').click();
  assert.match(await page.locator('#utility-panel').textContent(), /Experimental networks/);
  assert.match(await page.locator('#utility-panel').textContent(), /Electricity/);
  assert.match(await page.locator('#utility-badge').textContent(), /Simulated utilities/);
  await page.locator('#search').fill('Citadel Cafe');
  await page.locator('#results button').first().click();
  assert.match(await page.locator('#info h2').textContent(), /Citadel Cafe/);
  assert.match(await page.locator('#info').textContent(), /Building levels/);
  await choose('ar');
  await page.waitForFunction(() => document.querySelector('#info h2')?.textContent.includes('القلعة'));
  assert.equal(await page.evaluate(() => document.querySelector('canvas') === window.testCanvas), true);
  await choose('en');
  await page.keyboard.press('Escape');
  await page.locator('#search').fill('الجامع الكبير');
  await page.locator('#results button').first().click();
  assert.ok(!/[\u0621-\u064a]/.test(await page.locator('#info').textContent()), 'English metadata must not contain untranslated Arabic');
  await page.keyboard.press('Escape');
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/language-english.png', timeout: 180000 });
  await page.reload();
  await trigger.waitFor();
  assert.equal(await trigger.getAttribute('data-language'), 'en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.setViewportSize({ width: 390, height: 844 });
  await choose('ar');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  await assertHeaderLayout();
  await trigger.click();
  await assertMenu('ar');
  await page.screenshot({ path: '.browser-test/language-menu-arabic-mobile.png', animations: 'disabled', timeout: 180000 });
  await assertMenu('ar');
  await page.setViewportSize({ width: 320, height: 700 });
  await assertMenu('ar');
  await assertHeaderLayout();
  await page.keyboard.press('Escape');
  await page.screenshot({ path: '.browser-test/language-arabic-mobile.png', animations: 'disabled', timeout: 180000 });
  assert.deepEqual(errors, []);
  console.log(
    'Passed: custom language menu, selection state, keyboard navigation, Escape/focus, outside click, Tab, fullscreen, desktop/mobile bounds, Arabic/English UI, Python names and metadata, networks, bilingual search, live switching without model reload and persistence.',
  );
} finally {
  await browser.close();
}
