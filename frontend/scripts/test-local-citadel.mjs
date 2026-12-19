import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = process.env.VIEWER_URL || 'http://127.0.0.1:3000';
const source = JSON.parse(await readFile('public/citadel-scan/manifest.json', 'utf8'));
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  await mkdir('.browser-test', { recursive: true });
  const home = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  home.setDefaultTimeout(180000);
  const homeErrors = [];
  let homeScanRequests = 0;
  home.on('pageerror', (e) => homeErrors.push(e.message));
  home.on('console', (m) => {
    if (m.type() === 'error') homeErrors.push(m.text());
  });
  home.on('request', (request) => {
    if (request.url().includes('/citadel-scan/')) homeScanRequests++;
  });
  const homeResponse = await home.goto(base + '/');
  assert.match(await homeResponse.text(), /data-citadel-variant="enhanced"/);
  await home.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  assert.equal(await home.locator('[data-citadel-model]').getAttribute('data-source-kind'), 'user_import');
  const reloaded = await home.reload();
  assert.match(await reloaded.text(), /data-citadel-variant="enhanced"/);
  await home.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  assert.equal(await home.locator('[data-citadel-model]').getAttribute('data-citadel-variant'), 'enhanced');
  assert.equal(homeScanRequests, 0);
  assert.deepEqual(homeErrors, []);
  await home.close();
  console.log('Homepage uses its previous model before/after reload, with matching SSR and no hydration errors or scan requests.');
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [],
    requests = new Map();
  let cityRequests = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/citadel-scan/')) requests.set(url, (requests.get(url) || 0) + 1);
    if (/aleppo-model-\dm\//.test(url)) cityRequests++;
  });
  const scanResponse = await page.goto(base + '/aleppo-3d');
  assert.match(await scanResponse.text(), /data-citadel-variant="scan-full"/);
  await page.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  const panel = page.locator('[data-panel="model"]'),
    section = page.locator('[data-citadel-model]');
  assert.equal(await section.getAttribute('data-source-kind'), 'local_scan');
  assert.equal(await section.getAttribute('data-citadel-variant'), 'scan-full');
  assert(requests.has(base + '/citadel-scan/' + source.variants.full.file));
  assert(!requests.has(base + '/citadel-scan/' + source.variants.overview.file));
  assert(!requests.has(base + '/citadel-scan/' + source.variants.detail.file));
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas');
    return c && c.width / c.clientWidth >= 1.49;
  });
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    window.localScanCanvas = document.querySelector('canvas');
  });
  const loadedCity = cityRequests;
  await page.screenshot({ path: '.browser-test/local-citadel-city.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-action="citadel"]').click();
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-default-full.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-scan-quality="overview"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'scan-overview');
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-overview.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-action="citadel-detail"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'scan-full');
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-source-closeup.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-scan-quality="detail"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'scan-detail');
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-detail.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-scan-quality="full"]').click();
  await page.waitForFunction(() => document.querySelector('[data-citadel-model]')?.dataset.citadelVariant === 'scan-full');
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-full.png', animations: 'disabled', timeout: 180000 });
  assert.equal(cityRequests, loadedCity);
  assert.equal(await page.evaluate(() => window.localScanCanvas === document.querySelector('canvas')), true);
  console.log('All scan LODs, original colours and detail camera loaded without city reload.');
  await panel.click();
  await page.locator('[data-layer="citadel"]').uncheck();
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-disabled.png', animations: 'disabled', timeout: 180000 });
  await panel.click();
  await page.locator('[data-layer="citadel"]').check();
  await page.locator('[data-resolution-select]').selectOption('5');
  await page.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  await page.locator('[data-stat="voxels"][data-value="105889"]').waitFor({ state: 'attached' });
  assert.equal(await section.getAttribute('data-source-kind'), 'local_scan');
  assert.equal(await section.getAttribute('data-citadel-variant'), 'scan-full');
  await page.setViewportSize({ width: 390, height: 844 });
  if (!(await page.locator('[data-citadel-model]').isVisible())) await panel.click();
  await page.locator('[data-action="citadel"]').click();
  await panel.click();
  await page.screenshot({ path: '.browser-test/local-citadel-mobile.png', animations: 'disabled', timeout: 180000 });
  assert.equal(await page.locator('main [role="alert"]').count(), 0);
  assert.deepEqual(errors, []);
  for (const [url, count] of requests) assert.equal(count, 1, 'Repeated scan download: ' + url);
  const timing = await page.evaluate(async () => {
    const times = [];
    let before = performance.now();
    for (let i = 0; i < 30; i++)
      await new Promise((resolve) =>
        requestAnimationFrame((now) => {
          times.push(now - before);
          before = now;
          resolve();
        }),
      );
    times.sort((a, b) => a - b);
    return {
      median_frame_ms: times[15],
      p95_frame_ms: times[28],
      driver: 'Headless Chromium SwiftShader, static-scene frame pacing; not a hardware GPU benchmark',
    };
  });
  await writeFile('.browser-test/local-citadel-performance.json', JSON.stringify({ requests: [...requests], timing, variants: source.variants }, null, 2));
  await page.close();
  const failure = await browser.newPage();
  failure.setDefaultTimeout(180000);
  await failure.route('**/citadel-scan/citadel-full-*.glb', (route) => route.fulfill({ status: 503, body: 'unavailable' }));
  await failure.goto(base + '/aleppo-3d');
  await failure.locator('[data-citadel-model] [role="alert"]').waitFor({ state: 'attached' });
  await failure.locator('[data-panel="model"]').click();
  await failure.locator('[data-citadel-model] [role="alert"]').waitFor();
  assert.equal(await failure.locator('canvas').count(), 1);
  await failure.locator('[data-stat="voxels"][data-value="998056"]').waitFor();
  await failure.close();
  console.log(
    'Passed: previous citadel on /, native full scan by default on /aleppo-3d, matching SSR, sharper drawing buffer, full geometry for close-up, 3 quality levels, no city reload or repeated downloads, full detail across voxel presets, mobile, no console errors and safe optional-model failure.',
  );
} finally {
  await browser.close();
}
