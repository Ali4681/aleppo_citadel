/**
 * Road markings on the 3D map (playwright.config.ts says how to run it).
 *  - Closures: an approved closure shows gray hatching with a barrier at each end and a tooltip (reason, note,
 *    Overdue for editors); the editor has "Close road" on the road's card; the layer toggle hides them.
 *  - Dead ends: an approved dead end shows a "⊥" marker with a "Dead end" tooltip and its note; the data editor
 *    selects a road, opens an end's menu (the API's hint and the connected-end rule), proposes a dead end and sees it
 *    dashed until review.
 * Everything changed is put back afterwards (the proposal is approved and the administrator clears the mark, so no open edit is left).
 */
import { expect, test, type FrameLocator } from '@playwright/test';
import { API, signIn } from './support/session';

const PASSWORD = process.env.E2E_PASSWORD ?? '';
const EDITOR_PASSWORD = process.env.E2E_DATA_EDITOR_PASSWORD ?? PASSWORD;

test.skip(!PASSWORD, 'Set E2E_PASSWORD (and E2E_DATA_EDITOR_PASSWORD when it differs).');

const api = async <T>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
  const response = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
};
/**
 * Where a shown map tooltip sits: inside the window and below the map's top bar (--map-top), whichever way the page
 * reads, and whether it was flipped under its point.
 */
async function tipBox(map: FrameLocator, selector: string) {
  return map.locator(selector).evaluate((tip) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;inset-block-start:var(--map-top,0px)';
    tip.parentElement!.append(probe);
    const top = probe.getBoundingClientRect().top;
    probe.remove();
    const box = tip.getBoundingClientRect();
    return {
      fits: box.top >= top - 0.5 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth,
      below: tip.classList.contains('map-tip-below'),
      dir: document.documentElement.dir || getComputedStyle(tip).direction,
      box: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom), Math.round(top), innerWidth, innerHeight].join(','),
    };
  });
}
type End = { end: 'start' | 'end'; connected: boolean; suggested: boolean; deadEnd: boolean };
type Road = { id: string; externalId: string | null; deadEnd: string };

/** Roads (mapped, without a dead end) with one free end, for the checks. */
async function roadsWithFreeEnd(token: string, count: number, skip = new Set<string>()) {
  const list = await api<{ data: Road[] }>(token, '/assets/roads?limit=100');
  const found: { road: Road; free: End }[] = [];
  for (const road of list.data) {
    if (!road.externalId || road.deadEnd !== 'NONE' || skip.has(road.id)) continue;
    const { ends } = await api<{ ends: End[] }>(token, `/assets/roads/${road.id}/ends`);
    const free = ends.find((end) => !end.connected);
    if (free && ends.some((end) => end.connected)) found.push({ road, free });
    if (found.length === count) break;
  }
  return found;
}

