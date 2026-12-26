/**
 * Road closures on the 3D map (a whole road or a part: rubble, barrier, maintenance, building collapse). Drawn as a
 * DOM/SVG layer over the canvas, slightly above the ground, so buildings never hide it, in the same way as the dead
 * ends (dead-ends.ts):
 *  - active closures: the closed part with gray diagonal hatching and a barrier icon at each end of it, in neutral
 *    --closure tokens (never red: damage; never violet: no service); the tooltip gives "Closed: <reason>", the dates,
 *    the note and, for editors and reviewers, "Overdue" once the expected reopening has passed (nothing reopens by
 *    itself);
 *  - the data editor's own proposals not applied yet: the closed part dashed (nobody else sees them);
 *  - on a selected road, for data editors and administrators: the closures panel, docked where the road card sits.
 *    Close the whole road or a part of it (A and B placed on the stretch in view, then dragged along the road, moved by
 *    a click on the road or by the arrow keys, with the live length), with a reason, a note, the date it closed and the
 *    expected reopening; change or reopen an active closure. A data editor's is a change request (nothing changes
 *    until a reviewer approves it); an administrator's is saved at once.
 */
import { el, label, text } from '@/i18n/dom';
import { dataLabel, t, type MessageKey } from '@/i18n/translate';
import { formatDate, formatNumber, isolate, toLatinDigits, todayIsoDay } from '@/i18n/format';
import { getTags, type Feature } from './types';
import type { mapSession } from './map-session';
import { cutLines, lengthOf, pointAt, snapToLine, type LonLat } from './closure-geometry';
import { inView } from './dead-ends';
import { placeTip } from './map-tip';
import { rejectedNotice } from './dead-ends';
import { mountDatePicker, mountSelect, type MountedField } from './react-fields';

type Session = ReturnType<typeof mapSession>;
type Point = { x: number; y: number };
type Reason = 'RUBBLE' | 'BARRIER' | 'MAINTENANCE' | 'BUILDING_COLLAPSE' | 'OTHER';
export type MapClosure = {
  id: string;
  whole: boolean;
  fromMeters: number;
  toMeters: number;
  geometry: { type: string; coordinates: unknown };
  reason: Reason;
  note: string | null;
  closedSince: string;
  reopenExpected: string | null;
  /** Set when a change to the road's line left this closure without a good fit (it needs checking). */
  needsReview?: string | null;
  /** For the editor's own proposal: its review status (DRAFT, SUBMITTED, REJECTED). */
  editStatus?: string;
};
type Drawn = { closure: MapClosure; lines: LonLat[][]; pending: 'close' | 'reopen' | null; feature: Feature };
type Selected = { feature: Feature; externalId: string; assetId: string | null };

const SVG = 'http://www.w3.org/2000/svg';
const STORAGE = 'aleppo.map.closures';
export const CLOSURE_REASONS: Reason[] = ['RUBBLE', 'BARRIER', 'MAINTENANCE', 'BUILDING_COLLAPSE', 'OTHER'];
/** A barrier: two posts and a striped board (neutral tokens, see VoxelCity.module.css). */
const BARRIER =
  '<svg viewBox="0 0 24 20" aria-hidden="true"><rect class="barrier-post" x="4" y="9" width="2.5" height="10" rx="1"/><rect class="barrier-post" x="17.5" y="9" width="2.5" height="10" rx="1"/><rect class="barrier-board" x="1" y="3" width="22" height="7" rx="1.5"/><path class="barrier-stripe" d="M4 3l-3 4.5M9.5 3L5 10M15 3l-4.5 7M20.5 3L16 10M23 6.5L20.5 10"/></svg>';

/** Today in Aleppo (the default "closed since" and the overdue check). */
const today = () => todayIsoDay();
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const metres = (value: number) => isolate(t('common.unit.metres', { value: formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 }) }));
const readVisible = () => {
  try {
    return localStorage.getItem(STORAGE) !== 'off';
  } catch {
    return true;
  }
};

