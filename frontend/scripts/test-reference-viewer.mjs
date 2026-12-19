import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import * as THREE from 'three';

const base = process.env.VIEWER_URL || 'http://127.0.0.1:3000';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  async function downloadNetworks(page) {
    const panel = page.locator('#utility-panel');
    if (!(await panel.evaluate((e) => e.open))) {
      const tool = page.locator('[data-panel="networks"]');
      if (await tool.count()) await tool.click();
      else await panel.locator('summary').click();
    }
    const pending = page.waitForEvent('download');
    await page.locator('#utilities-export').click();
    const download = await pending;
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(base + '/aleppo-3d');
  await page.locator('[data-panel="networks"]').waitFor();
  const idle = () => page.waitForFunction(() => document.querySelector('main')?.dataset.cameraFlight === 'idle');
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  const expectedLabels = await page.locator('#labels .map-label').count();
  assert.ok(expectedLabels > 0);
  assert.ok((await page.locator('#legend-items .legend-item').count()) > 0);
  const exported = await downloadNetworks(page);
  assert.equal(exported.features.length, 34097);
  const networkText = await page.locator('#utility-panel').textContent();
  assert.match(networkText, /17,206 مقطع · 16,891 عقدة وهمية/);
  await page.locator('#utility-panel summary').click();
  await page.locator('#search').fill('قلعة');
  await page.locator('#results button').first().waitFor();
  await page.locator('#results button').first().click();
  assert.ok((await page.locator('#info td:last-child').allTextContents()).length > 0);
  await page.locator('#info').getByRole('button', { name: 'الانتقال إلى الموقع' }).click();
  await idle();
  await page.locator('#info').getByRole('button', { name: 'إغلاق البطاقة' }).click();
  await page.locator('#search').fill('');
  await page.locator('[data-panel="scene"]').click();
  await page.locator('#names-toggle').click();
  assert.equal(await page.locator('#labels .map-label:visible').count(), 0);
  await page.locator('#names-toggle').click();
  await page.getByRole('checkbox', { name: 'رموز الخدمات والمرافق', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'رموز الخدمات والمرافق', exact: true }).check();
  await page.getByRole('checkbox', { name: 'الظلال — أوقفها لتحسين الأداء', exact: true }).uncheck();
  await page.locator('#height').evaluate((e) => {
    e.value = '1.4';
    e.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await page.locator('#factor').textContent(), '1.4×');
  await page.locator('#height').evaluate((e) => {
    e.value = '1';
    e.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const model = page.locator('[data-voxel-model-panel]');
  await page.locator('[data-panel="model"]').click();
  await page.waitForFunction(() => document.querySelector('[data-action="citadel"]')?.disabled === false, {}, { timeout: 180000 });
  await page.locator('[data-action="citadel"]').click();
  await idle();
  await model.locator('summary').first().click();
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/reference-city-names.png', timeout: 180000 });
  await page.locator('[data-panel="networks"]').click();
  for (const kind of ['electricity', 'sewer', 'telephone', 'water']) {
    const layer = page.locator(`[data-network=${kind}]`);
    await layer.uncheck();
    await layer.check();
  }
  await page.getByRole('checkbox', { name: 'ألوان توضيحية للشبكات', exact: true }).check();
  await page.getByRole('checkbox', { name: 'رؤية الشبكات عبر الأرض والمباني', exact: true }).check();
  await page.getByRole('checkbox', { name: 'إخفاء الأرض والمباني لفحص الشبكات', exact: true }).check();
  await page.locator('#utilities-preview').click();
  await idle();
  // Project the shared source's nearest electricity pole into the actual camera.
  // This checks picking after the legacy->UTM transformation, not just panel text.
  const overlay = JSON.parse(await readFile('public/map-overlays/manifest.json', 'utf8'));
  const city = JSON.parse(await readFile('public/aleppo-model-2m/manifest.json', 'utf8'));
  const meta = overlay.reference_meta,
    fit = overlay.registration.matrix;
  const candidates = exported.features
    .filter((f) => f.geometry.type === 'Point' && f.properties.network === 'electricity')
    .map((f) => {
      const [lon, lat] = f.geometry.coordinates;
      const x = (lon - meta.lon0) * meta.kx,
        y = (lat - meta.lat0) * meta.ky;
      return { feature: f, x, y, distance: Math.hypot(x - meta.citadel[0], y - meta.citadel[1]) };
    })
    .sort((a, b) => a.distance - b.distance);
  const nearest = candidates[0];
  const center = new THREE.Vector3(
    fit[0][0] * nearest.x + fit[1][0] * nearest.y + fit[2][0] - city.origin[0],
    0,
    -(fit[0][1] * nearest.x + fit[1][1] * nearest.y + fit[2][1] - city.origin[1]),
  );
  const camera = new THREE.PerspectiveCamera(45, 1440 / 1000, 1, 30000);
  camera.position.copy(center).add(new THREE.Vector3(31.5, 45, 45));
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const projected = center.clone();
  projected.y = (nearest.feature.properties.height_m + 0.35) / 2;
  projected.project(camera);
  await page.mouse.click((projected.x + 1) * 720, (1 - projected.y) * 500);
  await page.locator('#utility-selection h3').waitFor();
  assert.match(await page.locator('#utility-selection').textContent(), /وهمي/);
  await page.screenshot({ path: '.browser-test/reference-city-networks.png', timeout: 180000 });
  await page.locator('#utilities-toggle').click();
  assert.match(await page.locator('#utilities-toggle').textContent(), /إظهار/);
  await page.locator('#utilities-toggle').click();
  await page.getByRole('checkbox', { name: 'إخفاء الأرض والمباني لفحص الشبكات', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'رؤية الشبكات عبر الأرض والمباني', exact: true }).uncheck();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press('Escape');
  await page.locator('#hud-open').click();
  assert.equal(await page.locator('#hud').isVisible(), true);
  await page.locator('#hud-close').click();
  await page.locator('[data-panel="legend"]').click();
  assert.equal(await page.locator('#utility-panel').isVisible(), false);
  await page.locator('[data-panel="networks"]').click();
  assert.equal(await page.locator('#legend').isVisible(), false);
  await page.locator('#search').fill('جامع');
  await page.locator('#results button').first().waitFor();
  await page.screenshot({ path: '.browser-test/reference-city-mobile.png', timeout: 180000 });
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      result: 'passed',
      utilityFeatures: exported.features.length,
      labels: expectedLabels,
      checks: 'map metadata, search, labels, services, shadows, height, four utility layers, xray, cutaway, hide-all, focus, desktop/mobile',
    }),
  );
} finally {
  await browser.close();
}
