import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = process.env.VIEWER_URL || 'http://127.0.0.1:3000';
const manifest = JSON.parse(await readFile('public/citadel-scan/manifest.json', 'utf8'));
assert.equal(manifest.approach.source_id, 'w172282701');
assert.equal(manifest.approach.source_triangles, manifest.approach.retained_triangles);
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [],
    requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(base + '/aleppo-3d');
  await page.waitForFunction(() => document.querySelector('[data-action="mosque"]')?.disabled === false);
  assert.equal(await page.locator('[data-citadel-model]').getAttribute('data-citadel-variant'), 'scan-full');
  assert(requests.some((url) => url.endsWith(manifest.variants.full.file)));
  await page.locator('[data-stat="voxels"][data-value="998056"]').waitFor({ state: 'attached' });
  await mkdir('.browser-test', { recursive: true });
  const panel = page.locator('[data-panel="model"]');
  await panel.click();
  await page.locator('[data-action="citadel"]').click();
  await panel.click();
  await page.screenshot({ path: '.browser-test/stairs-restored-overview.png', animations: 'disabled', timeout: 180000 });
  // Existing search/focus controls target the mapped lower entrance tower.
  await page.locator('#search').fill('w315851701');
  await page.locator('#results button').first().click();
  await page.locator('#info [data-source-key="full_id"][data-source-value="w315851701"]').waitFor();
  await page.locator('#info button').nth(1).click();
  await page.locator('#info button').first().click();
  await page.locator('#search').fill('');
  await page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'idle');
  await page.screenshot({ path: '.browser-test/stairs-restored-entrance.png', animations: 'disabled', timeout: 180000 });
  await page.getByRole('button', { name: 'تقريب', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'idle');
  await page.screenshot({ path: '.browser-test/stairs-restored-closeup.png', animations: 'disabled', timeout: 180000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.click();
  await page.locator('[data-action="citadel"]').click();
  await panel.click();
  await page.screenshot({ path: '.browser-test/stairs-restored-mobile.png', animations: 'disabled', timeout: 180000 });
  assert.equal(await page.locator('main [role="alert"]').count(), 0);
  assert.deepEqual(errors, []);
  const home = await page.request.get(base + '/');
  assert.equal(home.status(), 200);
  assert.match(await home.text(), /data-citadel-variant="enhanced"/);
  await writeFile(
    '.browser-test/stairs-restored-report.json',
    JSON.stringify(
      {
        approach: manifest.approach,
        vertical_registration: manifest.vertical_registration,
        triangles: manifest.variants.full.triangles,
        file: manifest.variants.full.file,
        errors,
        full_requests: requests.filter((url) => url.endsWith(manifest.variants.full.file)).length,
        homepage: 'previous model',
        screenshots: ['overview', 'entrance', 'closeup', 'mobile'],
      },
      null,
      2,
    ),
  );
  console.log(
    'Passed: restored source steps, current full asset, unchanged voxel count, entrance search/focus/zoom, desktop/mobile, homepage legacy SSR, no console errors.',
  );
} finally {
  await browser.close();
}
