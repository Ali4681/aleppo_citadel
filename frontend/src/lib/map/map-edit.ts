/**
 * Editing a building's footprint or a road's line on the 3D map (data editors, edits.submit). The shape is edited
 * with the line drawing layer (road-draw.ts) and saved as a data edit through the assessment workflow: nothing on the
 * record changes until a reviewer approves. Also draws the editor's own edits that are not applied yet as dashed
 * outlines (nobody else sees them), and re-voxelizes a building when an edit is approved (voxel-patch.ts).
 */
import * as THREE from 'three';
import { el } from '@/i18n/dom';
import type { Feature } from './types';
import type { LonLat, RoadDraw, Scene2 } from './road-draw';
import type { EditTarget, EditedBuilding } from './reference-tools';
import { createVoxelPatcher, voxelHeight, type ScenePolygon } from './voxel-patch';
import type { mapSession } from './map-session';

type Session = ReturnType<typeof mapSession>;
type Geometry = { type: string; coordinates: unknown } | null | undefined;
type Row = { id: string; status: string; entityType: string; entityId: string; changes: Record<string, unknown> };
type Tools = {
  editTarget: (entity: 'building' | 'road', ...ids: string[]) => EditTarget | null;
  closeInfo: () => void;
  editedBuildings: () => EditedBuilding[];
  applyApproved: (entityType: string, record: Record<string, unknown>) => { key: string; before: Feature['geometry'] } | null;
};
/** What the edit bar shows: the record being edited, and a message (saving, an error from the API). */
/** direct: an administrator's road line, saved at once (no draft, no review). */
export type EditSession = { entity: 'building' | 'road'; busy: boolean; error: string; blocked: boolean; direct: boolean };
export type EditNotice = 'map.edit.savedDraft' | 'map.edit.submitted' | 'map.edit.waiting' | 'map.edit.notRegistered' | 'map.edit.savedLine';

const SVG = 'http://www.w3.org/2000/svg';
export const MIN_FOOTPRINT_SQM = 4;

/** The outer ring of a footprint's first polygon, without the repeated first corner. */
function ringOf(shape: Geometry): LonLat[] {
  if (!shape) return [];
  const polygon =
    shape.type === 'Polygon' ? (shape.coordinates as number[][][]) : shape.type === 'MultiPolygon' ? (shape.coordinates as number[][][][])[0] : null;
  const ring = (polygon?.[0] ?? []).map((p) => [Number(p[0]), Number(p[1])] as LonLat);
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  return ring;
}
function lineOf(shape: Geometry): LonLat[] {
  if (!shape) return [];
  const line = shape.type === 'LineString' ? (shape.coordinates as number[][]) : shape.type === 'MultiLineString' ? (shape.coordinates as number[][][])[0] : [];
  return (line ?? []).map((p) => [Number(p[0]), Number(p[1])] as LonLat);
}
/** The edited ring or line put back into the record's geometry (other parts and courtyards are kept as they were). */
function rebuild(entity: 'building' | 'road', original: Geometry, points: LonLat[]) {
  if (entity === 'road') {
    if (original?.type === 'MultiLineString') return { type: 'MultiLineString', coordinates: [points, ...(original.coordinates as number[][][]).slice(1)] };
    return { type: 'LineString', coordinates: points };
  }
  const ring = [...points, points[0]];
  if (original?.type === 'MultiPolygon') {
    const [first, ...rest] = original.coordinates as number[][][][];
    return { type: 'MultiPolygon', coordinates: [[ring, ...(first ?? []).slice(1)], ...rest] };
  }
  const holes = original?.type === 'Polygon' ? (original.coordinates as number[][][]).slice(1) : [];
  return { type: 'Polygon', coordinates: [ring, ...holes] };
}
/** Every polygon of a footprint in scene metres (for voxels). */
function scenePolygons(shape: Geometry, toScene: (p: LonLat) => Scene2): ScenePolygon[] {
  if (!shape) return [];
  const polygons = shape.type === 'Polygon' ? [shape.coordinates as number[][][]] : shape.type === 'MultiPolygon' ? (shape.coordinates as number[][][][]) : [];
  return polygons.map((polygon) => polygon.map((ring) => ring.map((p) => toScene([Number(p[0]), Number(p[1])]))));
}
async function json<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { message?: unknown };
  if (!response.ok) throw new Error(Array.isArray(body.message) ? body.message.join(' ') : String(body.message ?? `HTTP ${response.status}`));
  return body;
}

