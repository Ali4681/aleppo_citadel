import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  await mkdir('.browser-test', { recursive: true });
  for (const route of ['/aleppo-3d', '/']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto((process.env.VIEWER_URL || 'http://127.0.0.1:3000') + route);
    const button = page.locator('#fullscreen-toggle');
    await button.waitFor();
    if (route === '/aleppo-3d')
      await page.waitForFunction(() => document.querySelector('section[aria-label="نموذج الجامع الكبير"] button')?.disabled === false);
    const originalColor = await page.locator('#app-header').evaluate((e) => getComputedStyle(e).backgroundColor);
    for (let cycle = 0; cycle < 2; cycle++) {
      await button.click();
      await page.waitForFunction(() => document.fullscreenElement?.contains(document.querySelector('canvas')));
      assert.equal(await page.evaluate(() => document.fullscreenElement === document.querySelector('main')), true);
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('#app-header').evaluate((e) => getComputedStyle(e).backgroundColor), originalColor);
      await page.waitForFunction(() => {
        const c = document.querySelector('canvas');
        return c && Math.abs(c.clientWidth - innerWidth) < 2 && Math.abs(c.clientHeight - innerHeight) < 2;
      });
      const png = await page.screenshot({ path: `.browser-test/fullscreen-${route === '/' ? 'homepage' : 'voxel'}-${cycle + 1}.png`, timeout: 180000 });
      const { data, info } = await sharp(png).resize(320, 200).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let black = 0;
      for (let i = 0; i < data.length; i += info.channels) if (data[i] < 8 && data[i + 1] < 8 && data[i + 2] < 8) black++;
      assert.ok(black / (info.width * info.height) < 0.25, 'Fullscreen city must not become a black UI-only screen');
      if (cycle === 0) await button.click();
      else await page.evaluate(() => document.exitFullscreen());
      await page.waitForFunction(() => !document.fullscreenElement);
      await page.waitForFunction(() => document.querySelector('#fullscreen-toggle')?.getAttribute('aria-pressed') === 'false');
      assert.equal(await button.getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('canvas').count(), 1);
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Passed ${route}: real fullscreen entry/exit twice, canvas included/resized, styles retained, no black screen or JS errors.`);
  }
} finally {
  await browser.close();
}
