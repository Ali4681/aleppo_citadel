import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /shader|GLSL|hydration/i.test(message.text())) errors.push(message.text());
  });
  let cityRequests = 0;
  page.on('request', (request) => {
    if (/aleppo-model-\dm\//.test(request.url())) cityRequests++;
  });
  await page.goto(process.env.VIEWER_URL || 'http://127.0.0.1:3000/');
  await page.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  console.log('City, citadel and overlays loaded.');
  const panel = page.locator('[data-panel="model"]'),
    model = page.locator('[data-citadel-model]');
  await panel.click();
  await page.locator('[data-action="citadel"]').click();
  assert.equal(await model.getAttribute('data-citadel-variant'), 'enhanced');
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  await page.evaluate(() => {
    window.citadelTestCanvas = document.querySelector('canvas');
  });
  const requests = cityRequests;
  await mkdir('.browser-test', { recursive: true });
  await panel.click();
  await page.screenshot({ path: '.browser-test/citadel-enhanced.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('button[data-citadel-variant="original"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'original');
  assert.equal(await page.evaluate(() => window.citadelTestCanvas === document.querySelector('canvas')), true);
  assert.equal(cityRequests, requests);
  await panel.click();
  await page.screenshot({ path: '.browser-test/citadel-enhancement-before.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('button[data-citadel-variant="enhanced"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'enhanced');
  await page.locator('[data-action="citadel-detail"]').click();
  await panel.click();
  await page.screenshot({ path: '.browser-test/citadel-enhanced-detail.png', animations: 'disabled', timeout: 180000 });
  console.log('Enhanced/original comparison and detail camera passed without city reload.');
  await panel.click();
  await page.locator('[data-layer="citadel"]').uncheck();
  assert.equal(await page.locator('[data-layer="citadel"]').isChecked(), false);
  await page.locator('[data-layer="citadel"]').check();
  await page.locator('#language-switch').click();
  await page.locator('[data-language-option="en"]').click();
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.match(await model.textContent(), /Before enhancement/);
  assert.match(await model.textContent(), /current condition has not been verified/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-action="citadel"]').click();
  for (const button of await model.locator('button').all())
    if (await button.isVisible()) {
      const rect = await button.boundingBox();
      assert.ok(rect.x >= 0 && rect.x + rect.width <= 390);
    }
  await panel.click();
  await page.screenshot({ path: '.browser-test/citadel-enhanced-mobile.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  const metadata = JSON.parse(await readFile('public/citadel/enhanced.json', 'utf8'));
  await page.route('**/citadel/' + metadata.asset, (route) => route.fulfill({ status: 503, body: 'unavailable' }));
  await page.locator('button[data-citadel-variant="original"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'original');
  await page.locator('button[data-citadel-variant="enhanced"]').click();
  await model.locator('[role="alert"]').waitFor();
  assert.equal(await model.getAttribute('data-citadel-variant'), 'original');
  assert.equal(await page.evaluate(() => window.citadelTestCanvas === document.querySelector('canvas')), true);
  assert.equal(cityRequests, requests);
  assert.deepEqual(errors, []);
  console.log('Passed: PBR model, comparison, preserved city/canvas/layers, close view, mobile, English text and safe replacement failure.');
} finally {
  await browser.close();
}