export function mountMapEditor(options: {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  draw: RoadDraw;
  session: Session;
  tools: () => Tools | undefined;
  toScene: (p: LonLat) => Scene2;
  voxels: { meshes: () => THREE.Mesh[]; size: number };
  requestDraw: () => void;
  /** Moves the camera to a ground point (scene metres) from a distance. */
  fly: (point: Scene2, distance: number) => void;
  onSession: (session: EditSession | null) => void;
  onNotice: (notice: EditNotice) => void;
}) {
  const { draw, session } = options;
  // The number of re-voxelized buildings is on the map root (data-voxel-patches), for checks in the browser.
  const patcher = createVoxelPatcher({
    meshes: options.voxels.meshes,
    size: options.voxels.size,
    requestDraw: options.requestDraw,
    onCount: (count) => (options.root.dataset.voxelPatches = String(count)),
  });
  let current: { entity: 'building' | 'road'; id: string; geometry: Geometry } | null = null;
  let state: EditSession | null = null;
  const emit = (next: EditSession | null) => {
    state = next;
    options.onSession(next);
  };

  // The editor's edits not applied yet, as dashed outlines.
  const layer = el('div', undefined, undefined, 'pending-edits');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  layer.append(svg);
  options.root.append(layer);
  let pending: { entity: string; parts: Scene2[][] }[] = [];
  const vector = new THREE.Vector3();
  const screen = (p: Scene2) => {
    vector.set(p.x, 0, p.z).project(options.camera);
    if (vector.z > 1 || vector.z < -1) return null;
    return `${(((vector.x + 1) / 2) * options.canvas.clientWidth).toFixed(1)},${(((1 - vector.y) / 2) * options.canvas.clientHeight).toFixed(1)}`;
  };
  function update() {
    svg.replaceChildren();
    for (const shape of pending) {
      for (const part of shape.parts) {
        const projected = part.map(screen);
        if (projected.some((p) => !p)) continue;
        const item = document.createElementNS(SVG, shape.entity === 'road' ? 'polyline' : 'polygon');
        item.setAttribute('points', projected.join(' '));
        svg.append(item);
      }
    }
  }
  async function loadPending() {
    if (!session.access.proposesEdits) return;
    try {
      const result = await json<{ data: Row[] }>(await session.fetch('/assessments?mine=true&kind=DATA_EDIT&limit=100'));
      pending = result.data
        .filter((row) => ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(row.status) && row.changes.geometry && (!current || current.id !== row.entityId))
        .map((row) => {
          const shape = row.changes.geometry as Geometry;
          const parts = row.entityType === 'road' ? [lineOf(shape).map(options.toScene)] : scenePolygons(shape, options.toScene).map((polygon) => polygon[0]);
          return { entity: row.entityType, parts };
        });
    } catch {
      pending = [];
    }
    update();
    options.requestDraw();
  }

  /** Starts editing: the record's stored shape (or the editor's own draft of it) with draggable points. */
  async function start(target: { entity: 'building' | 'road'; assetId?: string | null; externalId?: string | null; geometry?: Geometry }) {
    // Administrators save a road's line at once (PATCH, in the change log); data editors propose it for review.
    const direct = target.entity === 'road' && session.access.savesRoadLines;
    if (!session.access.proposesEdits && !direct) return;
    cancel();
    emit({ entity: target.entity, busy: true, error: '', blocked: false, direct });
    const path = target.entity === 'building' ? 'buildings' : 'roads';
    let record: { id: string; geometry: Geometry } | null = null;
    try {
      record = await json(
        await session.fetch(
          target.assetId
            ? `/assets/${path}/${encodeURIComponent(target.assetId)}`
            : `/assets/${path}/lookup?externalId=${encodeURIComponent(target.externalId ?? '')}`,
        ),
      );
    } catch {
      emit(null);
      options.onNotice('map.edit.notRegistered');
      return;
    }
    let geometry: Geometry = record!.geometry ?? target.geometry;
    if (!direct)
      try {
        const mine = await json<{ data: Row[] }>(
          await session.fetch(`/assessments?mine=true&kind=DATA_EDIT&entityType=${target.entity}&entityId=${encodeURIComponent(record!.id)}&limit=10`),
        );
        const open = mine.data.find((row) => ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(row.status));
        if (open?.status === 'SUBMITTED') {
          emit(null);
          options.onNotice('map.edit.waiting');
          return;
        }
        if (open?.changes.geometry) geometry = open.changes.geometry as Geometry;
      } catch {
        /* start from the record */
      }
    const points = target.entity === 'building' ? ringOf(geometry) : lineOf(geometry);
    if (points.length < (target.entity === 'building' ? 3 : 2)) {
      emit(null);
      options.onNotice('map.edit.notRegistered');
      return;
    }
    current = { entity: target.entity, id: record!.id, geometry: record!.geometry ?? geometry };
    // Fly to the shape, with the map clear for editing (a record's card would cover the bar).
    options.tools()?.closeInfo();
    const scene = points.map(options.toScene);
    const xs = scene.map((p) => p.x),
      zs = scene.map((p) => p.z);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    options.fly({ x: (Math.max(...xs) + Math.min(...xs)) / 2, z: (Math.max(...zs) + Math.min(...zs)) / 2 }, Math.min(400, Math.max(70, span * 2.5)));
    draw.setWidth(0);
    draw.setActive(true, points, { closed: target.entity === 'building', edit: true });
    emit({ entity: target.entity, busy: false, error: '', blocked: false, direct });
    void loadPending();
  }

  function cancel() {
    if (draw.active) draw.setActive(false);
    current = null;
    if (state) emit(null);
    update();
  }

  /** Saves the shape as a draft, or submits it for review. The API checks the same rules again. */
  async function save(submit: boolean) {
    if (!current || !state) return;
    const points = draw.points();
    const shape = draw.state();
    if (current.entity === 'building' && (!shape.valid || shape.area < MIN_FOOTPRINT_SQM)) {
      emit({ ...state, error: shape.valid ? 'map.edit.tooSmall' : 'map.edit.crosses' });
      return;
    }
    emit({ ...state, busy: true, error: '' });
    if (state.direct) {
      try {
        const record = await json<Record<string, unknown>>(
          await session.fetch(`/assets/roads/${encodeURIComponent(current.id)}`, undefined, {
            method: 'PATCH',
            body: { geometry: rebuild(current.entity, current.geometry, points) },
          }),
        );
        // Drawn from the saved road at once (its closures and dead ends follow the new line).
        options.tools()?.applyApproved('road', record);
        cancel();
        options.onNotice('map.edit.savedLine');
      } catch (reason) {
        emit({ ...state!, busy: false, error: reason instanceof TypeError ? 'map.edit.network' : reason instanceof Error ? reason.message : String(reason) });
      }
      return;
    }
    const body = {
      kind: 'DATA_EDIT',
      entityType: current.entity,
      entityId: current.id,
      changes: { geometry: rebuild(current.entity, current.geometry, points) },
      submit,
    };
    const send = () => session.fetch('/assessments', undefined, { method: 'POST', body });
    try {
      let response: Response;
      try {
        response = await send();
      } catch {
        // A dropped connection (the browser does not resend a POST by itself): send it once more. If the first one did
        // arrive, the API answers that the edit is already waiting for review, which is what was asked for.
        response = await send();
        if (submit && response.status === 409) {
          const answer = (await response
            .clone()
            .json()
            .catch(() => ({}))) as { code?: string };
          if (answer.code === 'EDIT_PENDING') response = new Response('{}', { status: 200 });
        }
      }
      await json(response);
      cancel();
      options.onNotice(submit ? 'map.edit.submitted' : 'map.edit.savedDraft');
      void loadPending();
    } catch (reason) {
      // No answer at all: a network problem, in the person's language; otherwise the API's own message.
      emit({ ...state!, busy: false, error: reason instanceof TypeError ? 'map.edit.network' : reason instanceof Error ? reason.message : String(reason) });
    }
  }

  /** Buildings changed by approved edits since the model was built: their voxels are redrawn from the record. */
  function patchEdited() {
    for (const item of options.tools()?.editedBuildings() ?? [])
      patcher.patch(
        item.key,
        scenePolygons(item.before as Geometry, options.toScene),
        scenePolygons(item.after as Geometry, options.toScene),
        voxelHeight(options.voxels.size, item.heightMeters, item.levels),
      );
  }

  /** An approval announced by the review queue (another tab or window): the record is redrawn now. */
  function approved(entityType: string, record: Record<string, unknown>) {
    const result = options.tools()?.applyApproved(entityType, record);
    if (result && entityType === 'building')
      patcher.patch(
        result.key,
        scenePolygons(result.before as Geometry, options.toScene),
        scenePolygons(record.geometry as Geometry, options.toScene),
        voxelHeight(
          options.voxels.size,
          record.heightMeters == null ? null : Number(record.heightMeters),
          record.levels == null ? null : Number(record.levels),
        ),
      );
    void loadPending();
  }

  return {
    start,
    save,
    cancel,
    approved,
    patchEdited,
    loadPending,
    update,
    get active() {
      return Boolean(current);
    },
    undo: () => draw.undo(),
    dispose() {
      cancel();
      patcher.dispose();
      layer.remove();
    },
  };
}
export type MapEditor = ReturnType<typeof mountMapEditor>;
