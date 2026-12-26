/**
 * Drawing a line (a road or a network segment) on the 3D map for the console's create form, which frames this map.
 * Everything drawn here is a DOM/SVG layer over the canvas, projected each frame, so buildings never hide it and it
 * takes the console's tokens, language and theme: vertex markers (start, end, numbered bends), a dashed preview from
 * the last point to the cursor with its live length, the placed line (as wide as the planned road when the form has
 * a width), and a ring on the road end or intersection the cursor snaps to.
 * The form owns the coordinates: points placed, dragged or removed here go to it (onPoints), and typed coordinates
 * come back through setPoints without an echo.
 *
 * Edit mode (data editors, setActive(..., { closed })): an existing line or a building footprint (closed) is edited
 * in place. Its points are draggable, a click on an edge adds a corner or bend there, right-click or Delete removes
 * one, Undo steps back through every change, and a footprint snaps to the corners and edges of neighbouring
 * buildings and shows its live area (state.area, state.valid: no edge crosses another).
 *
 * Curves (lines only): Shift while dragging a bend, or Shift-click on the line to add one, makes that bend smooth
 * (the line passes through it in a curve); a drag without Shift makes it a sharp corner again; C toggles it from the
 * keyboard. The line the form and the save get is the curve itself, sampled every few metres.
 */
import * as THREE from 'three';
import { attr, el, label, localizeTree, text } from '@/i18n/dom';
import { formatNumber, isolate } from '@/i18n/format';
import { t } from '@/i18n/translate';
import { subscribeLanguage } from '@/i18n/state';
import type { Feature } from './types';
import { linesOf } from './types';

export type LonLat = [number, number];
export type DrawState = { active: boolean; count: number; finished: boolean; length: number; closed: boolean; area: number; valid: boolean; canUndo: boolean };
export type Scene2 = { x: number; z: number };
type Node = { lonLat: LonLat; x: number; z: number; junction: boolean };
type Options = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controls: { enabled: boolean };
  toScene: (point: LonLat) => Scene2;
  toLonLat: (point: Scene2) => LonLat;
  /** The ground point under a screen position, or null outside the model. */
  ground: (clientX: number, clientY: number) => Scene2 | null;
  /** Existing roads for snapping (read when drawing starts and when refreshSnap is called). */
  roads: () => Feature[];
  /** Building footprints, for snapping a footprint being edited to its neighbours' corners and edges. */
  buildings?: () => Feature[];
  onPoints: (points: LonLat[]) => void;
  onState: (state: DrawState) => void;
  requestDraw: () => void;
};

const SVG = 'http://www.w3.org/2000/svg',
  SNAP_PIXELS = 14,
  CELL = 25,
  NUDGE = 1;
/** Length of a drawn line in scene metres (the scene is UTM 37N metres, so this is the road length). */
export const lengthOf = (points: Scene2[]) => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z) : 0), 0);
/** Area of a closed ring in square metres (scene metres, shoelace). */
export const areaOf = (points: Scene2[]) => {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum / 2);
};
const cross = (o: Scene2, a: Scene2, b: Scene2) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
const crosses = (a: Scene2, b: Scene2, c: Scene2, d: Scene2) => {
  const d1 = cross(c, d, a),
    d2 = cross(c, d, b),
    d3 = cross(a, b, c),
    d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};
/** True when two edges of a closed ring that are not neighbours cross (the same rule as the API). */
export function ringCrossesItself(points: Scene2[]) {
  const n = points.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (crosses(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) return true;
    }
  return false;
}
/** The closest point to p on segment ab, and how far along it lies (0..1). */
function project(p: Scene2, a: Scene2, b: Scene2) {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    length = dx * dx + dz * dz;
  const f = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length)) : 0;
  return { point: { x: a.x + dx * f, z: a.z + dz * f }, f };
}
const metres = (value: number) => isolate(t('common.unit.metres', { value: formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 }) }));

