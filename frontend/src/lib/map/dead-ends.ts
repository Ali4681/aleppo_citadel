/**
 * Dead ends (no exit) on the 3D map. A dead end belongs to a road end: the road's first point (START), its last
 * (END) or both. Drawn as a DOM/SVG layer over the canvas, slightly above the ground, so buildings never hide it:
 *  - approved dead ends: a "⊥" marker (a short stem along the road and a bar across it) in the neutral --dead-end
 *    colour, with a "Dead end" tooltip and the note;
 *  - the data editor's own proposals not applied yet: the same marker dashed (nobody else sees them);
 *  - on a selected road, for people who may change it (data editors propose, administrators save), a handle on each
 *    end; it opens a small menu to mark or remove the dead end, with an optional note. The API says whether the end
 *    touches another road (then it cannot be one) or touches none (a hint that it probably is one).
 */
import { attr, el, label, text } from '@/i18n/dom';
import { t, type MessageKey } from '@/i18n/translate';
import { toLatinDigits } from '@/i18n/format';
import type { Feature } from './types';
import { linesOf } from './types';
import type { mapSession } from './map-session';
import { placeMenu, placeTip } from './map-tip';

type Session = ReturnType<typeof mapSession>;
type LonLat = [number, number];
type Point = { x: number; y: number };
type EndName = 'start' | 'end';
type Pending = { deadEnd: DeadEndValue; note: string; status: string; reason: string | null };
type Marker = { position: LonLat; previous: LonLat; note: string; pending: boolean; review?: boolean };
type EndInfo = { end: EndName; position: LonLat; connected: boolean; suggested: boolean; deadEnd: boolean };
export type DeadEndValue = 'NONE' | 'START' | 'END' | 'BOTH';

const SVG = 'http://www.w3.org/2000/svg';
const STORAGE = 'aleppo.map.deadEnds';

/** The ends a value marks, and the value for a set of marked ends. */
export const endsOfValue = (value: unknown): EndName[] =>
  value === 'BOTH' ? ['start', 'end'] : value === 'START' ? ['start'] : value === 'END' ? ['end'] : [];
export const valueOfEnds = (ends: EndName[]): DeadEndValue =>
  ends.includes('start') && ends.includes('end') ? 'BOTH' : ends.includes('start') ? 'START' : ends.includes('end') ? 'END' : 'NONE';

/** A road's start and end points with the point before each (the road's direction there). */
export function roadEnds(geometry: Feature['geometry']): Record<EndName, { position: LonLat; previous: LonLat }> | null {
  const lines = linesOf(geometry).filter((line) => line.length >= 2);
  if (!lines.length) return null;
  const first = lines[0],
    last = lines[lines.length - 1];
  const p = (value: number[]) => [Number(value[0]), Number(value[1])] as LonLat;
  return {
    start: { position: p(first[0]), previous: p(first[1]) },
    end: { position: p(last[last.length - 1]), previous: p(last[last.length - 2]) },
  };
}

/** "⊥" in screen pixels: a stem from the road into the end, and a bar across it at the end. */
export function markerPath(end: Point, previous: Point, size = 9) {
  let dx = end.x - previous.x,
    dy = end.y - previous.y;
  const length = Math.hypot(dx, dy) || 1;
  dx /= length;
  dy /= length;
  const stem = `M${(end.x - dx * size * 1.2).toFixed(1)},${(end.y - dy * size * 1.2).toFixed(1)}L${end.x.toFixed(1)},${end.y.toFixed(1)}`;
  const bar = `M${(end.x - dy * size).toFixed(1)},${(end.y + dx * size).toFixed(1)}L${(end.x + dy * size).toFixed(1)},${(end.y - dx * size).toFixed(1)}`;
  return `${stem}${bar}`;
}

const readVisible = () => {
  try {
    return localStorage.getItem(STORAGE) !== 'off';
  } catch {
    return true;
  }
};

