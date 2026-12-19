import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /shader|GLSL|VALIDATE_STATUS/.test(m.text())) errors.push(m.text());
  });
  await page.goto(`${process.env.VIEWER_URL || 'http://127.0.0.1:3000'}/aleppo-3d`);
  const tool = (name) => page.locator(`[data-panel="${name}"]`);
  const idle = () => page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'idle');
  await tool('model').waitFor();
  await page.waitForFunction(() => {
    const b = document.querySelector('section[aria-label="نموذج الجامع الكبير"] button');
    return b && !b.disabled;
  });
  await mkdir('.browser-test', { recursive: true });
  assert.equal(await page.getByRole('navigation', { name: 'الانتقال السريع', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /صور.*وصف/ }).count(), 0);
  await page.screenshot({ path: '.browser-test/professional-city.png', timeout: 180000 });
  await tool('scene').click();
  assert.equal(await page.locator('#hud').isVisible(), true);
  await tool('networks').click();
  assert.equal(await page.locator('#hud').isVisible(), false);
  assert.equal(await page.locator('#utility-panel').evaluate((e) => e.open), true);
  await tool('model').click();
  assert.equal(await page.locator('#utility-panel').isVisible(), false);
  await page.locator('[data-action="citadel"]').click();
  await page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'moving');
  await idle();
  await tool('model').click();
  await page.screenshot({ path: '.browser-test/professional-citadel.png', timeout: 180000 });
  await page.getByRole('button', { name: 'تقريب', exact: true }).click();
  await idle();
  await page.getByRole('button', { name: 'توجيه إلى الشمال', exact: true }).click();
  await idle();
  await page.getByRole('button', { name: 'عرض علوي', exact: true }).click();
  await idle();
  await page.keyboard.press('/');
  assert.equal(await page.locator('#search').evaluate((e) => e === document.activeElement), true);
  await page.locator('#search').fill('الجامع الكبير');
  await page.locator('#results button').first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#info').isVisible(), true);
  assert.equal(await page.locator('#results').isVisible(), false);
  await page.locator('#info button').nth(1).click();
  await idle();
  await page.keyboard.press('Escape');
  await tool('model').click();
  await page.locator('[data-action="reset"]').click();
  await page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'moving');
  await page.mouse.move(700, 600);
  await page.mouse.down();
  await page.mouse.move(730, 610, { steps: 3 });
  await page.mouse.up();
  await idle();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await tool('scene').click();
  assert.equal(await page.locator('#hud').isVisible(), true);
  await page.keyboard.press('Escape');
  await tool('legend').click();
  assert.equal(await page.locator('#legend').isVisible(), true);
  await page.keyboard.press('Escape');
  for (const b of await page.locator('.workspace-tool').all()) {
    const r = await b.boundingBox();
    assert.ok(r.x >= 0 && r.x + r.width <= 390);
  }
  await page.screenshot({ path: '.browser-test/professional-mobile.png', timeout: 180000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tool('model').click();
  await page.locator('[data-action="citadel"]').click();
  assert.equal(await page.locator('main').getAttribute('data-camera-flight'), 'idle');
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'Passed: desktop/mobile layout, exclusive drawers, keyboard search, smooth camera, zoom/north/top, interruption, reduced motion, no bottom dock or document controls; no JS/shader errors.',
  );
} finally {
  await browser.close();
}