test.describe.serial('road markings', () => {
  // Each test loads the 3D map up to four times (one of them right to left).
  test.describe.configure({ timeout: 600_000 });
  test('dead ends: approved marker and tooltip; the editor proposes one on the map', async ({ browser }) => {
    const admin = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD);
    const editor = await signIn(browser, 'data.editor@test.aleppo.local', EDITOR_PASSWORD);
    const mine = async () =>
      (await api<{ data: { id: string; entityId: string; status: string }[] }>(editor.token, '/assessments?mine=true&kind=DATA_EDIT&entityType=road&limit=100'))
        .data;
    // An editor has one open edit per record (a rejected one stays open to be fixed), so the proposed road is one
    // without an open edit of theirs.
    const open = new Set((await mine()).filter((row) => ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(row.status)).map((row) => row.entityId));
    const [shown, proposed] = await roadsWithFreeEnd(admin.token, 2, open);
    expect(shown && proposed, 'two roads with a free end').toBeTruthy();
    const value = (end: End) => (end.end === 'start' ? 'START' : 'END');
    await api(admin.token, `/assets/roads/${shown.road.id}`, { method: 'PATCH', body: { deadEnd: value(shown.free), deadEndNote: 'E2E gate' } });
    // Afterwards the proposal is closed (approved, then the administrator clears the mark), so it blocks no later run;
    // a draft is discarded.
    const clearProposals = async () => {
      for (const row of (await mine()).filter((item) => item.entityId === proposed.road.id)) {
        if (row.status === 'SUBMITTED') await api(admin.token, `/assessments/${row.id}/approve`, { method: 'POST', body: {} });
        if (row.status === 'DRAFT') await api(editor.token, `/assessments/${row.id}`, { method: 'DELETE' });
      }
      await api(admin.token, `/assets/roads/${proposed.road.id}`, { method: 'PATCH', body: { deadEnd: 'NONE', deadEndNote: '' } });
    };
    let editId = '';
    try {
      // Everyone sees the approved dead end: the marker, and its tooltip with the note.
      await admin.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(shown.road.externalId!)}`);
      const map = admin.page.frameLocator('iframe');
      const marker = map.locator('.dead-end-hit[aria-label="Dead end"]').first();
      await expect(marker).toBeAttached({ timeout: 180_000 });
      await expect(map.locator('path.dead-end-marker:not(.dead-end-pending)').first()).toBeAttached();
      await admin.page.waitForTimeout(2500);
      // On the selected road the end handles sit past the road's ends: the marker stays visible and takes the pointer.
      const overlap = await map.locator('.dead-ends').evaluate((layer) => {
        const marks = [...layer.querySelectorAll('path.dead-end-marker')].map((path) => path.getBoundingClientRect());
        return [...layer.querySelectorAll('.dead-end-handle')].some((handle) => {
          const box = handle.getBoundingClientRect(),
            x = box.left + box.width / 2,
            y = box.top + box.height / 2;
          // The visible dot is 12 px wide.
          return marks.some((mark) => x + 6 > mark.left && x - 6 < mark.right && y + 6 > mark.top && y - 6 < mark.bottom);
        });
      });
      expect(overlap, 'an end handle covers the dead-end marker').toBe(false);
      await expect(map.locator('.dead-end-handle')).toHaveCount(2);
      await marker.hover({ force: true });
      await expect(map.locator('.dead-end-tooltip')).toBeVisible();
      await expect(map.locator('.dead-end-tooltip')).toContainText('Dead end');
      await expect(map.locator('.dead-end-tooltip')).toContainText('E2E gate');
      expect((await tipBox(map, '.dead-end-tooltip')).fits, 'the tooltip stays under the top bar and in the window').toBe(true);
      // Keyboard focus shows it too.
      await marker.blur();
      await marker.focus();
      await expect(map.locator('.dead-end-tooltip')).toBeVisible();
      await admin.page.screenshot({ path: '.browser-test/playwright/dead-end-marker.png' });

      // Right to left (Arabic): the same marker and a tooltip that fits.
      const arabic = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD, { locale: 'ar' });
      try {
        await arabic.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(shown.road.externalId!)}`);
        const rtlMap = arabic.page.frameLocator('iframe');
        const rtlMarker = rtlMap.locator('.dead-end-hit').first();
        await expect(rtlMarker).toBeAttached({ timeout: 180_000 });
        await arabic.page.waitForTimeout(2500);
        await rtlMarker.focus();
        const rtlTip = rtlMap.locator('.dead-end-tooltip');
        await expect(rtlTip).toContainText('طريق مسدود');
        const box = await tipBox(rtlMap, '.dead-end-tooltip');
        expect(box.dir).toBe('rtl');
        expect(box.fits, `the Arabic tooltip stays under the top bar and in the window (${box.box})`).toBe(true);
        await arabic.page.screenshot({ path: '.browser-test/playwright/dead-end-marker-rtl.png' });
      } finally {
        await arabic.close();
      }
      // The legend and the toggle under the roads layer.
      await expect(map.locator('#legend-items')).toContainText('Dead end');
      await expect(map.locator('[data-road-mark="deadEnds"]')).toBeAttached();

      // The data editor selects the other road, opens its free end and proposes a dead end.
      await editor.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(proposed.road.externalId!)}`);
      const editorMap = editor.page.frameLocator('iframe');
      const handle = editorMap.locator(`.dead-end-handle[data-end="${proposed.free.end}"]`);
      await expect(handle).toBeAttached({ timeout: 180_000 });
      await editor.page.waitForTimeout(2500);
      await handle.click({ force: true });
      const menu = editorMap.locator('.dead-end-menu');
      await expect(menu).toContainText('probably a dead end');
      await menu.locator('textarea').fill('E2E proposal');
      await menu.getByRole('button', { name: 'Mark as dead end' }).click();
      await expect(editorMap.locator('.dead-end-notice')).toContainText('Sent for review');
      await expect(editorMap.locator('path.dead-end-pending').first()).toBeAttached();
      await editor.page.screenshot({ path: '.browser-test/playwright/dead-end-pending.png' });
      // The road is unchanged until a reviewer approves.
      expect((await api<Road>(admin.token, `/assets/roads/${proposed.road.id}`)).deadEnd).toBe('NONE');
      const mine = await api<{ data: { id: string; entityId: string; status: string }[] }>(
        editor.token,
        '/assessments?mine=true&kind=DATA_EDIT&entityType=road',
      );
      editId = mine.data.find((row) => row.entityId === proposed.road.id && row.status === 'SUBMITTED')?.id ?? '';
      expect(editId).toBeTruthy();
      // A connected end cannot be marked (the menu says why and offers no mark button).
      const connected = editorMap.locator(`.dead-end-handle[data-end="${proposed.free.end === 'start' ? 'end' : 'start'}"]`);
      await connected.click({ force: true });
      await expect(menu).toContainText('connects to another road');
      await expect(menu.getByRole('button', { name: 'Mark as dead end' })).toBeDisabled();

      // While it waits for review the free end says so and offers nothing to send.
      await handle.click({ force: true });
      await expect(menu).toContainText('waiting for review');
      await expect(menu.getByRole('button', { name: 'Mark as dead end' })).toBeDisabled();
      // Rejected with a reason: the menu says it was rejected, shows the reason and offers "Fix and resubmit".
      await api(admin.token, `/assessments/${editId}/reject`, { method: 'POST', body: { reason: 'E2E: check the end on site' } });
      await editor.page.reload();
      await expect(handle).toBeAttached({ timeout: 180_000 });
      await editor.page.waitForTimeout(2500);
      await handle.click({ force: true });
      await expect(menu).toContainText('was rejected');
      await expect(menu).toContainText('E2E: check the end on site');
      await expect(menu).not.toContainText('waiting for review');
      await editor.page.screenshot({ path: '.browser-test/playwright/dead-end-rejected.png' });
      await menu.getByRole('button', { name: 'Fix and resubmit' }).click();
      await expect(editorMap.locator('.dead-end-notice')).toContainText('Sent for review');
      // The same edit, sent again.
      const again = await api<{ data: { id: string; status: string }[] }>(editor.token, '/assessments?mine=true&kind=DATA_EDIT&entityType=road');
      expect(again.data.find((row) => row.id === editId)?.status).toBe('SUBMITTED');
    } finally {
      await clearProposals().catch(() => undefined);
      await api(admin.token, `/assets/roads/${shown.road.id}`, { method: 'PATCH', body: { deadEnd: 'NONE', deadEndNote: '' } }).catch(() => undefined);
      await editor.close();
      await admin.close();
    }
  });
  test('closures: hatching, barrier icons and tooltip on an approved closure; the editor’s "Close road"', async ({ browser }) => {
    const admin = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD);
    const editor = await signIn(browser, 'data.editor@test.aleppo.local', EDITOR_PASSWORD);
    const reviewer = await signIn(browser, 'reviewer@test.aleppo.local', PASSWORD);
    type Listed = Road & { lengthMeters: string | null };
    const list = await api<{ data: Listed[] }>(admin.token, '/assets/roads?limit=100');
    let road: Listed | undefined;
    for (const candidate of list.data) {
      if (!candidate.externalId || Number(candidate.lengthMeters) < 60) continue;
      const closures = await api<{ data: { status: string }[] }>(admin.token, `/assets/roads/${candidate.id}/closures`);
      if (!closures.data.some((row) => row.status === 'ACTIVE')) {
        road = candidate;
        break;
      }
    }
    expect(road, 'a mapped road without an active closure').toBeTruthy();
    const propose = (closure: Record<string, unknown>) =>
      api<{ id: string }>(editor.token, '/assessments', {
        method: 'POST',
        body: { kind: 'DATA_EDIT', entityType: 'road', entityId: road!.id, changes: { closure }, submit: true },
      });
    const approve = (id: string) => api(reviewer.token, `/assessments/${id}/approve`, { method: 'POST', body: {} });
    // Closed since 1 December, expected to reopen on 5 December: overdue now.
    await approve(
      (
        await propose({
          action: 'close',
          fromMeters: 10,
          toMeters: 40,
          reason: 'BARRIER',
          note: 'E2E barrier',
          closedSince: '2026-12-01',
          reopenExpected: '2026-12-05',
        })
      ).id,
    );
    const [active] = (await api<{ data: { id: string; status: string }[] }>(admin.token, `/assets/roads/${road!.id}/closures`)).data.filter(
      (row) => row.status === 'ACTIVE',
    );
    try {
      await editor.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(road!.externalId!)}`);
      const map = editor.page.frameLocator('iframe');
      await expect(map.locator('polyline.closure-band').first()).toBeAttached({ timeout: 180_000 });
      await expect(map.locator('.closure-barrier')).toHaveCount(2);
      await editor.page.waitForTimeout(2500);
      await map.locator('.closure-barrier').first().hover({ force: true });
      const tooltip = map.locator('.closure-tooltip');
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText('Closed: Barrier');
      await expect(tooltip).toContainText('E2E barrier');
      await expect(tooltip).toContainText('Overdue');
      expect((await tipBox(map, '.closure-tooltip')).fits, 'the tooltip stays under the top bar and in the window').toBe(true);
      // Each barrier's tooltip fits, the one near the top bar included (flipped under it).
      for (const index of [0, 1]) {
        await map.locator('.closure-barrier').nth(index).focus();
        expect((await tipBox(map, '.closure-tooltip')).fits, `barrier ${index + 1}: the tooltip fits`).toBe(true);
      }
      await editor.page.screenshot({ path: '.browser-test/playwright/closure-map.png' });
      // The legend, the toggle under the roads layer, and "Close road" on the selected road's card.
      await expect(map.locator('#legend-items')).toContainText('Closed road');
      await expect(map.locator('[data-road-mark="closures"]')).toBeAttached();
      await expect(map.locator('[data-closures]')).toBeAttached();
      // Turning the toggle off hides the hatching.
      await map.locator('[data-road-mark="closures"]').evaluate((input) => (input as HTMLInputElement).click());
      await expect(map.locator('polyline.closure-band')).toHaveCount(0);
      await map.locator('[data-road-mark="closures"]').evaluate((input) => (input as HTMLInputElement).click());

      // Right to left (Arabic): both barriers' tooltips fit.
      const arabic = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD, { locale: 'ar' });
      try {
        await arabic.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(road!.externalId!)}`);
        const rtlMap = arabic.page.frameLocator('iframe');
        await expect(rtlMap.locator('.closure-barrier')).toHaveCount(2, { timeout: 180_000 });
        await arabic.page.waitForTimeout(2500);
        for (const index of [0, 1]) {
          await rtlMap.locator('.closure-barrier').nth(index).focus();
          await expect(rtlMap.locator('.closure-tooltip')).toContainText('مغلق');
          const box = await tipBox(rtlMap, '.closure-tooltip');
          expect(box.dir).toBe('rtl');
          expect(box.fits, `barrier ${index + 1}: the Arabic tooltip fits (${box.box})`).toBe(true);
        }
        await arabic.page.screenshot({ path: '.browser-test/playwright/closure-map-rtl.png' });
      } finally {
        await arabic.close();
      }
    } finally {
      // Reopened through review too; the closure stays in the road's history.
      if (active) await approve((await propose({ action: 'reopen', closureId: active.id, note: 'End-to-end test' })).id).catch(() => undefined);
      await reviewer.close();
      await editor.close();
      await admin.close();
    }
  });

  test('closures: an administrator closes a whole road from the map, saved at once (no review), in the change log', async ({ browser }) => {
    const admin = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD);
    const list = await api<{ data: (Road & { lengthMeters: string | null })[] }>(admin.token, '/assets/roads?limit=100');
    let road: Road | undefined;
    for (const candidate of list.data) {
      if (!candidate.externalId || Number(candidate.lengthMeters) < 60) continue;
      const closures = await api<{ data: { status: string }[] }>(admin.token, `/assets/roads/${candidate.id}/closures`);
      if (!closures.data.some((row) => row.status === 'ACTIVE')) {
        road = candidate;
        break;
      }
    }
    expect(road, 'a mapped road without an active closure').toBeTruthy();
    const active = async () =>
      (await api<{ data: { id: string; status: string; whole: boolean }[] }>(admin.token, `/assets/roads/${road!.id}/closures`)).data.filter(
        (row) => row.status === 'ACTIVE',
      );
    try {
      await admin.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(road!.externalId!)}`);
      const map = admin.page.frameLocator('iframe');
      await map.locator('[data-closures]').evaluate((item) => (item as HTMLElement).click(), undefined, { timeout: 180_000 });
      const panel = map.locator('.closure-panel');
      await expect(panel).toBeVisible();
      await panel.getByRole('button', { name: 'Close road' }).click();
      // Administrators save at once: no draft, no review note.
      await expect(panel.getByRole('radio', { name: 'Whole road' })).toHaveAttribute('aria-checked', 'true');
      await expect(panel.getByRole('button', { name: 'Save draft' })).toBeHidden();
      await expect(panel).toContainText('Saved at once and recorded in the change log.');
      // The reason is the console's dropdown and the dates its calendar (not the browser's own controls).
      await panel.getByRole('combobox', { name: 'Reason' }).click();
      await expect(map.getByRole('listbox')).toBeVisible();
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-reason-menu.png' });
      await map.getByRole('option', { name: 'Maintenance' }).click();
      await expect(panel.getByRole('combobox', { name: 'Reason' })).toContainText('Maintenance');
      await panel.locator('#closure-expected').click();
      await expect(map.locator('#closure-expected-calendar').getByRole('grid')).toBeVisible();
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-calendar.png' });
      await admin.page.keyboard.press('Escape');
      await expect(panel).toBeVisible();
      await panel.locator('textarea').first().fill('E2E admin closure');
      await panel.getByRole('button', { name: 'Save closure' }).click();
      await expect(map.locator('.closure-notice')).toContainText('Closure saved.');
      await expect(panel).toBeHidden();
      // Saved and drawn as an approved closure (solid, not the dashed proposal).
      const [saved] = await active();
      expect(saved?.whole).toBe(true);
      await expect(map.locator('polyline.closure-band').first()).toBeAttached();
      await expect(map.locator('polyline.closure-pending')).toHaveCount(0);
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-admin.png' });
      const log = await api<{ data: { entityId: string; after: { closure?: { id: string } } }[] }>(
        admin.token,
        '/assets/audit?entityType=road&action=UPDATE&limit=10',
      );
      expect(log.data.some((entry) => entry.entityId === road!.id && entry.after?.closure?.id === saved.id)).toBe(true);

      // A click on the closure (its barrier) opens the road's closures with "Reopen" ready; reopening it there works.
      const barrier = map.locator('.closure-barrier').first();
      await expect(barrier).toBeAttached();
      await barrier.click({ force: true });
      await expect(panel).toBeVisible();
      const reopen = panel.getByRole('button', { name: 'Reopen', exact: true });
      await expect(reopen).toBeFocused();
      await reopen.click();
      await panel.getByRole('button', { name: 'Reopen road' }).click();
      await expect(map.locator('.closure-notice')).toContainText('Road reopened.');
      await expect.poll(async () => (await active()).length).toBe(0);
    } finally {
      for (const row of await active().catch(() => []))
        await api(admin.token, `/assets/roads/${road!.id}`, {
          method: 'PATCH',
          body: { closure: { action: 'reopen', closureId: row.id, note: 'End-to-end test' } },
        }).catch(() => undefined);
      await admin.close();
    }
  });
  test('closures: choosing part of a road (A and B placed at once, a real drag, a click moves the nearer point; nothing saved)', async ({ browser }) => {
    const admin = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD, { locale: 'ar', storage: { theme: 'dark' } });
    await admin.page.setViewportSize({ width: 1600, height: 900 });
    const list = await api<{ data: (Road & { lengthMeters: string | null })[] }>(admin.token, '/assets/roads?limit=100');
    const road = list.data.find((row) => row.externalId && Number(row.lengthMeters) > 150);
    expect(road, 'a mapped road over 150 m').toBeTruthy();
    try {
      await admin.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(road!.externalId!)}`);
      const frame = admin.page.locator('iframe');
      const map = admin.page.frameLocator('iframe');
      await map.locator('[data-closures]').evaluate((item) => (item as HTMLElement).click(), undefined, { timeout: 180_000 });
      const panel = map.locator('.closure-panel');
      await panel.locator('.closure-actions button[data-primary]').click();
      // The docked panel takes the road card's place.
      await expect(map.locator('#info')).toBeHidden();
      // The camera has flown to the road before the part is chosen (A and B go on the stretch in view).
      await admin.page.waitForTimeout(2500);
      await panel.getByRole('radio').nth(1).click();
      const a = map.locator('.closure-handle').nth(0),
        b = map.locator('.closure-handle').nth(1);
      await expect(a).toBeVisible();
      await expect(b).toBeVisible();
      await expect(map.locator('polyline.closure-track').first()).toBeAttached();
      await expect(map.locator('polyline.closure-drawing').first()).toBeAttached();
      const lengthText = () => panel.locator('.closure-length').textContent();
      const value = async (handle: typeof a) => Number(await handle.getAttribute('aria-valuenow'));

      // A save with a problem shows the error; changing the points clears it.
      await map.locator('.closure-panel .closure-error').evaluate((node) => ((node as HTMLElement).hidden = false));
      await a.focus();
      await admin.page.keyboard.press('ArrowRight');
      await expect(map.locator('.closure-panel .closure-error')).toBeHidden();

      // A real drag: B moves with the pointer over many steps (not one jump) and ends near it.
      const offset = (await frame.boundingBox())!;
      // Points of the road on screen, clear of the panel and the edges (iframe coordinates).
      const visible = () =>
        map.locator('.closures').evaluate((layer) => {
          const rect = layer.querySelector('.closure-panel')!.getBoundingClientRect();
          const out: number[][] = [];
          for (const line of layer.querySelectorAll('polyline.closure-track')) {
            const pts = line
              .getAttribute('points')!
              .split(' ')
              .map((pair) => pair.split(',').map(Number));
            for (let i = 1; i < pts.length; i++)
              for (let k = 0; k < 10; k++) {
                const x = pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / 10,
                  y = pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / 10;
                const inside = x > rect.left - 20 && x < rect.right + 20 && y > rect.top - 20 && y < rect.bottom + 20;
                if (!inside && x > 80 && y > 140 && x < innerWidth - 80 && y < innerHeight - 120) out.push([x, y]);
              }
          }
          return out;
        });
      const centre = async (handle: typeof a) => {
        const r = (await handle.boundingBox())!;
        return [r.x + r.width / 2 - offset.x, r.y + r.height / 2 - offset.y];
      };
      const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const onScreen = await visible();
      expect(onScreen.length, 'part of the road on screen').toBeGreaterThan(4);
      const bAt = await centre(b);
      const target = onScreen.reduce((best, p) => (dist(p, bAt) > dist(best, bAt) ? p : best));
      const before = { b: await value(b), length: await lengthText() };
      const box = (await b.boundingBox())!;
      await admin.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await admin.page.mouse.down();
      await admin.page.mouse.move(offset.x + target[0], offset.y + target[1], { steps: 12 });
      await admin.page.mouse.up();
      const after = (await b.boundingBox())!;
      expect(
        Math.hypot(after.x + after.width / 2 - (offset.x + target[0]), after.y + after.height / 2 - (offset.y + target[1])),
        'B ends at the pointer',
      ).toBeLessThan(30);
      expect(await value(b)).not.toBe(before.b);
      expect(await lengthText()).not.toBe(before.length);
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-part-dragged.png' });

      // A click on the road moves the nearer point there; a click off the road keeps the form.
      const aAt = await centre(a);
      const near = (await visible()).filter((p) => dist(p, aAt) > 40).sort((p, q) => dist(p, aAt) - dist(q, aAt))[0];
      expect(near, 'a road point near A').toBeTruthy();
      const aBefore = await value(a);
      await admin.page.mouse.click(offset.x + near[0], offset.y + near[1]);
      await expect.poll(() => value(a)).not.toBe(aBefore);
      // The camera saw the button go up: moving the mouse afterwards (no button held) does not turn the map.
      const still = async () => {
        const at = await centre(a);
        await admin.page.mouse.move(offset.x + 700, offset.y + 500, { steps: 8 });
        await admin.page.mouse.move(offset.x + 900, offset.y + 600, { steps: 8 });
        await admin.page.waitForTimeout(300);
        expect(dist(await centre(a), at), 'the map did not move').toBeLessThan(2);
      };
      await still();
      await admin.page.mouse.click(offset.x + 40, offset.y + (await frame.boundingBox())!.height - 140);
      await expect(panel).toBeVisible();
      await expect(map.locator('.closure-handle').nth(0)).toBeVisible();
      await still();
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-part-rtl-dark.png' });
      // Tablet and phone: the panel stays clear of most of the map (a bottom sheet on phones).
      await admin.page.setViewportSize({ width: 800, height: 900 });
      await admin.page.waitForTimeout(800);
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-part-800.png' });
      await admin.page.setViewportSize({ width: 390, height: 844 });
      await admin.page.waitForTimeout(800);
      await admin.page.screenshot({ path: '.browser-test/playwright/closure-part-390.png' });
      await admin.page.setViewportSize({ width: 1600, height: 900 });
      await admin.page.waitForTimeout(500);

      // Cancel: nothing was saved; the card comes back.
      await panel.locator('.closure-actions button').first().click();
      await expect(panel).toBeHidden();
      await expect(map.locator('#info')).toBeVisible();
    } finally {
      await admin.close();
    }
  });
  test('route: an administrator changes a road’s line on the map, saved at once (no draft, no review), in the change log', async ({ browser }) => {
    const admin = await signIn(browser, 'system.admin@test.aleppo.local', PASSWORD);
    const list = await api<{ data: (Road & { lengthMeters: string | null })[] }>(admin.token, '/assets/roads?limit=100');
    let road: Road | undefined;
    for (const candidate of list.data) {
      if (!candidate.externalId || candidate.deadEnd !== 'NONE' || Number(candidate.lengthMeters) < 60) continue;
      const closures = await api<{ data: { status: string }[] }>(admin.token, `/assets/roads/${candidate.id}/closures`);
      if (!closures.data.length) {
        road = candidate;
        break;
      }
    }
    expect(road, 'a mapped road without closures or dead ends').toBeTruthy();
    const original = (await api<{ geometry: unknown }>(admin.token, `/assets/roads/${road!.id}`)).geometry;
    try {
      // The road's card offers "Edit route" to the administrator too.
      await admin.page.goto(`/admin/assets?section=map&focus=${encodeURIComponent(road!.externalId!)}`);
      const map = admin.page.frameLocator('iframe');
      const button = map.locator('[data-edit-shape="road"]');
      await expect(button).toBeAttached({ timeout: 180_000 });
      await button.evaluate((item) => (item as HTMLElement).click());
      const bar = map.locator('[data-edit-bar]');
      await expect(bar).toBeVisible();
      await expect(map.locator('.road-draw-marker').first()).toBeVisible();
      await admin.page.waitForTimeout(2000);
      // Saved at once: no draft, no review.
      await expect(bar.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
      await expect(bar).toContainText('Saved at once and recorded in the change log');
      // A point well inside the map (not under the bar, the rail or the window's edges).
      let marker: { x: number; y: number; width: number; height: number } | null = null;
      for (const box of await Promise.all((await map.locator('.road-draw-marker').all()).map((item) => item.boundingBox())))
        if (box && box.x > 360 && box.x < 1300 && box.y > 300 && box.y < 780) {
          marker = box;
          break;
        }
      expect(marker, 'a point of the line in view').toBeTruthy();
      const x = marker!.x + marker!.width / 2,
        y = marker!.y + marker!.height / 2;
      await admin.page.mouse.move(x, y);
      await admin.page.mouse.down();
      for (let step = 1; step <= 8; step++) await admin.page.mouse.move(x + (30 * step) / 8, y + (20 * step) / 8);
      await admin.page.mouse.up();
      await expect(bar.getByRole('button', { name: 'Undo' })).toBeEnabled();
      // Shift while dragging a bend curves the line through it (the saved line is the curve, sampled).
      const markers = map.locator('.road-draw-marker');
      const count = await markers.count();
      let bend = -1;
      for (let index = 1; index < count - 1; index++) {
        const box = await markers.nth(index).boundingBox();
        if (box && box.x > 360 && box.x < 1300 && box.y > 300 && box.y < 780 && Math.hypot(box.x - marker!.x, box.y - marker!.y) > 30) {
          bend = index;
          break;
        }
      }
      if (bend > 0) {
        const box = (await markers.nth(bend).boundingBox())!;
        const bx = box.x + box.width / 2,
          by = box.y + box.height / 2;
        await admin.page.keyboard.down('Shift');
        await admin.page.mouse.move(bx, by);
        await admin.page.mouse.down();
        for (let step = 1; step <= 8; step++) await admin.page.mouse.move(bx - (25 * step) / 8, by + (25 * step) / 8);
        await admin.page.mouse.up();
        await admin.page.keyboard.up('Shift');
        await expect(markers.nth(bend)).toHaveAttribute('data-curved', '');
      }
      await admin.page.screenshot({ path: '.browser-test/playwright/route-admin-edit.png' });
      await bar.getByRole('button', { name: 'Save route' }).click();
      await expect(map.locator('[data-edit-notice]')).toContainText('Road route saved.');
      const saved = (await api<{ geometry: { coordinates: unknown[] } }>(admin.token, `/assets/roads/${road!.id}`)).geometry;
      expect(JSON.stringify(saved)).not.toBe(JSON.stringify(original));
      if (bend > 0) expect(saved.coordinates.length, 'the curve is saved as more points than the bends').toBeGreaterThan(count);
      const log = await api<{ data: { entityId: string; actorId?: string }[] }>(admin.token, '/assets/audit?entityType=road&action=UPDATE&limit=5');
      expect(log.data.some((entry) => entry.entityId === road!.id)).toBe(true);
    } finally {
      await api(admin.token, `/assets/roads/${road!.id}`, { method: 'PATCH', body: { geometry: original } }).catch(() => undefined);
      await admin.close();
    }
  });
});
