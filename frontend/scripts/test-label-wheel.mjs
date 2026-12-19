import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const route of ['/aleppo-3d', '/']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto((process.env.VIEWER_URL || 'http://127.0.0.1:3000') + route);
    await page.locator('#fullscreen-toggle').waitFor();
    if (route === '/aleppo-3d')
      await page.waitForFunction(() => document.querySelector('section[aria-label="نموذج الجامع الكبير"] button')?.disabled === false);
    await page.evaluate(() => {
      window.wheelProbe = { received: [], prevented: [] };
      document
        .querySelector('canvas')
        .addEventListener('wheel', (e) => window.wheelProbe.received.push({ x: e.clientX, y: e.clientY, delta: e.deltaY, ctrl: e.ctrlKey }));
      document.querySelector('#labels').addEventListener('wheel', (e) => window.wheelProbe.prevented.push(e.defaultPrevented));
    });
    const choose = async () => {
      const handle = await page.waitForFunction(() => {
        const list = [...document.querySelectorAll('#labels .map-label')];
        for (let index = 0; index < list.length; index++) {
          const r = list[index].getBoundingClientRect(),
            x = r.x + r.width / 2,
            y = r.y + r.height / 2;
          if (
            r.width > 0 &&
            r.height > 0 &&
            x > 100 &&
            x < innerWidth - 440 &&
            y > 190 &&
            y < innerHeight - 140 &&
            document.elementFromPoint(x, y)?.closest('.map-label') === list[index]
          )
            return { index, x, y };
        }
        return false;
      });
      const point = await handle.jsonValue();
      await handle.dispose();
      return point;
    };
    const height = () => page.locator('#status').evaluate((e) => Number(e.textContent.replace(/,/g, '').match(/\d+/)?.[0]));
    const viewport = () => page.evaluate(() => ({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio, scale: visualViewport.scale }));
    for (const ctrl of [false, true]) {
      const point = await choose(),
        before = await height(),
        layout = await viewport();
      assert.ok(Number.isFinite(before));
      const count = await page.evaluate(() => window.wheelProbe.received.length);
      await page.mouse.move(point.x, point.y);
      if (ctrl) await page.keyboard.down('Control');
      await page.mouse.wheel(0, -180);
      if (ctrl) await page.keyboard.up('Control');
      await page.waitForFunction((count) => window.wheelProbe.received.length > count, count);
      await page.waitForFunction((before) => Number(document.querySelector('#status').textContent.replace(/,/g, '').match(/\d+/)?.[0]) !== before, before);
      assert.deepEqual(await viewport(), layout, 'Wheel over labels must not change browser page zoom');
      const result = await page.evaluate(() => ({ event: window.wheelProbe.received.at(-1), prevented: window.wheelProbe.prevented.at(-1) }));
      assert.equal(result.prevented, true);
      assert.equal(result.event.ctrl, ctrl);
      assert.equal(result.event.delta, -180);
      assert.ok(Math.abs(result.event.x - point.x) < 1 && Math.abs(result.event.y - point.y) < 1);
    }
    const point = await choose();
    await page.locator('#labels .map-label').nth(point.index).click();
    await page.locator('#info').waitFor();
    const info = await page.locator('#info').boundingBox();
    const count = await page.evaluate(() => window.wheelProbe.received.length);
    await page.mouse.move(info.x + info.width / 2, info.y + Math.min(info.height / 2, 120));
    await page.mouse.wheel(0, 120);
    assert.equal(await page.evaluate(() => window.wheelProbe.received.length), count, 'Panel scrolling must remain independent of map zoom');
    assert.deepEqual(errors, []);
    console.log(`Passed ${route}: wheel and Ctrl+wheel over real labels zoom the camera, browser zoom stays unchanged, label clicks and panel scrolling work.`);
    await page.close();
  }
} finally {
  await browser.close();
}
