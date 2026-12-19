import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  const response = await page.goto(`${process.env.VIEWER_URL || 'http://127.0.0.1:3000'}/aleppo-3d`);
  assert.equal(response.status(), 200);
  await page.getByRole('status').waitFor({ state: 'detached', timeout: 120000 });
  assert.equal(
    await page.locator('main [role=alert]').count(),
    0,
    await page
      .locator('main [role=alert]')
      .allTextContents()
      .then((a) => a.join('\n')),
  );
  assert.equal(await page.locator('canvas').count(), 1);
  await page.locator('[data-panel="model"]').click();
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  const roads = page.locator('[data-layer="roads"]');
  await roads.uncheck();
  await roads.check();
  await page.locator('[data-action="reset"]').click();
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/aleppo-desktop.png' });
  const landmark = page.locator('[data-landmark-select]');
  await landmark.selectOption('0');
  await page.locator('[data-action="reset"]').click();
  await page.locator('[data-resolution-select]').selectOption('5');
  await page.getByRole('status').waitFor({ state: 'detached', timeout: 120000 });
  await page.locator('[data-panel="model"]').click();
  await page.locator('[data-stat="voxels"][data-value="105889"]').waitFor();
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.browser-test/aleppo-mobile.png' });
  // A missing preset must show an actionable error, then recover on selection.
  await page.route('**/aleppo-model-1m/manifest.json', (route) => route.fulfill({ status: 404, body: 'missing' }));
  await page.locator('[data-resolution-select]').selectOption('1');
  await page.locator('main [role=alert]').waitFor();
  assert.match(await page.locator('main [role=alert]').getAttribute('data-error-detail'), /Generate the 1 m model/);
  await page.unroute('**/aleppo-model-1m/manifest.json');
  await page.locator('[data-resolution-select]').selectOption('2');
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  await page.getByRole('status').waitFor({ state: 'detached', timeout: 120000 });
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  const meaningfulErrors = errors.filter((e) => !e.includes('404 (Not Found)'));
  assert.deepEqual(meaningfulErrors, []);
  console.log('Viewer passed: desktop/mobile, geometry load, layers, landmarks, presets, error/recovery; no JS or shader errors.');
} finally {
  await browser.close();
}