/** How far (px) past a road's end its handle sits, clear of the "⊥" marker (whose bar is 9 px either side of the end). */
const HANDLE_OFFSET = 18;
/** The point `distance` pixels past `end`, continuing the direction from `previous`. */
export function beyond(end: Point, previous: Point, distance: number): Point {
  const dx = end.x - previous.x,
    dy = end.y - previous.y,
    length = Math.hypot(dx, dy);
  return length ? { x: end.x + (dx / length) * distance, y: end.y + (dy / length) * distance } : end;
}

/**
 * "Your edit of this record was rejected" and the reviewer's reason (the person's own words, in either direction), for
 * the map's edit menus and panels.
 */
export function rejectedNotice(reason: string | null) {
  const parts = [el('p', 'map.edit.rejected', undefined, 'dead-end-error')];
  if (reason) {
    const why = el('p', 'map.edit.rejectedReason', { reason: toLatinDigits(reason) }, 'dead-end-status');
    why.dir = 'auto';
    parts.push(why);
  }
  return parts;
}

/** Whether a screen point is in the window (with a margin for a marker half outside it). */
export const inView = (point: Point, margin = 24) =>
  point.x >= -margin && point.y >= -margin && point.x <= window.innerWidth + margin && point.y <= window.innerHeight + margin;

