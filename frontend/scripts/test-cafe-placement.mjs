import { readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const load = async (p) => JSON.parse(await readFile(p, 'utf8'));
const placement = await load('public/citadel/cafe-placement.json');
const citadel = await load('public/citadel/citadel.json');
const imported = citadel.import;
const transform = (p) => {
  const x = p[0] - imported.source_crest_center[0],
    z = p[1] - imported.source_crest_center[1],
    m = imported.horizontal_matrix;
  return [x * m[0][0] + z * m[0][1] + imported.target_crest_center[0], x * m[1][0] + z * m[1][1] + imported.target_crest_center[1]];
};
const top = transform([20, 17]),
  foot = transform([85, 46]);
const length = Math.hypot(foot[0] - top[0], foot[1] - top[1]);
const outward = [(foot[0] - top[0]) / length, (foot[1] - top[1]) / length],
  right = [outward[1], -outward[0]];
const relative = [placement.target_projected[0] - citadel.anchor_projected[0] - foot[0], citadel.anchor_projected[1] - placement.target_projected[1] - foot[1]];
assert.ok(Math.abs(relative[0] * outward[0] + relative[1] * outward[1] - 25) < 1e-6);
assert.ok(Math.abs(relative[0] * right[0] + relative[1] * right[1] - 35) < 1e-6);
assert.equal(placement.ground, 0);
for (const size of [1, 2, 5]) {
  assert.equal(placement.presets[size].length, 1);
  for (const span of placement.presets[size]) {
    const data = await readFile(`public/aleppo-model-${size}m/${span.file}`);
    assert.equal(
      createHash('sha256')
        .update(data.subarray(span.start * 12, (span.start + span.count) * 12))
        .digest('hex'),
      span.sha256,
    );
    assert.ok(span.count > 0);
  }
}
const details = await load('public/old/details.geojson');
const feature = details.features.find((f) => f.properties.full_id === placement.source_id);
assert.equal(feature.properties.amenity, 'cafe');
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /shader|GLSL|VALIDATE_STATUS/.test(m.text())) errors.push(m.text());
  });
  await page.goto(`${process.env.VIEWER_URL || 'http://127.0.0.1:3000'}/aleppo-3d`);
  await page.locator('.voxel-map-tools #search').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-action="citadel"]')?.disabled === false);
  await page.locator('#search').fill(feature.properties.name);
  await page.locator('#results button').filter({ hasText: feature.properties.name }).first().click();
  await page.locator('[data-cafe-placement="corrected"]').waitFor();
  await page.locator('#info button').nth(1).click();
  await mkdir('.browser-test', { recursive: true });
  await page.screenshot({ path: '.browser-test/cafe-corrected.png', timeout: 180000 });
  assert.equal(await page.locator('main [role=alert]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Passed: three source mesh hashes, stair-relative offsets, ground placement, cafe search/info/focus, browser rendering.');
} finally {
  await browser.close();
}