export function mountRoadDraw(options: Options) {
  const { root, canvas, camera, controls } = options;
  const layer = el('div', undefined, undefined, 'road-draw');
  layer.hidden = true;
  root.append(layer);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'road-draw-lines');
  svg.setAttribute('aria-hidden', 'true');
  const ribbon = document.createElementNS(SVG, 'g');
  ribbon.setAttribute('class', 'road-draw-ribbon');
  const halo = document.createElementNS(SVG, 'polyline');
  halo.setAttribute('class', 'road-draw-halo');
  const placed = document.createElementNS(SVG, 'polyline');
  placed.setAttribute('class', 'road-draw-placed');
  const previewHalo = document.createElementNS(SVG, 'line');
  previewHalo.setAttribute('class', 'road-draw-halo');
  const preview = document.createElementNS(SVG, 'line');
  preview.setAttribute('class', 'road-draw-preview');
  svg.append(ribbon, halo, placed, previewHalo, preview);
  const lengthLabel = el('span', undefined, undefined, 'road-draw-length');
  lengthLabel.setAttribute('aria-hidden', 'true');
  const snapRing = el('span', undefined, undefined, 'road-draw-snap');
  const snapText = el('span');
  snapRing.append(snapText);
  const markers = el('div', undefined, undefined, 'road-draw-markers');
  layer.append(svg, snapRing, lengthLabel, markers);
  // The wheel over a marker still zooms the map.
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: event.clientX,
        clientY: event.clientY,
        screenX: event.screenX,
        screenY: event.screenY,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaZ: event.deltaZ,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      }),
    );
  };
  markers.addEventListener('wheel', wheel, { passive: false });

  let active = false,
    finished = false,
    closed = false,
    width = 0;
  /** Every earlier set of points (edit mode), for Undo. */
  let history: { points: LonLat[]; curved: boolean[] }[] = [];
  const remember = () => {
    history.push({ points: lonLats.map((p) => [...p] as LonLat), curved: [...curved] });
    if (history.length > 100) history.shift();
  };
  const minimum = () => (closed ? 3 : 2);
  // Neighbouring buildings' corners and edges (footprint editing).
  let corners = new Map<string, Node[]>(),
    edges = new Map<string, [Scene2, Scene2][]>(),
    buildingsBuilt = false;
  let points: Scene2[] = [],
    lonLats: LonLat[] = [],
    /** Per point: a smooth bend (the line curves through it) rather than a corner. Never the ends, never a footprint. */
    curved: boolean[] = [];
  const canCurve = (index: number) => !closed && index > 0 && index < points.length - 1;
  /**
   * The line as drawn and saved: straight between corners, a cubic Hermite curve (Catmull-Rom tangents) on each side
   * of a smooth bend, sampled every 3 m (6 to 24 samples a segment). The points themselves are kept exactly.
   */
  function shape(): { scene: Scene2[]; lonLat: LonLat[] } {
    if (closed || points.length < 3 || !curved.some((flag, index) => flag && canCurve(index))) return { scene: points, lonLat: lonLats };
    const scene: Scene2[] = [points[0]],
      lonLat: LonLat[] = [lonLats[0]];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i],
        b = points[i + 1];
      const smoothA = curved[i] && canCurve(i),
        smoothB = curved[i + 1] && canCurve(i + 1);
      if (!smoothA && !smoothB) {
        scene.push(b);
        lonLat.push(lonLats[i + 1]);
        continue;
      }
      const chord = { x: b.x - a.x, z: b.z - a.z };
      const ta = smoothA ? { x: (b.x - points[i - 1].x) / 2, z: (b.z - points[i - 1].z) / 2 } : chord,
        tb = smoothB ? { x: (points[i + 2].x - a.x) / 2, z: (points[i + 2].z - a.z) / 2 } : chord;
      const count = Math.min(24, Math.max(6, Math.ceil(Math.hypot(chord.x, chord.z) / 3)));
      for (let k = 1; k < count; k++) {
        const t = k / count,
          t2 = t * t,
          t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1,
          h10 = t3 - 2 * t2 + t,
          h01 = -2 * t3 + 3 * t2,
          h11 = t3 - t2;
        const sample = { x: h00 * a.x + h10 * ta.x + h01 * b.x + h11 * tb.x, z: h00 * a.z + h10 * ta.z + h01 * b.z + h11 * tb.z };
        scene.push(sample);
        lonLat.push(options.toLonLat(sample));
      }
      scene.push(b);
      lonLat.push(lonLats[i + 1]);
    }
    return { scene, lonLat };
  }
  const output = () => shape().lonLat.map((p) => [...p] as LonLat);
  let cursor: Scene2 | null = null,
    snap: Node | null = null,
    hoverSnap: Node | null = null;
  let nodes = new Map<string, Node[]>(),
    nodesBuilt = false;
  const markerElements: HTMLButtonElement[] = [];
  const state = (): DrawState => ({
    active,
    count: points.length,
    finished,
    length: lengthOf(closed && points.length > 2 ? [...points, points[0]] : shape().scene),
    closed,
    area: closed && points.length > 2 ? areaOf(points) : 0,
    valid: !closed || (points.length > 2 && !ringCrossesItself(points)),
    canUndo: history.length > 0,
  });
  const emitState = () => options.onState(state());
  let pending = 0;
  const emitPoints = (now = false) => {
    if (now) {
      cancelAnimationFrame(pending);
      pending = 0;
      options.onPoints(output());
      return;
    }
    if (!pending)
      pending = requestAnimationFrame(() => {
        pending = 0;
        options.onPoints(output());
      });
  };

  // Snap targets: way ends, and vertices two or more ways share (how the source marks intersections), in a metre grid.
  function buildNodes() {
    const seen = new Map<string, { lonLat: LonLat; ways: number; end: boolean }>();
    for (const feature of options.roads())
      for (const line of linesOf(feature.geometry)) {
        const keys = new Set<string>();
        line.forEach((position, index) => {
          const lonLat: LonLat = [Number(position[0]), Number(position[1])];
          if (!Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return;
          const key = lonLat[0].toFixed(7) + ',' + lonLat[1].toFixed(7);
          if (keys.has(key)) return;
          keys.add(key);
          const entry = seen.get(key) ?? { lonLat, ways: 0, end: false };
          entry.ways++;
          if (index === 0 || index === line.length - 1) entry.end = true;
          seen.set(key, entry);
        });
      }
    nodes = new Map();
    for (const entry of seen.values()) {
      if (!entry.end && entry.ways < 2) continue;
      const p = options.toScene(entry.lonLat),
        key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
      const list = nodes.get(key) ?? [];
      list.push({ lonLat: entry.lonLat, x: p.x, z: p.z, junction: entry.ways > 1 });
      nodes.set(key, list);
    }
    nodesBuilt = true;
  }
  function buildBuildings() {
    corners = new Map();
    edges = new Map();
    const cell = (p: Scene2) => `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
    for (const feature of options.buildings?.() ?? []) {
      const geometry = feature.geometry as { type?: string; coordinates?: unknown } | null;
      if (!geometry) continue;
      const polygons =
        geometry.type === 'Polygon' ? [geometry.coordinates as number[][][]] : geometry.type === 'MultiPolygon' ? (geometry.coordinates as number[][][][]) : [];
      for (const polygon of polygons)
        for (const ring of polygon) {
          const scene = ring.map((position) => ({ lonLat: [Number(position[0]), Number(position[1])] as LonLat }));
          for (let i = 0; i < scene.length; i++) {
            const p = options.toScene(scene[i].lonLat);
            if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
            const list = corners.get(cell(p)) ?? [];
            list.push({ lonLat: scene[i].lonLat, x: p.x, z: p.z, junction: true });
            corners.set(cell(p), list);
            if (i) {
              const a = options.toScene(scene[i - 1].lonLat);
              const keys = new Set([cell(a), cell(p), cell({ x: (a.x + p.x) / 2, z: (a.z + p.z) / 2 })]);
              for (const key of keys) {
                const bucket = edges.get(key) ?? [];
                bucket.push([a, p]);
                edges.set(key, bucket);
              }
            }
          }
        }
    }
    buildingsBuilt = true;
  }
  /** A footprint corner: onto a neighbour's corner, else onto the nearest neighbour's edge, within the snap radius. */
  function nearestBuilding(p: Scene2): Node | null {
    if (!buildingsBuilt) buildBuildings();
    const radius = SNAP_PIXELS * metresPerPixel(p),
      reach = Math.ceil(radius / CELL);
    const cx = Math.floor(p.x / CELL),
      cz = Math.floor(p.z / CELL);
    let best: Node | null = null,
      bestDistance = radius;
    for (let dx = -reach; dx <= reach; dx++)
      for (let dz = -reach; dz <= reach; dz++)
        for (const node of corners.get(`${cx + dx},${cz + dz}`) ?? []) {
          const d = Math.hypot(node.x - p.x, node.z - p.z);
          if (d < bestDistance) {
            best = node;
            bestDistance = d;
          }
        }
    if (best) return best;
    bestDistance = radius * 0.7;
    for (let dx = -reach; dx <= reach; dx++)
      for (let dz = -reach; dz <= reach; dz++)
        for (const [a, b] of edges.get(`${cx + dx},${cz + dz}`) ?? []) {
          const { point } = project(p, a, b);
          const d = Math.hypot(point.x - p.x, point.z - p.z);
          if (d < bestDistance) {
            best = { lonLat: options.toLonLat(point), x: point.x, z: point.z, junction: false };
            bestDistance = d;
          }
        }
    return best;
  }
  /** Metres one screen pixel covers at a ground point (perspective camera). */
  function metresPerPixel(p: Scene2) {
    const distance = camera.position.distanceTo(new THREE.Vector3(p.x, 0, p.z));
    return (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, canvas.clientHeight);
  }
  function nearest(p: Scene2): Node | null {
    if (!nodesBuilt) buildNodes();
    const radius = SNAP_PIXELS * metresPerPixel(p),
      reach = Math.ceil(radius / CELL);
    const cx = Math.floor(p.x / CELL),
      cz = Math.floor(p.z / CELL);
    let best: Node | null = null,
      bestDistance = radius;
    for (let dx = -reach; dx <= reach; dx++)
      for (let dz = -reach; dz <= reach; dz++)
        for (const node of nodes.get(`${cx + dx},${cz + dz}`) ?? []) {
          const d = Math.hypot(node.x - p.x, node.z - p.z);
          if (d < bestDistance) {
            best = node;
            bestDistance = d;
          }
        }
    return best;
  }
  /** The ground point under the pointer, moved onto a nearby road end or intersection. */
  function locate(clientX: number, clientY: number): { point: Scene2; lonLat: LonLat; node: Node | null } | null {
    const hit = options.ground(clientX, clientY);
    if (!hit) return null;
    const node = closed ? nearestBuilding(hit) : nearest(hit);
    return node ? { point: { x: node.x, z: node.z }, lonLat: node.lonLat, node } : { point: hit, lonLat: options.toLonLat(hit), node: null };
  }

  const vector = new THREE.Vector3();
  /** Screen position inside the map, or null behind the camera. */
  function screen(p: Scene2) {
    vector.set(p.x, 0, p.z).project(camera);
    if (vector.z > 1 || vector.z < -1) return null;
    return { x: ((vector.x + 1) / 2) * canvas.clientWidth, y: ((1 - vector.y) / 2) * canvas.clientHeight };
  }
  const place = (element: HTMLElement, p: { x: number; y: number } | null) => {
    element.hidden = !p;
    if (p) element.style.transform = `translate(${p.x}px,${p.y}px)`;
  };

  function syncMarkers() {
    while (markerElements.length > points.length) markerElements.pop()!.remove();
    while (markerElements.length < points.length) {
      const marker = el('button', undefined, undefined, 'road-draw-marker');
      marker.type = 'button';
      marker.addEventListener('pointerdown', (event) => startDrag(event, markerElements.indexOf(marker)));
      marker.addEventListener('keydown', (event) => keyMarker(event, markerElements.indexOf(marker)));
      marker.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        // Right-click removes a corner or bend while editing (a footprint keeps at least three, a line two).
        if (finished) removeAt(markerElements.indexOf(marker));
      });
      markers.append(marker);
      markerElements.push(marker);
    }
    markerElements.forEach((marker, index) => {
      if (curved[index] && canCurve(index)) marker.dataset.curved = '';
      else delete marker.dataset.curved;
      const role = closed ? 'vertex' : index === 0 ? 'start' : index === points.length - 1 && points.length > 1 ? 'end' : 'vertex';
      if (marker.dataset.role === role && marker.dataset.index === String(index)) return;
      marker.dataset.role = role;
      marker.dataset.index = String(index);
      marker.replaceChildren();
      if (role === 'start') {
        marker.append(el('span', 'map.draw.startShort'));
        label(marker, 'map.draw.startLabel');
      } else if (role === 'end') {
        marker.append(el('span', 'map.draw.endShort'));
        label(marker, 'map.draw.endLabel');
      } else {
        const number = el('span');
        number.textContent = formatNumber(index + 1);
        marker.append(number);
        label(marker, 'map.draw.vertexLabel', { number: index + 1 });
      }
    });
  }

  function update() {
    if (!active) {
      layer.hidden = true;
      return;
    }
    layer.hidden = false;
    const width_ = canvas.clientWidth,
      height = canvas.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${width_} ${height}`);
    const projected = points.map(screen);
    markerElements.forEach((marker, index) => place(marker, projected[index]));
    const drawn = shape().scene;
    const visible = (drawn === points ? projected : drawn.map(screen)).filter((p): p is { x: number; y: number } => Boolean(p));
    if (closed && visible.length > 2 && finished) visible.push(visible[0]);
    const line = visible.map((p) => `${p.x},${p.y}`).join(' ');
    if (closed) placed.dataset.closed = '';
    else delete placed.dataset.closed;
    const valid = state().valid;
    if (valid) delete placed.dataset.invalid;
    else placed.dataset.invalid = '';
    placed.setAttribute('points', line);
    halo.setAttribute('points', line);
    // The planned width: one quad per segment on the ground, projected.
    ribbon.replaceChildren();
    if (width > 0)
      for (let i = 1; i < drawn.length; i++) {
        const a = drawn[i - 1],
          b = drawn[i],
          length = Math.hypot(b.x - a.x, b.z - a.z);
        if (!length) continue;
        const nx = ((-(b.z - a.z) / length) * width) / 2,
          nz = (((b.x - a.x) / length) * width) / 2;
        const corners = [
          { x: a.x + nx, z: a.z + nz },
          { x: b.x + nx, z: b.z + nz },
          { x: b.x - nx, z: b.z - nz },
          { x: a.x - nx, z: a.z - nz },
        ].map(screen);
        if (corners.some((c) => !c)) continue;
        const polygon = document.createElementNS(SVG, 'polygon');
        polygon.setAttribute('points', corners.map((c) => `${c!.x},${c!.y}`).join(' '));
        ribbon.append(polygon);
      }
    if (width > 0) placed.dataset.wide = '';
    else delete placed.dataset.wide;
    // Preview from the last point to the cursor while points are still being added.
    const last = points[points.length - 1],
      showPreview = Boolean(last && cursor && !finished && !dragging);
    let labelAt: { x: number; y: number } | null = null,
      labelValue = 0;
    if (showPreview) {
      const a = screen(last),
        b = screen(cursor!);
      if (a && b) {
        for (const item of [preview, previewHalo]) {
          item.setAttribute('x1', String(a.x));
          item.setAttribute('y1', String(a.y));
          item.setAttribute('x2', String(b.x));
          item.setAttribute('y2', String(b.y));
        }
        labelAt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        labelValue = Math.hypot(cursor!.x - last.x, cursor!.z - last.z);
      }
    }
    preview.style.display = previewHalo.style.display = labelAt && showPreview ? '' : 'none';
    if (closed && points.length > 2) {
      // A footprint: its area at its centre.
      const centre = points.reduce((sum, p) => ({ x: sum.x + p.x / points.length, z: sum.z + p.z / points.length }), { x: 0, z: 0 });
      lengthLabel.textContent = isolate(t('map.edit.area', { value: formatNumber(areaOf(points), { maximumFractionDigits: areaOf(points) < 100 ? 1 : 0 }) }));
      place(lengthLabel, screen(centre));
      labelAt = null;
    } else if (!labelAt && points.length > 1) {
      // The whole line's length at its middle (by distance along it).
      const total = lengthOf(drawn);
      let walked = 0;
      for (let i = 1; i < drawn.length; i++) {
        const a = drawn[i - 1],
          b = drawn[i],
          step = Math.hypot(b.x - a.x, b.z - a.z);
        if (walked + step >= total / 2 && step) {
          const f = (total / 2 - walked) / step;
          labelAt = screen({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f });
          break;
        }
        walked += step;
      }
      labelValue = total;
    }
    if (!closed || points.length < 3) {
      lengthLabel.textContent = labelAt ? metres(labelValue) : '';
      place(lengthLabel, labelAt);
    }
    const ring = dragging ? snap : hoverSnap;
    place(snapRing, ring && (dragging || !finished) ? screen(ring) : null);
    if (ring) {
      text(snapText, ring.junction ? 'map.draw.snapJunction' : 'map.draw.snapEnd');
    }
  }

  // Placing, moving and removing points.
  function setLonLats(next: LonLat[], emit: boolean, nextCurved?: boolean[]) {
    if (emit) remember();
    curved = nextCurved ?? (next.length === lonLats.length ? curved : next.map(() => false));
    lonLats = next;
    points = next.map(options.toScene);
    syncMarkers();
    update();
    emitState();
    if (emit) emitPoints(true);
  }
  /** A click on an edge of the line or footprint: a new bend or corner there (edit mode). */
  function insertAt(clientX: number, clientY: number, smooth = false) {
    const hit = options.ground(clientX, clientY);
    if (!hit || points.length < 2) return false;
    const limit = 10 * metresPerPixel(hit);
    let best = -1,
      bestDistance = limit,
      at: Scene2 | null = null;
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
      const { point, f } = project(hit, points[i], points[(i + 1) % points.length]);
      const d = Math.hypot(point.x - hit.x, point.z - hit.z);
      if (d < bestDistance && f > 0.02 && f < 0.98) {
        best = i;
        bestDistance = d;
        at = point;
      }
    }
    if (best < 0 || !at) return false;
    const next = [...lonLats],
      flags = [...curved];
    next.splice(best + 1, 0, options.toLonLat(at));
    flags.splice(best + 1, 0, smooth && !closed);
    setLonLats(next, true, flags);
    markerElements[best + 1]?.focus({ preventScroll: true });
    return true;
  }
  function removeAt(index: number) {
    if (lonLats.length <= minimum()) return;
    setLonLats(
      lonLats.filter((_, i) => i !== index),
      true,
      curved.filter((_, i) => i !== index),
    );
    markerElements[Math.min(index, markerElements.length - 1)]?.focus();
  }
  /** shift: a new bend on the line is a smooth one. */
  function click(clientX: number, clientY: number, shift = false) {
    if (active && finished) {
      insertAt(clientX, clientY, shift);
      return;
    }
    if (!active || finished) return;
    const found = locate(clientX, clientY);
    if (!found) return;
    // The second click of a double-click lands on the point just placed: keep one.
    const last = points[points.length - 1];
    if (last && Math.hypot(found.point.x - last.x, found.point.z - last.z) < Math.max(0.3, 4 * metresPerPixel(last))) return;
    setLonLats([...lonLats, found.lonLat], true, [...curved, false]);
  }
  function undo() {
    if (!active) return;
    // Edit mode: step back through the changes; drawing a new line: take the last point back.
    if (finished && history.length) {
      const previous = history.pop()!;
      setLonLats(previous.points, false, previous.curved);
      emitPoints(true);
      return;
    }
    if (!points.length) return;
    finished = false;
    setLonLats(lonLats.slice(0, -1), true, curved.slice(0, -1));
  }
  function finish() {
    if (!active || points.length < 2) return;
    finished = true;
    cursor = null;
    hoverSnap = null;
    update();
    emitState();
  }
  function hover(clientX: number, clientY: number) {
    if (!active || dragging) return;
    const found = finished ? null : locate(clientX, clientY);
    cursor = found?.point ?? null;
    hoverSnap = found?.node ?? null;
    canvas.style.cursor = active && !finished ? 'crosshair' : '';
    update();
  }
  function leave() {
    cursor = null;
    hoverSnap = null;
    update();
  }

  let dragging = false,
    dragIndex = -1;
  function startDrag(event: PointerEvent, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const marker = markerElements[index];
    marker.focus({ preventScroll: true });
    marker.setPointerCapture(event.pointerId);
    dragging = true;
    dragIndex = index;
    remember();
    controls.enabled = false;
    marker.dataset.dragging = '';
    // Shift held while dragging: a smooth bend; without it, a corner (the ends are always corners).
    const smoothen = (shift: boolean) => {
      if (!canCurve(dragIndex) || curved[dragIndex] === shift) return;
      curved[dragIndex] = shift;
      syncMarkers();
    };
    smoothen(event.shiftKey);
    const move = (next: PointerEvent) => {
      smoothen(next.shiftKey);
      const found = locate(next.clientX, next.clientY);
      if (!found) return;
      snap = found.node;
      lonLats[dragIndex] = found.lonLat;
      points[dragIndex] = found.point;
      update();
      emitState();
      emitPoints();
    };
    const end = () => {
      marker.removeEventListener('pointermove', move);
      marker.removeEventListener('pointerup', end);
      marker.removeEventListener('pointercancel', end);
      dragging = false;
      snap = null;
      controls.enabled = true;
      delete marker.dataset.dragging;
      update();
      emitPoints(true);
    };
    marker.addEventListener('pointermove', move);
    marker.addEventListener('pointerup', end);
    marker.addEventListener('pointercancel', end);
  }
  // Keyboard: arrows move a point one metre (Shift: five, screen directions), Delete or Backspace removes it.
  function keyMarker(event: KeyboardEvent, index: number) {
    const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if ((event.key === 'Delete' || event.key === 'Backspace') && finished && history !== null && lonLats.length <= minimum()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      const next = lonLats.filter((_, i) => i !== index);
      if (next.length < 2) finished = false;
      setLonLats(
        next,
        true,
        curved.filter((_, i) => i !== index),
      );
      markerElements[Math.min(index, markerElements.length - 1)]?.focus();
      return;
    }
    // C: a smooth bend or a corner (lines, not the ends).
    if ((event.key === 'c' || event.key === 'C') && !event.ctrlKey && !event.metaKey && !event.altKey && canCurve(index)) {
      event.preventDefault();
      event.stopPropagation();
      const flags = [...curved];
      flags[index] = !flags[index];
      setLonLats([...lonLats], true, flags);
      markerElements[index]?.focus();
      return;
    }
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    remember();
    // Screen-relative: right and up follow the camera's heading on the ground.
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3(-forward.z, 0, forward.x),
      amount = NUDGE * (event.shiftKey ? 5 : 1);
    const p = points[index],
      next = { x: p.x + (right.x * step[0] - forward.x * step[1]) * amount, z: p.z + (right.z * step[0] - forward.z * step[1]) * amount };
    lonLats[index] = options.toLonLat(next);
    points[index] = next;
    update();
    emitState();
    emitPoints();
  }

  const stopTranslations = localizeTree(layer),
    stopLanguage = subscribeLanguage(update);
  attr(layer, 'aria-label', 'map.draw.layer');
  layer.setAttribute('role', 'group');

  return {
    update,
    click,
    hover,
    leave,
    undo,
    finish,
    get active() {
      return active;
    },
    get finished() {
      return finished;
    },
    get closed() {
      return closed;
    },
    /** The current points (longitude, latitude), for saving an edit. */
    points: output,
    state,
    get dragging() {
      return dragging;
    },
    /**
     * Start or stop drawing; the points the form already holds come along. { closed: true } edits a footprint (its
     * corners without the repeated first one); `edit` starts with a finished shape whose edges take new points.
     */
    setActive(enabled: boolean, next: LonLat[] = [], mode: { closed?: boolean; edit?: boolean } = {}) {
      active = enabled;
      closed = enabled && Boolean(mode.closed);
      history = [];
      buildingsBuilt = false;
      finished = enabled && next.length >= (closed ? 3 : 2);
      layer.dataset.mode = !enabled ? '' : closed ? 'footprint' : mode.edit ? 'line-edit' : 'line';
      cursor = null;
      hoverSnap = null;
      if (!enabled) {
        canvas.style.cursor = '';
        controls.enabled = true;
      }
      setLonLats(enabled ? next : [], false, enabled ? next.map(() => false) : []);
      options.requestDraw();
    },
    /** Coordinates typed in the form: move the markers, no echo. */
    setPoints(next: LonLat[]) {
      if (!active || dragging) return;
      if (next.length < 2) finished = false;
      else if (next.length > lonLats.length) finished = true;
      setLonLats(next, false);
    },
    setWidth(metres: number) {
      width = Number.isFinite(metres) && metres > 0 ? Math.min(metres, 80) : 0;
      update();
    },
    /** Roads changed (the overlays finished loading, or a road was saved): rebuild the snap targets. */
    refreshSnap() {
      nodesBuilt = false;
    },
    dispose() {
      cancelAnimationFrame(pending);
      stopLanguage();
      stopTranslations();
      layer.remove();
      canvas.style.cursor = '';
      controls.enabled = true;
    },
  };
}
export type RoadDraw = ReturnType<typeof mountRoadDraw>;