export function mountDeadEnds(options: {
  root: HTMLElement;
  /** Screen position of a ground point (slightly above it), or null off screen. */
  toScreen: (point: LonLat) => Point | null;
  roads: () => Feature[];
  /** False while the roads layer is hidden (or the network cutaway is on): no markers then. */
  shown?: () => boolean;
  session: Session;
  requestDraw: () => void;
}) {
  const { session } = options;
  const canPropose = session.access.proposesEdits;
  const canSave = session.can('roads.edit');
  const layer = el('div', undefined, undefined, 'dead-ends');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const hits = el('div', undefined, undefined, 'dead-end-hits');
  const handles = el('div', undefined, undefined, 'dead-end-handles');
  const tooltip = el('div', undefined, undefined, 'dead-end-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  const menu = el('div', undefined, undefined, 'dead-end-menu');
  menu.setAttribute('role', 'dialog');
  menu.hidden = true;
  layer.append(svg, hits, handles, tooltip, menu);
  options.root.append(layer);

  let visible = readVisible();
  /** The editor's open dead-end edits by road: SUBMITTED waits for review; DRAFT and REJECTED can be changed and sent again. */
  let pending = new Map<string, Pending>();
  let selected: { feature: Feature; externalId: string; assetId: string | null } | null = null;
  let menuFor: EndName | null = null;

  const keyOf = (feature: Feature) => [String(feature.id || ''), String(feature.properties?.assetId || '')].filter(Boolean);
  /** Markers to draw: the approved ones and, for the editor, their proposals (dashed). */
  function markers(): Marker[] {
    const list: Marker[] = [];
    for (const feature of options.roads()) {
      const ends = roadEnds(feature.geometry);
      if (!ends) continue;
      const note = String(feature.properties?.deadEndNote || '');
      // A change to the road's line can leave a dead end needing a check (moved, or now joined to another road).
      const review = Boolean(feature.properties?.deadEndReview);
      for (const end of endsOfValue(feature.properties?.deadEnd)) list.push({ ...ends[end], note, pending: false, review });
      const proposal = keyOf(feature)
        .map((key) => pending.get(key))
        .find(Boolean);
      if (proposal) for (const end of endsOfValue(proposal.deadEnd)) list.push({ ...ends[end], note: proposal.note, pending: true });
    }
    return list;
  }

  function showTooltip(marker: Marker, at: Point) {
    tooltip.replaceChildren(el('strong', 'map.deadEnd.label'));
    if (marker.pending) tooltip.append(el('span', 'map.deadEnd.pending'));
    if (marker.review && (canPropose || canSave || session.can('assessments.approve')))
      tooltip.append(el('em', 'map.deadEnd.needsReview', undefined, 'closure-overdue closure-review'));
    if (marker.note) {
      const note = el('span');
      note.dir = 'auto';
      note.textContent = toLatinDigits(marker.note);
      tooltip.append(note);
    }
    placeTip(tooltip, at, 14);
  }

  /**
   * The hit areas, kept across redraws (only moved and relabelled), so a focused or hovered marker keeps its focus and
   * its tooltip while the map moves. Those in use are always the first ones, so their order is the drawing order.
   */
  const pool: HTMLElement[] = [];
  const hitData = new WeakMap<HTMLElement, { marker: Marker; at: Point }>();
  let tipOwner: HTMLElement | null = null;
  function hitAt(index: number) {
    if (pool[index]) return pool[index];
    const hit = el('span', undefined, undefined, 'dead-end-hit');
    hit.tabIndex = 0;
    hit.setAttribute('role', 'img');
    const show = () => {
      const data = hitData.get(hit);
      if (!data) return;
      tipOwner = hit;
      showTooltip(data.marker, data.at);
    };
    const hide = () => {
      if (tipOwner === hit) tipOwner = null;
      tooltip.hidden = true;
    };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
    return (pool[index] = hit);
  }

  function update() {
    svg.replaceChildren();
    let used = 0;
    const on = visible && (options.shown?.() ?? true);
    layer.hidden = !on;
    for (const marker of on ? markers() : []) {
      const end = options.toScreen(marker.position),
        previous = options.toScreen(marker.previous);
      // Only markers in view: an off-screen marker cannot be seen, so it must not take keyboard focus either.
      if (!end || !previous || !inView(end)) continue;
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', markerPath(end, previous));
      path.setAttribute('class', marker.pending ? 'dead-end-marker dead-end-pending' : 'dead-end-marker');
      svg.append(path);
      // A focusable hit area over the marker carries the tooltip (hover and keyboard).
      const hit = hitAt(used++);
      label(hit, marker.pending ? 'map.deadEnd.pendingLabel' : 'map.deadEnd.label');
      hit.style.left = `${end.x}px`;
      hit.style.top = `${end.y}px`;
      hitData.set(hit, { marker, at: end });
      if (!hit.isConnected) hits.append(hit);
    }
    for (const hit of pool.slice(used)) {
      if (tipOwner === hit) tipOwner = null;
      hit.remove();
    }
    if (!tipOwner) tooltip.hidden = true;
    else {
      // The open tooltip follows its marker.
      const data = hitData.get(tipOwner)!;
      showTooltip(data.marker, data.at);
    }
    placeHandles();
  }

  /** The two end handles of the selected road (for people who may change dead ends). */
  function placeHandles() {
    handles.replaceChildren();
    if (!selected || !(canPropose || canSave)) return;
    const ends = roadEnds(selected.feature.geometry);
    if (!ends) return;
    for (const end of ['start', 'end'] as EndName[]) {
      const tip = options.toScreen(ends[end].position),
        back = options.toScreen(ends[end].previous);
      if (!tip) continue;
      // Just past the end of the road, so the dead-end marker on that end stays visible.
      const at = back ? beyond(tip, back, HANDLE_OFFSET) : tip;
      const handle = el('button', undefined, undefined, 'dead-end-handle');
      handle.type = 'button';
      handle.dataset.end = end;
      label(handle, end === 'start' ? 'map.deadEnd.handleStart' : 'map.deadEnd.handleEnd');
      handle.setAttribute('aria-haspopup', 'dialog');
      handle.setAttribute('aria-expanded', String(menuFor === end));
      handle.style.left = `${at.x}px`;
      handle.style.top = `${at.y}px`;
      handle.onclick = () => void openMenu(end, at);
      handles.append(handle);
    }
  }

  async function json<T>(response: Response): Promise<T> {
    const body = (await response.json().catch(() => ({}))) as T & { message?: unknown; code?: string };
    if (!response.ok) {
      const error = new Error(Array.isArray(body.message) ? body.message.join(' ') : String(body.message ?? `HTTP ${response.status}`));
      Object.assign(error, { code: body.code, status: response.status });
      throw error;
    }
    return body;
  }
  const messageOf = (reason: unknown): string => {
    const code = (reason as { code?: string }).code;
    if (code === 'DEAD_END_CONNECTED') return t('map.deadEnd.connected');
    if (code === 'EDIT_PENDING') return t('map.edit.waiting');
    if (reason instanceof TypeError) return t('map.edit.network');
    return reason instanceof Error ? reason.message : String(reason);
  };

  function closeMenu() {
    menu.hidden = true;
    menuFor = null;
    placeHandles();
  }

  async function openMenu(end: EndName, at: Point) {
    if (!selected) return;
    menuFor = end;
    menu.replaceChildren(el('p', 'map.deadEnd.loading', undefined, 'dead-end-status'));
    placeMenu(menu, at, 16);
    attr(menu, 'aria-label', end === 'start' ? 'map.deadEnd.handleStart' : 'map.deadEnd.handleEnd');
    const target = selected;
    let id = target.assetId,
      info: { deadEnd: DeadEndValue; deadEndNote: string | null; deadEndReview?: string | null; ends: EndInfo[] };
    try {
      if (!id) id = (await json<{ id: string }>(await session.fetch(`/assets/roads/lookup?externalId=${encodeURIComponent(target.externalId)}`))).id;
      info = await json(await session.fetch(`/assets/roads/${encodeURIComponent(id)}/ends`));
    } catch (reason) {
      menu.replaceChildren(
        el('p', (reason as { status?: number }).status === 404 ? 'map.edit.notRegistered' : 'map.deadEnd.loadError', undefined, 'dead-end-error'),
      );
      return;
    }
    if (menuFor !== end || selected !== target) return;
    const here = info.ends.find((item) => item.end === end);
    if (!here) {
      closeMenu();
      return;
    }
    const open = pending.get(id);
    // Only an edit waiting for review blocks a new one; a rejected one is fixed and sent again (the API merges it).
    const waiting = open?.status === 'SUBMITTED';
    const rejected = open?.status === 'REJECTED';
    const heading = el('strong', end === 'start' ? 'map.deadEnd.handleStart' : 'map.deadEnd.handleEnd');
    const status = el(
      'p',
      here.deadEnd ? 'map.deadEnd.marked' : here.connected ? 'map.deadEnd.connected' : 'map.deadEnd.suggested',
      undefined,
      here.connected && !here.deadEnd ? 'dead-end-error' : 'dead-end-status',
    );
    const noteId = `dead-end-note-${end}`;
    const noteLabel = el('label', 'map.deadEnd.note');
    noteLabel.htmlFor = noteId;
    const note = document.createElement('textarea');
    note.id = noteId;
    note.rows = 2;
    note.maxLength = 500;
    note.dir = 'auto';
    note.value = info.deadEndNote ?? '';
    const error = el('p', undefined, undefined, 'dead-end-error');
    error.hidden = true;
    error.setAttribute('role', 'alert');
    const action = el('button', rejected ? 'map.edit.fixResubmit' : here.deadEnd ? 'map.deadEnd.remove' : 'map.deadEnd.mark');
    action.type = 'button';
    action.dataset.primary = '';
    action.disabled = (!here.deadEnd && here.connected) || waiting;
    const cancel = el('button', 'common.cancel');
    cancel.type = 'button';
    cancel.onclick = closeMenu;
    const buttons = el('div', undefined, undefined, 'dead-end-actions');
    buttons.append(cancel, action);
    menu.replaceChildren(heading, status);
    // Saving the dead end again (or removing it) clears the flag a line change left.
    if (here.deadEnd && info.deadEndReview) menu.append(el('em', 'map.deadEnd.needsReview', undefined, 'closure-overdue closure-review'));
    if (waiting) menu.append(el('p', 'map.edit.waiting', undefined, 'dead-end-status'));
    if (rejected) menu.append(...rejectedNotice(open.reason));
    if (!here.deadEnd) menu.append(noteLabel, note);
    menu.append(error, buttons);
    if (canPropose && !canSave) menu.append(el('small', 'map.deadEnd.reviewNote'));
    // Placed again now its content is in: above the handle when below it would run under the legend or off the map.
    placeMenu(menu, at, 16);
    action.onclick = async () => {
      const marked = new Set(endsOfValue(info.deadEnd));
      if (here.deadEnd) marked.delete(end);
      else marked.add(end);
      const deadEnd = valueOfEnds([...marked]);
      const deadEndNote = deadEnd === 'NONE' ? null : note.value.trim() || info.deadEndNote || null;
      action.disabled = true;
      error.hidden = true;
      try {
        if (canSave) {
          // Administrators: saved at once (and logged).
          await json(
            await session.fetch(`/assets/roads/${encodeURIComponent(id)}`, undefined, { method: 'PATCH', body: { deadEnd, deadEndNote: deadEndNote ?? '' } }),
          );
          // The selected feature and the drawn road (they can be two objects for the same road).
          const ids = new Set([...keyOf(target.feature), target.externalId, id]);
          for (const feature of [target.feature, ...options.roads().filter((road) => keyOf(road).some((key) => ids.has(key)))])
            feature.properties = { ...feature.properties, assetId: id, deadEnd, deadEndNote, deadEndReview: null };
          notice('map.deadEnd.saved');
        } else {
          // Data editors: a change request; nothing changes until a reviewer approves it.
          await json(
            await session.fetch('/assessments', undefined, {
              method: 'POST',
              body: { kind: 'DATA_EDIT', entityType: 'road', entityId: id, changes: { deadEnd, ...(deadEndNote ? { deadEndNote } : {}) }, submit: true },
            }),
          );
          const sent: Pending = { deadEnd, note: deadEndNote ?? '', status: 'SUBMITTED', reason: null };
          pending.set(id, sent);
          for (const key of keyOf(target.feature)) pending.set(key, sent);
          notice('map.deadEnd.submitted');
        }
        closeMenu();
        update();
        options.requestDraw();
      } catch (reason) {
        error.textContent = messageOf(reason);
        error.hidden = false;
        action.disabled = false;
      }
    };
    (action.disabled ? cancel : action).focus();
  }

  const status = el('div', undefined, undefined, 'dead-end-notice');
  status.setAttribute('role', 'status');
  status.hidden = true;
  layer.append(status);
  let timer = 0;
  function notice(key: MessageKey) {
    text(status, key);
    status.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (status.hidden = true), 4000);
  }

  /** The editor's own dead-end proposals not applied yet (drawn dashed). */
  async function loadPending() {
    if (!canPropose) return;
    try {
      const result = await json<{
        data: {
          status: string;
          entityType: string;
          entityId: string;
          changes: Record<string, unknown>;
          rejectionReason?: string | null;
          road?: { externalId?: string | null } | null;
        }[];
      }>(await session.fetch('/assessments?mine=true&kind=DATA_EDIT&entityType=road&limit=100'));
      pending = new Map();
      for (const row of result.data)
        if (['DRAFT', 'SUBMITTED', 'REJECTED'].includes(row.status) && 'deadEnd' in row.changes) {
          const value: Pending = {
            deadEnd: row.changes.deadEnd as DeadEndValue,
            note: String(row.changes.deadEndNote ?? ''),
            status: row.status,
            reason: row.rejectionReason ?? null,
          };
          pending.set(row.entityId, value);
          if (row.road?.externalId) pending.set(row.road.externalId, value);
        }
    } catch {
      pending = new Map();
    }
    update();
    options.requestDraw();
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.stopPropagation();
      closeMenu();
    }
  };
  document.addEventListener('keydown', onKey, true);

  return {
    update,
    loadPending,
    /** A road was selected on the map (or none): its end handles show for people who may change dead ends. */
    select(road: { feature: Feature; externalId: string; assetId: string | null } | null) {
      selected = road;
      closeMenu();
      update();
    },
    setVisible(value: boolean) {
      visible = value;
      try {
        localStorage.setItem(STORAGE, value ? 'on' : 'off');
      } catch {
        /* the choice is not kept */
      }
      update();
      options.requestDraw();
    },
    get visible() {
      return visible;
    },
    dispose() {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      layer.remove();
    },
  };
}
export type DeadEnds = ReturnType<typeof mountDeadEnds>;