export function mountClosures(options: {
  root: HTMLElement;
  toScreen: (point: LonLat) => Point | null;
  /** The ground point (longitude, latitude) under a screen position, or null. */
  ground: (clientX: number, clientY: number) => LonLat | null;
  roads: () => Feature[];
  shown?: () => boolean;
  session: Session;
  requestDraw: () => void;
}) {
  const { session } = options;
  const canPropose = session.can('edits.submit');
  // Administrators save closures at once (a road edit, in the change log), like their dead ends; data editors propose.
  const canSave = session.can('roads.edit');
  // Who may change or reopen a closure (a data editor proposes, an administrator saves).
  const canEdit = canPropose || canSave;
  // Overdue closures, and closures a line change left without a good fit, are flagged to the people who keep them up to date.
  const seesOverdue = canPropose || canSave || session.can('assessments.approve');
  const flags = (closure: MapClosure, overdue: boolean) => [
    ...(overdue ? [el('em', 'map.closure.overdue', undefined, 'closure-overdue')] : []),
    ...(closure.needsReview ? [el('em', 'map.closure.needsReview', undefined, 'closure-overdue closure-review')] : []),
  ];
  const layer = el('div', undefined, undefined, 'closures');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<defs><pattern id="closure-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="closure-hatch-bg" width="7" height="7"/><line class="closure-hatch-line" x1="0" y1="0" x2="0" y2="7"/></pattern></defs>';
  const lines = document.createElementNS(SVG, 'g');
  svg.append(lines);
  const icons = el('div', undefined, undefined, 'closure-icons');
  const handles = el('div', undefined, undefined, 'closure-handles');
  const tooltip = el('div', undefined, undefined, 'closure-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  const panel = el('div', undefined, undefined, 'closure-panel');
  panel.setAttribute('role', 'dialog');
  panel.hidden = true;
  const notice = el('div', undefined, undefined, 'closure-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  layer.append(svg, icons, handles, tooltip, panel, notice);
  layer.classList.toggle('closures-editable', canEdit);
  options.root.append(layer);

  let visible = readVisible();
  /** The editor's proposals: closures to add or change (by road), and closures to reopen (by id). */
  let proposals = new Map<string, MapClosure[]>();
  let reopening = new Set<string>();
  /**
   * The editor's open closure edit of each road (by id and external id): SUBMITTED waits for review; a REJECTED one,
   * with the reviewer's reason, is fixed and sent again (the API merges the new change into it).
   */
  let roadEdits = new Map<string, { status: string; reason: string | null }>();
  const editOf = (keys: (string | null | undefined)[]) =>
    keys
      .filter(Boolean)
      .map((key) => roadEdits.get(key!))
      .find(Boolean);
  const submitLabel = (edit: { status: string } | undefined, fallback: MessageKey): MessageKey =>
    edit?.status === 'REJECTED' ? 'map.edit.fixResubmit' : fallback;
  let selected: Selected | null = null;
  /** The closure being drawn in the panel (part of the road). */
  let draft: { roadId: string; geometry: Feature['geometry']; whole: boolean; from: number | null; to: number | null } | null = null;

  const keysOf = (feature: Feature) => [String(feature.id || ''), String(feature.properties?.assetId || '')].filter(Boolean);
  const isOverdue = (closure: MapClosure) => Boolean(closure.reopenExpected && closure.reopenExpected < today());

  function drawn(): Drawn[] {
    const list: Drawn[] = [];
    for (const feature of options.roads()) {
      for (const closure of (feature.properties?.closures as MapClosure[] | undefined) ?? [])
        list.push({ closure, lines: cutLines(closure.geometry as never, 0, Infinity), pending: reopening.has(closure.id) ? 'reopen' : null, feature });
      for (const key of keysOf(feature))
        for (const closure of proposals.get(key) ?? [])
          list.push({ closure, lines: cutLines(feature.geometry as never, closure.fromMeters, closure.toMeters), pending: 'close', feature });
    }
    return list;
  }

  function showTooltip(item: Drawn, at: Point) {
    const { closure } = item;
    tooltip.replaceChildren(el('strong', 'map.closure.closedBecause', { reason: dataLabel('roads.closure.reason', closure.reason) }));
    if (item.pending === 'close') tooltip.append(closure.editStatus === 'REJECTED' ? el('span', 'map.closure.rejected') : el('span', 'map.closure.pending'));
    if (item.pending === 'reopen') tooltip.append(el('span', 'map.closure.reopenPending'));
    tooltip.append(el('span', 'map.closure.since', { date: formatDate(closure.closedSince) }));
    if (closure.reopenExpected) tooltip.append(el('span', 'map.closure.expected', { date: formatDate(closure.reopenExpected) }));
    if (closure.note) {
      const note = el('span');
      note.dir = 'auto';
      note.textContent = toLatinDigits(closure.note);
      tooltip.append(note);
    }
    if (seesOverdue && item.pending !== 'close') tooltip.append(...flags(closure, isOverdue(closure)));
    placeTip(tooltip, at, 16);
  }
  const hideTooltip = () => (tooltip.hidden = true);

  /**
   * The barrier icons, kept across redraws (only moved and relabelled) so a focused or hovered barrier keeps its focus
   * and its tooltip while the map moves; those in use are always the first ones.
   */
  const pool: HTMLElement[] = [];
  const iconData = new WeakMap<HTMLElement, { item: Drawn; at: Point }>();
  let tipOwner: HTMLElement | null = null;
  function iconAt(index: number) {
    if (pool[index]) return pool[index];
    const icon = el('span', undefined, undefined, 'closure-barrier');
    icon.innerHTML = BARRIER;
    icon.tabIndex = 0;
    icon.setAttribute('role', 'img');
    const show = () => {
      const data = iconData.get(icon);
      if (!data) return;
      tipOwner = icon;
      showTooltip(data.item, data.at);
    };
    const hide = () => {
      if (tipOwner === icon) tipOwner = null;
      hideTooltip();
    };
    icon.addEventListener('pointerenter', show);
    icon.addEventListener('focus', show);
    icon.addEventListener('pointerleave', hide);
    icon.addEventListener('blur', hide);
    // People who keep closures up to date open the road's closures (change, reopen) from a barrier.
    if (canEdit) {
      icon.setAttribute('role', 'button');
      const open = () => {
        const data = iconData.get(icon);
        if (data) openFor(data.item);
      };
      icon.addEventListener('click', open);
      icon.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      });
    }
    return (pool[index] = icon);
  }

  function update() {
    lines.replaceChildren();
    let used = 0;
    const on = visible && (options.shown?.() ?? true);
    layer.classList.toggle('closures-off', !on);
    if (on)
      for (const item of drawn())
        for (const line of item.lines) {
          const points = line.map(options.toScreen);
          if (points.some((p) => !p)) continue;
          const path = points.map((p) => `${p!.x.toFixed(1)},${p!.y.toFixed(1)}`).join(' ');
          const classes = item.pending === 'close' ? ['closure-pending'] : ['closure-edge', 'closure-band'];
          for (const className of classes) {
            const polyline = document.createElementNS(SVG, 'polyline');
            polyline.setAttribute('points', path);
            polyline.setAttribute('class', className + (item.pending === 'reopen' ? ' closure-reopening' : ''));
            if (className !== 'closure-edge') {
              polyline.addEventListener('pointerenter', (event) =>
                showTooltip(item, { x: (event as PointerEvent).clientX, y: (event as PointerEvent).clientY }),
              );
              polyline.addEventListener('pointerleave', hideTooltip);
              if (canEdit) polyline.addEventListener('click', () => openFor(item));
            }
            lines.append(polyline);
          }
          // A barrier at each end of the closed part (focusable, with the same tooltip).
          if (item.pending !== 'close')
            for (const p of [points[0]!, points[points.length - 1]!]) {
              // Only barriers in view take keyboard focus (as the dead-end markers).
              if (!inView(p)) continue;
              const icon = iconAt(used++);
              label(icon, 'map.closure.closedBecause', { reason: dataLabel('roads.closure.reason', item.closure.reason) });
              icon.style.left = `${p.x}px`;
              icon.style.top = `${p.y}px`;
              iconData.set(icon, { item, at: p });
              if (!icon.isConnected) icons.append(icon);
            }
        }
    for (const icon of pool.slice(used)) {
      if (tipOwner === icon) {
        tipOwner = null;
        hideTooltip();
      }
      icon.remove();
    }
    // A tooltip opened from a barrier follows it.
    const owner = tipOwner && iconData.get(tipOwner);
    if (owner) showTooltip(owner.item, owner.at);
    placeHandles();
  }

  /*
   * The part being closed. Choosing "Part of the road" places A and B on the stretch in view at once; then:
   *  - drag A or B along the road (it follows the nearest point of the road, however far the pointer strays);
   *  - click the road to move the nearer point there (a click that misses the road says so);
   *  - or focus a point and use the arrow keys (Shift: ten times the step), Home and End.
   * The whole road is drawn as a faint track with the closed part strong on it. While the form is open a click on the
   * map never selects anything else (that would close the form); dragging the camera still works.
   */
  const round = (value: number) => Math.round(value * 100) / 100;
  /** How far (px) from the drawn road a click may land and still move a point. */
  const PICK_PX = 28;
  /** Screen runs of a line: a vertex the camera cannot project splits the line instead of hiding all of it. */
  const runs = (line: LonLat[]) => {
    const out: Point[][] = [];
    let run: Point[] = [];
    for (const coordinate of line) {
      const p = options.toScreen(coordinate);
      if (p) run.push(p);
      else {
        if (run.length > 1) out.push(run);
        run = [];
      }
    }
    if (run.length > 1) out.push(run);
    return out;
  };
  const polylineOf = (points: Point[], className: string) => {
    const polyline = document.createElementNS(SVG, 'polyline');
    polyline.setAttribute('points', points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    polyline.setAttribute('class', className);
    return polyline;
  };
  // The two handles are made once and only moved, so a drag keeps its pointer and a focused handle keeps its focus.
  let dragging: 0 | 1 | null = null;
  const handleEls = ([0, 1] as const).map((index) => {
    const handle = el('button', undefined, undefined, 'closure-handle');
    handle.type = 'button';
    handle.textContent = index === 0 ? 'A' : 'B';
    handle.setAttribute('role', 'slider');
    handle.setAttribute('aria-valuemin', '0');
    label(handle, index === 0 ? 'map.closure.pointA' : 'map.closure.pointB');
    handle.hidden = true;
    handle.addEventListener('pointerdown', (event) => drag(event, handle, index));
    handle.addEventListener('keydown', (event) => nudge(event, index));
    handles.append(handle);
    return handle;
  });

  function placeHandles() {
    // The road card gives way to the docked panel; the dead-end handles hide while A and B are on the road.
    options.root.classList.toggle('closure-editing', !panel.hidden);
    const part = Boolean(draft && !draft.whole);
    options.root.classList.toggle('closure-part-editing', part);
    if (!draft || draft.whole) {
      for (const handle of handleEls) handle.hidden = true;
      return;
    }
    for (const line of cutLines(draft.geometry as never, 0, Infinity)) for (const run of runs(line)) lines.append(polylineOf(run, 'closure-track'));
    if (draft.from != null && draft.to != null)
      for (const line of cutLines(draft.geometry as never, Math.min(draft.from, draft.to), Math.max(draft.from, draft.to)))
        for (const run of runs(line)) lines.append(polylineOf(run, 'closure-drawing'));
    const total = Math.round(lengthOf(draft.geometry as never));
    [draft.from, draft.to].forEach((along, index) => {
      const handle = handleEls[index];
      const at = along == null ? null : pointAt(draft!.geometry as never, along);
      const p = at && options.toScreen(at);
      // A handle being dragged stays shown (hiding it would drop the drag).
      handle.hidden = !p || (dragging !== index && !inView(p));
      if (!p || along == null) return;
      handle.style.left = `${p.x}px`;
      handle.style.top = `${p.y}px`;
      handle.setAttribute('aria-valuemax', String(total));
      handle.setAttribute('aria-valuenow', String(Math.round(along)));
      handle.setAttribute('aria-valuetext', metres(along));
    });
  }
  function setPoint(index: 0 | 1, along: number) {
    if (!draft) return;
    if (index === 0) draft.from = along;
    else draft.to = along;
    refreshLength();
    update();
    options.requestDraw();
  }
  /** A and B on the stretch of the road in view (a quarter and three quarters along it), or on the whole road. */
  function initialPoints() {
    if (!draft) return;
    const total = lengthOf(draft.geometry as never);
    let low = Infinity,
      high = -Infinity;
    // Not under the panel, nor above its top (the search bar and the top bar sit there).
    const box = panel.getBoundingClientRect();
    const covered = (p: Point) => p.y < box.top + 24 || (p.x > box.left - 24 && p.x < box.right + 24 && p.y < box.bottom + 24);
    for (let i = 0; i <= 48; i++) {
      const along = (total * i) / 48;
      const at = pointAt(draft.geometry as never, along);
      const p = at && options.toScreen(at);
      if (p && inView(p, -48) && !covered(p)) {
        low = Math.min(low, along);
        high = Math.max(high, along);
      }
    }
    if (!(high > low)) {
      low = 0;
      high = total;
    }
    draft.from = round(low + (high - low) * 0.25);
    draft.to = round(low + (high - low) * 0.75);
  }
  function drag(event: PointerEvent, handle: HTMLElement, index: 0 | 1) {
    if (event.button !== 0 || !draft) return;
    event.preventDefault();
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    handle.focus({ preventScroll: true });
    dragging = index;
    handle.dataset.active = '';
    const move = (next: PointerEvent) => {
      const along = nearest(next.clientX, next.clientY);
      if (along != null) setPoint(index, along);
    };
    const end = () => {
      dragging = null;
      delete handle.dataset.active;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      update();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
  function nudge(event: KeyboardEvent, index: 0 | 1) {
    if (!draft || draft.whole) return;
    const total = lengthOf(draft.geometry as never);
    const current = (index === 0 ? draft.from : draft.to) ?? 0;
    const step = Math.max(1, Math.round(total / 100)) * (event.shiftKey ? 10 : 1);
    const moves: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: step * 10, PageDown: -step * 10 };
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? total : event.key in moves ? current + moves[event.key] : null;
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    setPoint(index, round(Math.min(total, Math.max(0, next))));
  }
  /** Distance along the road of its point nearest the pointer (no limit: a drag never sticks), or null off the ground. */
  function nearest(clientX: number, clientY: number) {
    if (!draft) return null;
    const point = options.ground(clientX, clientY);
    return point ? round(snapToLine(draft.geometry as never, point).along) : null;
  }

  /**
   * A click on the map (not a camera drag) while the form is open, from the map's own click handler: true when it is
   * handled here, so the map selects nothing else (which would close the form). The pointer events themselves are left
   * alone, so the camera controls always see the button go up.
   */
  function click(clientX: number, clientY: number) {
    if (!draft) return false;
    if (draft.whole) return true;
    const along = nearest(clientX, clientY);
    const at = along == null ? null : pointAt(draft.geometry as never, along);
    const p = at && options.toScreen(at);
    if (along == null || !p || Math.hypot(p.x - clientX, p.y - clientY) > PICK_PX) {
      say('map.closure.offRoad');
      return true;
    }
    const index: 0 | 1 = draft.from == null ? 0 : draft.to == null ? 1 : Math.abs(along - draft.from) <= Math.abs(along - draft.to) ? 0 : 1;
    setPoint(index, along);
    handleEls[index].focus({ preventScroll: true });
    return true;
  }

  let lengthOut: HTMLElement | null = null,
    stepOut: HTMLElement | null = null,
    formError: HTMLElement | null = null;
  function refreshLength() {
    if (!draft || !lengthOut || !stepOut) return;
    // Whatever was wrong before the points or the scope changed is no longer the question.
    if (formError) formError.hidden = true;
    const total = lengthOf(draft.geometry as never);
    const length = draft.whole ? total : draft.from != null && draft.to != null ? Math.abs(draft.to - draft.from) : 0;
    lengthOut.textContent = t('map.closure.length', { length: metres(length), total: metres(total) });
    text(stepOut, draft.whole ? 'map.closure.stepWhole' : 'map.closure.stepAdjust');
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
  const CODES: Record<string, MessageKey> = {
    CLOSURE_OVERLAP: 'map.closure.error.overlap',
    CLOSURE_TOO_SHORT: 'map.closure.error.tooShort',
    CLOSURE_DATES: 'map.closure.error.dates',
    CLOSURE_REASON_REQUIRED: 'map.closure.error.reason',
    CLOSURE_NOT_ACTIVE: 'map.closure.error.notActive',
    EDIT_PENDING: 'map.edit.waiting',
  };
  const messageOf = (reason: unknown) => {
    const code = (reason as { code?: string }).code;
    if (code && CODES[code]) return t(CODES[code]);
    if (reason instanceof TypeError) return t('map.edit.network');
    return reason instanceof Error ? reason.message : String(reason);
  };
  let timer = 0;
  function say(key: MessageKey) {
    text(notice, key);
    notice.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (notice.hidden = true), 4000);
  }

  async function roadId(target: Selected) {
    if (target.assetId) return target.assetId;
    return (await json<{ id: string }>(await session.fetch(`/assets/roads/lookup?externalId=${encodeURIComponent(target.externalId)}`))).id;
  }
  /** Administrators: saved at once and drawn from the saved road. Data editors: a change request (shown dashed). */
  async function propose(id: string, closure: Record<string, unknown>, submit: boolean, target?: Selected) {
    if (canSave) {
      await json(await session.fetch(`/assets/roads/${encodeURIComponent(id)}`, undefined, { method: 'PATCH', body: { closure } }));
      await refreshRoad(id, target?.externalId);
      return;
    }
    await json(
      await session.fetch('/assessments', undefined, {
        method: 'POST',
        body: { kind: 'DATA_EDIT', entityType: 'road', entityId: id, changes: { closure }, submit },
      }),
    );
  }
  const savingNote = () => el('small', canSave ? 'map.closure.directNote' : 'map.closure.reviewNote');

  /** The React fields (dropdown, dates) of the panel's current form: unmounted whenever the panel is cleared. */
  let fields: MountedField[] = [];
  const clearFields = () => {
    for (const item of fields) item.unmount();
    fields = [];
  };
  function closePanel() {
    panel.hidden = true;
    clearFields();
    panel.replaceChildren();
    draft = null;
    lengthOut = stepOut = formError = null;
    update();
    options.requestDraw();
  }
  const button = (key: MessageKey, primary = false) => {
    const item = el('button', key);
    item.type = 'button';
    if (primary) item.dataset.primary = '';
    return item;
  };
  const field = (key: MessageKey, input: HTMLElement | MountedField, id: string) => {
    const wrap = el('div', undefined, undefined, 'closure-field');
    const caption = el('label', key);
    caption.htmlFor = id;
    if (input instanceof HTMLElement) input.id = id;
    wrap.append(caption, input instanceof HTMLElement ? input : input.host);
    return wrap;
  };

  /** The panel for the selected road: its active closures (change, reopen) and "Close road". */
  /** A click on a closed stretch or its barrier: that road's closures panel, with the clicked closure's "Reopen" focused. */
  function openFor(item: Drawn) {
    const properties = item.feature.properties ?? {};
    const tags = getTags(properties);
    const externalId = tags.osm_type && tags.osm_id ? `${tags.osm_type}/${tags.osm_id}` : String(item.feature.id || '');
    const target: Selected = { feature: item.feature, externalId, assetId: String(properties.assetId || properties.cityAssetId || '') || null };
    hideTooltip();
    selected = target;
    void openPanel(target, item.closure.id);
  }

  async function openPanel(target: Selected, focusClosure?: string) {
    panel.hidden = false;
    update();
    clearFields();
    panel.replaceChildren(el('p', 'map.closure.loading', undefined, 'closure-status'));
    let id: string, list: { data: (MapClosure & { status: string; overdue: boolean })[] };
    try {
      id = await roadId(target);
      list = await json(await session.fetch(`/assets/roads/${encodeURIComponent(id)}/closures`));
    } catch (reason) {
      panel.replaceChildren(
        el('p', (reason as { status?: number }).status === 404 ? 'map.edit.notRegistered' : 'map.closure.loadError', undefined, 'closure-error'),
      );
      const close = button('common.close');
      close.onclick = closePanel;
      panel.append(close);
      return;
    }
    const active = list.data.filter((closure) => closure.status === 'ACTIVE');
    panel.replaceChildren(el('strong', 'map.closure.title'));
    const edit = canSave ? undefined : editOf([id, target.externalId]);
    if (edit?.status === 'SUBMITTED') panel.append(el('p', 'map.edit.waiting', undefined, 'closure-status'));
    if (edit?.status === 'REJECTED') panel.append(...rejectedNotice(edit.reason));
    for (const closure of active) {
      const row = el('div', undefined, undefined, 'closure-row');
      const what = el('span');
      what.textContent = `${dataLabel('roads.closure.reason', closure.reason)} · ${closure.whole ? t('map.closure.whole') : t('map.closure.partRange', { from: metres(closure.fromMeters), to: metres(closure.toMeters) })}`;
      row.append(what);
      if (seesOverdue) row.append(...flags(closure, closure.overdue));
      const change = button('map.closure.change');
      change.onclick = () => form(target, id, closure);
      const reopen = button('map.closure.reopen');
      reopen.disabled = reopening.has(closure.id);
      reopen.onclick = () => reopenForm(id, closure);
      if (closure.id === focusClosure) reopen.dataset.focus = '';
      row.append(change, reopen);
      panel.append(row);
    }
    if (!active.length) panel.append(el('p', 'map.closure.none', undefined, 'closure-status'));
    const actions = el('div', undefined, undefined, 'closure-actions');
    const cancel = button('common.cancel');
    cancel.onclick = closePanel;
    const add = button('map.closure.close', true);
    add.onclick = () => form(target, id, null);
    actions.append(cancel, add);
    panel.append(actions);
    (panel.querySelector<HTMLButtonElement>('button[data-focus]:not(:disabled)') ?? add).focus();
  }

  /** Close the road (or change an active closure): whole or part, reason, note and dates. */
  function form(target: Selected, id: string, closure: MapClosure | null) {
    draft = {
      roadId: id,
      geometry: target.feature.geometry,
      whole: closure ? closure.whole : true,
      // A whole closure switched to a part gets A and B on the stretch in view (initialPoints), not its two ends.
      from: closure && !closure.whole ? closure.fromMeters : null,
      to: closure && !closure.whole ? closure.toMeters : null,
    };
    clearFields();
    panel.replaceChildren(el('strong', closure ? 'map.closure.changeTitle' : 'map.closure.closeTitle'));
    const scope = el('div', undefined, undefined, 'closure-scope');
    scope.setAttribute('role', 'radiogroup');
    const choices: [boolean, MessageKey][] = [
      [true, 'map.closure.whole'],
      [false, 'map.closure.part'],
    ];
    for (const [whole, key] of choices) {
      const option = button(key);
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(draft.whole === whole));
      option.onclick = () => {
        if (!draft) return;
        draft.whole = whole;
        if (!whole && (draft.from == null || draft.to == null)) initialPoints();
        for (const item of scope.querySelectorAll('button')) item.setAttribute('aria-checked', String(item === option));
        refreshLength();
        update();
        options.requestDraw();
      };
      scope.append(option);
    }
    stepOut = el('p', undefined, undefined, 'closure-status');
    stepOut.setAttribute('aria-live', 'polite');
    lengthOut = el('p', undefined, undefined, 'closure-length');
    const reason = mountSelect({
      id: 'closure-reason',
      value: closure?.reason ?? 'RUBBLE',
      options: CLOSURE_REASONS.map((value) => ({ value, label: dataLabel('roads.closure.reason', value) })),
    });
    const note = document.createElement('textarea');
    note.rows = 2;
    note.maxLength = 2000;
    note.dir = 'auto';
    note.value = closure?.note ?? '';
    const since = mountDatePicker({ id: 'closure-since', value: closure?.closedSince ?? today(), required: true });
    const expected = mountDatePicker({ id: 'closure-expected', value: closure?.reopenExpected ?? '' });
    fields.push(reason, since, expected);
    const error = el('p', undefined, undefined, 'closure-error');
    formError = error;
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const actions = el('div', undefined, undefined, 'closure-actions');
    const cancel = button('common.cancel');
    cancel.onclick = closePanel;
    const saveDraft = button('map.edit.saveDraft');
    saveDraft.hidden = canSave;
    const submit = button(canSave ? 'map.closure.save' : submitLabel(editOf([id, target.externalId]), 'map.edit.submit'), true);
    const send = async (asSubmit: boolean) => {
      if (!draft) return;
      error.hidden = true;
      const sinceValue = toLatinDigits(since.value).trim(),
        expectedValue = toLatinDigits(expected.value).trim();
      const problem: MessageKey | null =
        !draft.whole && (draft.from == null || draft.to == null)
          ? 'map.closure.error.points'
          : !isDay(sinceValue) || (expectedValue && !isDay(expectedValue))
            ? 'map.closure.error.dateFormat'
            : expectedValue && expectedValue < sinceValue
              ? 'map.closure.error.dates'
              : null;
      if (problem) {
        error.textContent = t(problem);
        error.hidden = false;
        return;
      }
      const body: Record<string, unknown> = {
        action: closure ? 'update' : 'close',
        ...(closure ? { closureId: closure.id } : {}),
        whole: draft.whole,
        ...(draft.whole ? {} : { fromMeters: Math.min(draft.from!, draft.to!), toMeters: Math.max(draft.from!, draft.to!) }),
        reason: reason.value,
        note: note.value.trim(),
        closedSince: sinceValue,
        ...(expectedValue ? { reopenExpected: expectedValue } : closure?.reopenExpected ? { reopenExpected: null } : {}),
      };
      saveDraft.disabled = submit.disabled = true;
      try {
        await propose(draft.roadId, body, asSubmit, target);
        if (canSave) {
          closePanel();
          say('map.closure.saved');
          return;
        }
        const roadKey = draft.roadId;
        const proposal: MapClosure = {
          id: closure?.id ?? `proposal:${roadKey}`,
          whole: draft.whole,
          fromMeters: draft.whole ? 0 : Math.min(draft.from!, draft.to!),
          toMeters: draft.whole ? lengthOf(draft.geometry as never) : Math.max(draft.from!, draft.to!),
          geometry: draft.geometry as MapClosure['geometry'],
          reason: reason.value as Reason,
          note: note.value.trim() || null,
          closedSince: sinceValue,
          reopenExpected: expectedValue || null,
        };
        proposal.editStatus = asSubmit ? 'SUBMITTED' : 'DRAFT';
        for (const key of [roadKey, ...keysOf(target.feature)]) {
          proposals.set(key, [proposal]);
          roadEdits.set(key, { status: proposal.editStatus, reason: null });
        }
        closePanel();
        say(asSubmit ? 'map.closure.submitted' : 'map.closure.savedDraft');
      } catch (reason_) {
        error.textContent = messageOf(reason_);
        error.hidden = false;
        saveDraft.disabled = submit.disabled = false;
      }
    };
    saveDraft.onclick = () => void send(false);
    submit.onclick = () => void send(true);
    actions.append(cancel, saveDraft, submit);
    panel.append(
      scope,
      stepOut,
      lengthOut,
      field('map.closure.reason', reason, 'closure-reason'),
      field('map.closure.note', note, 'closure-note'),
      field('map.closure.sinceLabel', since, 'closure-since'),
      field('map.closure.expectedLabel', expected, 'closure-expected'),
      error,
      actions,
      savingNote(),
    );
    refreshLength();
    update();
    options.requestDraw();
    scope.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }

  /** Reopen an active closure (a change request too), with an optional note. */
  function reopenForm(id: string, closure: MapClosure) {
    draft = null;
    clearFields();
    panel.replaceChildren(el('strong', 'map.closure.reopenTitle'));
    const what = el('p', undefined, undefined, 'closure-status');
    what.textContent = `${dataLabel('roads.closure.reason', closure.reason)} · ${t('map.closure.since', { date: formatDate(closure.closedSince) })}`;
    const note = document.createElement('textarea');
    note.rows = 2;
    note.maxLength = 2000;
    note.dir = 'auto';
    const error = el('p', undefined, undefined, 'closure-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const actions = el('div', undefined, undefined, 'closure-actions');
    const cancel = button('common.cancel');
    cancel.onclick = closePanel;
    const submit = button(canSave ? 'map.closure.reopenSave' : submitLabel(editOf([id]), 'map.closure.reopenSubmit'), true);
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await propose(id, { action: 'reopen', closureId: closure.id, ...(note.value.trim() ? { note: note.value.trim() } : {}) }, true, selected ?? undefined);
        closePanel();
        if (canSave) {
          say('map.closure.reopened');
          return;
        }
        reopening.add(closure.id);
        roadEdits.set(id, { status: 'SUBMITTED', reason: null });
        say('map.closure.submitted');
      } catch (reason) {
        error.textContent = messageOf(reason);
        error.hidden = false;
        submit.disabled = false;
      }
    };
    actions.append(cancel, submit);
    panel.append(what, field('map.closure.reopenNote', note, 'closure-reopen-note'), error, actions, savingNote());
    note.focus();
  }

  /** The editor's own closure proposals not applied yet. */
  async function loadPending() {
    if (!canPropose) return;
    try {
      const result = await json<{
        data: {
          status: string;
          entityId: string;
          changes: Record<string, unknown>;
          rejectionReason?: string | null;
          road?: { externalId?: string | null } | null;
        }[];
      }>(await session.fetch('/assessments?mine=true&kind=DATA_EDIT&entityType=road&limit=100'));
      proposals = new Map();
      reopening = new Set();
      roadEdits = new Map();
      for (const row of result.data) {
        const closure = row.changes.closure as (MapClosure & { action: string; closureId?: string }) | undefined;
        if (!closure || !['DRAFT', 'SUBMITTED', 'REJECTED'].includes(row.status)) continue;
        const keys = [row.entityId, row.road?.externalId].filter(Boolean) as string[];
        for (const key of keys) roadEdits.set(key, { status: row.status, reason: row.rejectionReason ?? null });
        if (closure.action === 'reopen') {
          // Shown as "reopening proposed" only while it waits for review.
          if (closure.closureId && row.status === 'SUBMITTED') reopening.add(closure.closureId);
          continue;
        }
        const value = { ...closure, id: closure.closureId ?? `proposal:${row.entityId}`, editStatus: row.status };
        for (const key of keys) proposals.set(key, [value]);
      }
    } catch {
      proposals = new Map();
    }
    update();
    options.requestDraw();
  }

  /** After an approval elsewhere: this road's active closures, fetched again. */
  async function refreshRoad(id: string, externalId?: string | null) {
    try {
      const list = await json<{ data: (MapClosure & { status: string })[] }>(await session.fetch(`/assets/roads/${encodeURIComponent(id)}/closures`));
      const active = list.data.filter((closure) => closure.status === 'ACTIVE');
      for (const feature of options.roads())
        if (keysOf(feature).some((key) => key === id || key === externalId)) feature.properties = { ...feature.properties, closures: active };
    } catch {
      /* keep what is drawn */
    }
    update();
    options.requestDraw();
    await loadPending();
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.stopPropagation();
      closePanel();
    }
  };
  document.addEventListener('keydown', onKey, true);

  return {
    update,
    click,
    loadPending,
    refreshRoad,
    /** A road was selected (or none): the closures panel closes. */
    select(road: Selected | null) {
      selected = road;
      if (!road) closePanel();
    },
    /** "Close road" for the selected road's card (data editors only); null for everyone else. */
    cardAction(road: Selected) {
      if (!canPropose && !canSave) return null;
      const action = el('button', undefined, undefined, 'building-edit-button');
      action.type = 'button';
      action.dataset.closures = '';
      action.innerHTML = BARRIER;
      action.append(el('span', 'map.closure.cardAction'));
      action.onclick = () => {
        selected = road;
        void openPanel(road);
      };
      return action;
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
    get selected() {
      return selected;
    },
    dispose() {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      clearFields();
      layer.remove();
    },
  };
}
export type Closures = ReturnType<typeof mountClosures>;
