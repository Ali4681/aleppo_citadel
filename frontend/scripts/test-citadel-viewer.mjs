import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`${process.env.VIEWER_URL || 'http://127.0.0.1:3000'}/aleppo-3d`);
  await page.locator('[data-panel="model"]').click();
  const button = page.locator('[data-action="citadel"]');
  await button.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-action="citadel"]')?.disabled === false, {}, { timeout: 180000 });
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  await button.click();
  await page.getByTestId('citadel-selection').waitFor();
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/citadel-south.png' });
  const layer = page.locator('[data-layer="citadel"]');
  await layer.uncheck();
  assert.equal(await layer.isChecked(), false);
  await page.screenshot({ path: '.browser-test/citadel-disabled.png' });
  await layer.check();
  await page.locator('[data-action="citadel-east"]').click();
  await page.screenshot({ path: '.browser-test/citadel-east.png' });
  // Canvas picking, distinct from the focus button's selection state.
  await page.mouse.click(1000, 150);
  await page.getByTestId('citadel-selection').waitFor({ state: 'detached' });
  await page.mouse.click(720, 500);
  if (!(await page.locator('[data-voxel-model-panel]').evaluate((e) => e.open))) await page.locator('[data-panel="model"]').click();
  await page.getByTestId('citadel-selection').waitFor();
  const sourceLandmarks = JSON.parse(await readFile('public/aleppo-model-2m/landmarks.json', 'utf8'));
  const mosqueIndex = sourceLandmarks.findIndex((point) => point.properties['name:en'] === 'Grand Mosque of Aleppo Citadel');
  assert.ok(mosqueIndex >= 0);
  await page.locator('[data-landmark-select]').selectOption(String(mosqueIndex));
  await page.screenshot({ path: '.browser-test/citadel-mosque.png' });
  await page.locator('[data-action="citadel-east"]').click();
  await page.mouse.move(1000, 500);
  await page.mouse.down();
  const measuring = page.evaluate(async () => {
    const samples = [];
    let previous = performance.now();
    for (let i = 0; i < 30; i++)
      await new Promise((resolve) =>
        requestAnimationFrame((now) => {
          samples.push(now - previous);
          previous = now;
          resolve();
        }),
      );
    samples.sort((a, b) => a - b);
    const assets = performance
      .getEntriesByType('resource')
      .filter((p) => p.name.includes('/citadel/'))
      .map((p) => ({ url: p.name, duration_ms: p.duration, transfer_bytes: p.transferSize, decoded_bytes: p.decodedBodySize }));
    return {
      driver: 'Headless Chromium SwiftShader software rendering, orbit interaction; frame pacing, not a hardware GPU benchmark',
      median_frame_ms: samples[15],
      p95_frame_ms: samples[28],
      assets,
    };
  });
  for (let i = 0; i < 30; i++) await page.mouse.move(1000 + i * 2, 500 + i * 0.4);
  await page.mouse.up();
  const timings = await measuring;
  await page.setViewportSize({ width: 390, height: 844 });
  await button.click();
  await page.screenshot({ path: '.browser-test/citadel-mobile.png' });
  await page.locator('[data-action="reset"]').click();
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  await page.screenshot({ path: '.browser-test/citadel-city.png' });
  assert.deepEqual(errors, []);
  // A failed optional landmark must leave the complete city usable.
  await page.route('**/citadel/*.glb', (route) => route.fulfill({ status: 404, body: 'missing' }));
  await page.locator('[data-resolution-select]').selectOption('5');
  await page.locator('[data-stat="voxels"][data-value="105889"]').waitFor();
  await page.locator('main [role=alert]').waitFor({ timeout: 120000 });
  assert.match(await page.locator('main [role=alert]').textContent(), /Citadel geometry: HTTP 404/);
  assert.equal(await page.locator('canvas').count(), 1);
  await page.locator('[data-action="reset"]').click();
  assert.deepEqual(
    errors.filter((e) => !e.includes('404 (Not Found)')),
    [],
  );
  await writeFile('.browser-test/citadel-performance.json', JSON.stringify(timings, null, 2));
  console.log(
    'Citadel browser passed: complete city, GLB/textures, south/east/mobile views, toggle, raycast selection, navigation, optional-asset failure preserves city; no JS or shader errors.',
  );
  console.log(JSON.stringify(timings));
} finally {
  await browser.close();
}
