import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /GLSL|shader|VALIDATE_STATUS/.test(m.text())) errors.push(m.text());
  });
  await page.goto(`${process.env.VIEWER_URL || 'http://127.0.0.1:3000'}/aleppo-3d`);
  const focus = page.locator('section[aria-label="نموذج الجامع الكبير"] button');
  const idle = () => page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'idle');
  await page.locator('[data-panel="model"]').waitFor();
  await page.waitForFunction(() => document.querySelector('section[aria-label="نموذج الجامع الكبير"] button')?.disabled === false);
  await page.locator('[data-panel="model"]').click();
  await focus.click();
  await idle();
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = false));
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/grand-mosque-city.png', timeout: 180000 });
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = true));
  const layer = page.getByRole('checkbox', { name: 'الجامع الكبير · تفسير تاريخي', exact: true });
  await layer.uncheck();
  await page.screenshot({ path: '.browser-test/grand-mosque-original.png', timeout: 180000 });
  await layer.check();
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = false));
  assert.equal(await page.getByRole('button', { name: /صور.*وصف/ }).count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.locator('#search').fill('الجامع الكبير');
  await page.locator('#results button').first().click();
  assert.equal(
    await page
      .locator('#info')
      .getByRole('button', { name: /صور.*وصف/ })
      .count(),
    0,
  );
  await page.locator('#info button').nth(1).click();
  await page.locator('#info button').first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = true));
  await focus.click();
  await idle();
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = false));
  assert.equal(await page.getByRole('button', { name: /صور.*وصف/ }).count(), 0);
  await page.screenshot({ path: '.browser-test/grand-mosque-mobile-model.png', timeout: 180000 });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = true));
  await page.locator('[data-resolution-select]').selectOption('5');
  await page.waitForFunction(() => document.querySelector('section[aria-label="نموذج الجامع الكبير"] button')?.disabled === false);
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = true));
  await focus.click();
  await idle();
  await page.locator('[data-voxel-model-panel]').evaluate((el) => (el.open = false));
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'Passed: 2m/5m model, original voxel comparison, search/info/focus, no photo/reference controls in toolbar/settings/info, desktop/mobile; no JS/shader errors.',
  );
} finally {
  await browser.close();
}
