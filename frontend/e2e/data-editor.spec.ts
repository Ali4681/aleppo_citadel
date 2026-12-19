/**
 * The data editor in the browser (playwright.config.ts says how to run it).
 *  1. Role check: lands on "My edits"; the sidebar is Map, Buildings, Roads, My edits (and the account); no damage,
 *     cost or administration buttons anywhere it goes; a forbidden URL returns home without a "no permission" page;
 *     the map offers only the buildings and roads layers.
 *  2. Shape edit and review: the editor drags a corner of a footprint on the 3D map and submits it → the record is
 *     unchanged and the editor sees a dashed outline → a reviewer sees the preview and rejects with a reason → the
 *     editor fixes it on the map and submits again → the reviewer approves → the record has the new footprint.
 *     The original footprint is put back afterwards (E2E_ADMIN_PASSWORD).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

const PASSWORD = process.env.E2E_PASSWORD ?? '';
const EDITOR_PASSWORD = process.env.E2E_DATA_EDITOR_PASSWORD ?? PASSWORD;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? PASSWORD;
const API = (process.env.E2E_API_URL ?? 'http://localhost:8010/api/v1').replace(/\/$/, '');
const EDITOR = 'data.editor@test.aleppo.local',
  REVIEWER = 'reviewer@test.aleppo.local',
  ADMIN = 'system.admin@test.aleppo.local';
const NO_ACCESS = /no permission|not allowed|access denied|لا تملك|غير مسموح|ليس لديك صلاحية/i;

test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_DATA_EDITOR_PASSWORD when it differs).');

async function signIn(browser: Browser, email: string, password: string) {
  const context = await browser.newContext({ locale: 'en-GB' });
  await context.addCookies([{ name: 'locale', value: 'en', url: test.info().project.use.baseURL! }]);
  await context.addInitScript(() => {
    localStorage.setItem('locale', 'en');
    localStorage.setItem('console.sidebar', 'expanded');
  });
  const page = await context.newPage();
  await page.goto('/admin/assets');
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button[type=submit]');
  await page.waitForSelector('#console-main h1', { timeout: 30_000 });
  const token = await page.evaluate(() => sessionStorage.getItem('aleppo-assets-token') ?? '');
  return { page, token, close: () => context.close() };
}

const api = async <T>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
  const response = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
};

/** The framed 3D map, once the footprint editor is on screen. */
async function editBar(page: Page) {
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('[data-edit-bar]')).toBeVisible({ timeout: 180_000 });
  await expect(frame.locator('.road-draw-marker').first()).toBeVisible();
  // The camera flies to the shape first.
  await page.waitForTimeout(2000);
  return frame;
}
/** Drags a footprint corner by (dx, dy) screen pixels. */
async function dragCorner(page: Page, frame: ReturnType<Page['frameLocator']>, index: number, dx: number, dy: number) {
  const box = (await frame.locator('.road-draw-marker').nth(index).boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) await page.mouse.move(x + (dx * step) / 8, y + (dy * step) / 8);
  await page.mouse.up();
}

