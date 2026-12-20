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
      await panel.locator('select').selectOption('MAINTENANCE');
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
    } finally {
      for (const row of await active().catch(() => []))
        await api(admin.token, `/assets/roads/${road!.id}`, {
          method: 'PATCH',
          body: { closure: { action: 'reopen', closureId: row.id, note: 'End-to-end test' } },
        }).catch(() => undefined);
      await admin.close();
    }
  });
});