test.describe.serial('data editor', () => {
  test('role check: landing, sidebar, no forbidden buttons, map layers', async ({ browser }) => {
    const { page, close } = await signIn(browser, EDITOR, EDITOR_PASSWORD);
    await expect(page).toHaveURL(/section=edits|\/admin\/assets$/);
    await expect(page.locator('#console-main h1')).toHaveText('My edits');
    const sections = await page.locator('#console-sidebar [data-section]').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.section));
    expect(sections.sort()).toEqual(['buildings', 'edits', 'map', 'profile', 'roads']);
    for (const name of ['New assessment', 'Delete building', 'Export', 'Approve']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await page.screenshot({ path: '.browser-test/playwright/data-editor-landing.png' });

    // Buildings: no damage column; a building opens with "Propose changes" and nothing an administrator would edit.
    await page.locator('#console-sidebar [data-section=buildings]').click();
    await expect(page.locator('#console-main table')).toBeVisible();
    await expect(page.locator('#console-main thead')).not.toContainText('Damage');
    await page.locator('#console-main tbody tr th button').first().click();
    const panel = page.locator('[data-building-panel]');
    await expect(panel.getByRole('button', { name: 'Propose changes' })).toBeVisible();
    for (const name of ['Edit', 'New assessment', 'Delete building']) await expect(panel.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(panel).not.toContainText('Repair cost');
    await panel.getByRole('button', { name: 'Propose changes' }).click();
    await expect(panel.getByRole('button', { name: 'Submit for review' })).toBeVisible();
    await expect(panel.locator('#building-damagePercent')).toHaveCount(0);
    await expect(panel.locator('#building-repairCost')).toHaveCount(0);
    await page.screenshot({ path: '.browser-test/playwright/data-editor-building.png' });

    // A forbidden section by URL: back home, no "no permission" page.
    for (const section of ['users', 'dashboard', 'networks', 'review', 'reports']) {
      await page.goto(`/admin/assets?section=${section}`);
      await expect(page.locator('#console-main h1')).toHaveText('My edits');
      expect(NO_ACCESS.test(await page.locator('body').innerText())).toBe(false);
    }

    // The map: only the buildings and roads layers.
    await page.goto('/admin/assets?section=map');
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('[data-layer]').first()).toBeAttached({ timeout: 180_000 });
    const layers = await frame.locator('[data-layer]').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.layer));
    expect(layers.sort()).toEqual(['buildings', 'roads']);
    await close();
  });

  test('shape edit on the map and review: reject with a reason, fix, approve', async ({ browser }) => {
    const editor = await signIn(browser, EDITOR, EDITOR_PASSWORD);
    // A mapped building without an open edit of the editor's.
    type Building = { id: string; externalId: string | null; name: string | null; nameAr: string | null; geometry: unknown; footprintAreaSqm: string | null };
    const list = await api<{ data: Building[] }>(editor.token, '/assets/buildings?limit=100');
    const mine = await api<{ data: { entityId: string; status: string }[] }>(editor.token, '/assessments?mine=true&kind=DATA_EDIT&limit=100');
    const busy = new Set(mine.data.filter((row) => row.status !== 'APPROVED').map((row) => row.entityId));
    const building = list.data.find(
      (row) =>
        row.externalId &&
        !busy.has(row.id) &&
        (row.geometry as { type: string; coordinates: unknown[][] }).coordinates.length === 1 &&
        Number(row.footprintAreaSqm) > 150 &&
        Number(row.footprintAreaSqm) < 1500,
    )!;
    expect(building, 'a mapped building to edit').toBeTruthy();
    const title = building.name || building.nameAr || building.externalId!;
    const admin = ADMIN_PASSWORD ? await signIn(browser, ADMIN, ADMIN_PASSWORD).catch(() => null) : null;
    try {
      await editor.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(building.externalId!)}&edit=building&id=${building.id}`);
      let frame = await editBar(editor.page);
      const areaBefore = await frame.locator('[data-edit-bar] p span').innerText();
      await dragCorner(editor.page, frame, 0, 40, 25);
      await expect(frame.locator('[data-edit-bar] p span')).not.toHaveText(areaBefore);
      await editor.page.screenshot({ path: '.browser-test/playwright/data-editor-shape-edit.png' });
      await frame.locator('[data-edit-bar] button[data-primary]').click();
      await expect(frame.locator('[data-edit-notice]')).toBeVisible();
      await expect(frame.locator('.pending-edits polygon').first()).toBeAttached();
      await editor.page.screenshot({ path: '.browser-test/playwright/data-editor-pending.png' });
      // Nothing changed on the record.
      expect((await api<Building>(editor.token, `/assets/buildings/${building.id}`)).geometry).toEqual(building.geometry);

      // The reviewer: the data edit with its preview; reject with a reason.
      const reviewer = await signIn(browser, REVIEWER, PASSWORD);
      await reviewer.page.goto('/admin/assets?section=review&kind=DATA_EDIT');
      const row = reviewer.page.locator('#console-main tbody tr', { hasText: title }).first();
      await row.getByRole('button', { name: 'Review' }).click();
      const dialog = reviewer.page.getByRole('dialog');
      await expect(dialog.locator('figure svg')).toBeVisible();
      await expect(dialog).toContainText('Area');
      await reviewer.page.waitForTimeout(600);
      await reviewer.page.screenshot({ path: '.browser-test/playwright/reviewer-preview.png' });
      await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
      await dialog.locator('#review-reason').fill('Keep the north wall on the street line.');
      await dialog.getByRole('button', { name: 'Reject with this reason' }).click();
      await expect(dialog).toBeHidden();

      // The editor sees the reason in My edits, fixes the shape on the map and submits again.
      await editor.page.goto('/admin/assets?section=edits');
      await expect(editor.page.locator('#console-main')).toContainText('Keep the north wall on the street line.');
      await editor.page.locator('#console-main tbody tr', { hasText: title }).first().getByRole('button', { name: title, exact: true }).click();
      await editor.page.getByRole('dialog').getByRole('button', { name: 'Edit shape on the map' }).click();
      frame = await editBar(editor.page);
      await dragCorner(editor.page, frame, 1, -20, 10);
      await frame.locator('[data-edit-bar] button[data-primary]').click();
      await expect(frame.locator('[data-edit-notice]')).toBeVisible();

      // The reviewer approves; the record now has the new footprint.
      await reviewer.page.goto('/admin/assets?section=review&kind=DATA_EDIT');
      await reviewer.page.locator('#console-main tbody tr', { hasText: title }).first().getByRole('button', { name: 'Review' }).click();
      await reviewer.page
        .getByRole('dialog')
        .getByRole('button', { name: /^(Approve|Approve anyway)$/ })
        .click();
      await expect(reviewer.page.getByRole('dialog')).toBeHidden();
      const after = await api<Building>(editor.token, `/assets/buildings/${building.id}`);
      expect(after.geometry).not.toEqual(building.geometry);
      expect(after.footprintAreaSqm).not.toBe(building.footprintAreaSqm);
      // The editor's map draws the approved footprint (re-voxelized), with no dashed outline left for it.
      await editor.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(building.externalId!)}`);
      const map = editor.page.frameLocator('iframe');
      // The model has loaded and the reference tools (which re-voxelize edited buildings) are mounted.
      await expect(map.locator('.voxel-map-tools')).toBeAttached({ timeout: 180_000 });
      await expect(map.getByText(/Loading/)).toHaveCount(0, { timeout: 180_000 });
      // The approved building was re-voxelized in the browser.
      await expect(map.locator('[data-voxel-patches]')).toBeAttached();
      expect(Number(await map.locator('[data-voxel-patches]').getAttribute('data-voxel-patches'))).toBeGreaterThan(0);
      await editor.page.waitForTimeout(4000);
      await editor.page.screenshot({ path: '.browser-test/playwright/data-editor-approved.png' });
      await reviewer.close();
    } finally {
      // Put the original footprint back (the change log keeps both steps).
      const now = admin?.token ? await api<Building>(admin.token, `/assets/buildings/${building.id}`).catch(() => null) : null;
      if (admin?.token && now && JSON.stringify(now.geometry) !== JSON.stringify(building.geometry))
        await api(admin.token, `/assets/buildings/${building.id}`, {
          method: 'PATCH',
          body: { geometry: building.geometry, ...(building.footprintAreaSqm ? { footprintAreaSqm: Number(building.footprintAreaSqm) } : {}) },
        }).catch(() => undefined);
      await admin?.close();
      await editor.close();
    }
  });
});
