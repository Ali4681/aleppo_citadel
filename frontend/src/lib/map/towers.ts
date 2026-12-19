/**
 * The 3D map's telecom layer, mounted only for people who may see towers (src/lib/access.ts canSeeTowers: telecom
 * company, directors, administrators), in the console and in the field app's embedded map. Operators are the managed
 * list (GET /telecom/operators): nothing here names one.
 *
 *  - towers as lattice masts with a top in the operator's colour (tokens --operator-*; never red, never violet), one
 *    antenna panel per sector; a selected tower shows its sector wedges on the ground; a tower that is down is all
 *    mast-gray, one in maintenance has a dashed mast, a planned one is faint;
 *  - labels: "Show tower labels" in the Layers panel (off by default, remembered in this browser) shows a chip over
 *    every tower (technologies, status); with labels off, hovering a tower shows a small tooltip (name, operator,
 *    technologies, status) and a click still opens its card;
 *  - the coverage ESTIMATE (GET /telecom/coverage, Int8 dBm rasters per operator id and technology) as one textured
 *    quad: each operator with coverage, or "Best of all" (the strongest operator per cell), and technology 2G–5G or
 *    best, levels from the thresholds the API sends; opacity slider and legend; the estimate disclaimer is always
 *    shown with it;
 *  - filters by operator (one chip per active operator, with counts, plus All), technology and status, applied to the
 *    models and the list; towers of an inactive operator stay visible under All, with a note;
 *  - what-if: pick towers to switch off (nothing is saved), Analyse → POST /telecom/coverage/what-if; the overlay shows
 *    the coverage left, the panel the buildings that drop a level, and the map outlines them; Reset restores;
 *  - editing (towers.edit): add (click on the map, then the form), move (drag the tower, click a new place, or type
 *    coordinates), edit, status, delete and restore (records.delete). Every change goes through the API change log
 *    and the coverage is recomputed there in the background; the overlay refreshes when the new result is ready.
 *
 * Nothing here runs per frame except placing the badges when the view changes; the overlay is one quad.
 */
import * as THREE from 'three';
import { attr, el, label } from '@/i18n/dom';
import { t, type MessageKey } from '@/i18n/translate';
import { formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';
import { getLanguage, subscribeLanguage } from '@/i18n/state';
import { onThemeChange } from './networks';
import { viewerIconMarkup } from './viewer-icons';
import type { mapSession } from './map-session';
import {
  ALL_OPERATORS,
  LEVEL_BY_VALUE,
  LEVELS,
  RADIO_DEFAULTS,
  SAMPLE_NOTE,
  STATUSES,
  TECHNOLOGIES,
  decodeCoverage,
  decodeRaster,
  levelAt,
  operatorColorToken,
  operatorName,
  pickable,
  technologyLabel,
  towerName,
  type CoverageResponse,
  type DecodedCoverage,
  type LevelName,
  type Operator,
  type OperatorChoice,
  type OperatorList,
  type Technology,
  type TechnologyChoice,
  type Tower,
  type TowerList,
  type TowerStatus,
  type WhatIfResponse,
} from '../telecom';

type Session = ReturnType<typeof mapSession>;
type Options = {
  ui: HTMLElement;
  group: THREE.Object3D;
  session: Session;
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  /** Longitude/latitude → map coordinates (x east, y north, metres) and back. */
  project: (longitude: number, latitude: number) => [number, number];
  unproject: (x: number, y: number) => [number, number];
  groundAt: (x: number, y: number) => number;
  requestDraw: () => void;
  focus: (x: number, height: number, y: number, distance: number) => void;
  footprints: (buildings: { id: string; externalId: string | null }[]) => { tint: THREE.BufferGeometry | null; rim: THREE.BufferGeometry | null };
  /** The Layers panel, where the "Show tower labels" switch goes. */
  layersPanel?: HTMLElement | null;
};
type Draft = {
  id: string | null;
  name: string;
  nameAr: string;
  operatorId: string;
  status: TowerStatus;
  height: string;
  ground: string;
  longitude: string;
  latitude: string;
  notes: string;
  technologies: Record<Technology, { on: boolean; eirp: string; band: string }>;
  sectors: { azimuth: string; beamwidth: string }[];
};

const LEVEL_LABEL: Record<LevelName, MessageKey> = {
  excellent: 'telecom.level.excellent',
  good: 'telecom.level.good',
  weak: 'telecom.level.weak',
  none: 'telecom.level.none',
};
const WEDGE_RADIUS = 320,
  OVERLAY_HEIGHT = 0.6,
  BADGE_RANGE = 4000;
/** "Show tower labels" is remembered in this browser (off by default). */
const LABELS_KEY = 'aleppo.map.towerLabels';
const readLabels = () => {
  try {
    return window.localStorage.getItem(LABELS_KEY) === '1';
  } catch {
    return false;
  }
};
const writeLabels = (on: boolean) => {
  try {
    window.localStorage.setItem(LABELS_KEY, on ? '1' : '0');
  } catch {
    /* storage blocked: the choice lasts this visit */
  }
};
const token = (name: string, fallback: string) =>
  (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || fallback;
/** An operator colour (a token name such as "blue") as a CSS colour. */
const operatorColor = (color: string) => token(operatorColorToken(color), '#5b6575');
const colors = () => ({
  mast: token('--telecom-mast', '#8a8f98'),
  drop: token('--coverage-drop', '#b45309'),
  excellent: token('--coverage-excellent', '#1f6f3d'),
  good: token('--coverage-good', '#6fbf5e'),
  weak: token('--coverage-weak', '#e0a526'),
  none: token('--coverage-none', '#8b9099'),
});
const n = (value: number, digits = 0) => formatNumber(value, { maximumFractionDigits: digits });
const number = (raw: string) => (raw.trim() === '' ? Number.NaN : parseLocalizedNumber(raw));

/** A four-legged lattice mast, 1 m high (scaled to the antenna height): legs, rings and X braces on every face. */
function latticeGeometry() {
  const points: number[] = [],
    levels = 8,
    base = 1.6,
    top = 0.45;
  const corner = (level: number, index: number) => {
    const f = level / levels,
      half = base + (top - base) * f,
      angle = Math.PI / 4 + (index * Math.PI) / 2;
    return [Math.cos(angle) * half * Math.SQRT2, f, Math.sin(angle) * half * Math.SQRT2];
  };
  for (let level = 0; level < levels; level += 1)
    for (let i = 0; i < 4; i += 1) {
      const a = corner(level, i),
        b = corner(level, (i + 1) % 4),
        c = corner(level + 1, i),
        d = corner(level + 1, (i + 1) % 4);
      points.push(...a, ...c, ...a, ...b, ...a, ...d, ...b, ...c);
    }
  for (let i = 0; i < 4; i += 1) points.push(...corner(levels, i), ...corner(levels, (i + 1) % 4));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return geometry;
}

export function mountTowers(options: Options) {
  const { ui, session, requestDraw } = options;
  const canEdit = session.can('towers.edit'),
    canDelete = canEdit && session.can('records.delete');
  let palette = colors();
  const root = new THREE.Group();
  root.name = 'telecom';
  options.group.add(root);
  const towerGroup = new THREE.Group();
  towerGroup.name = 'telecom-towers';
  root.add(towerGroup);
  const wedgeGroup = new THREE.Group();
  wedgeGroup.name = 'telecom-sectors';
  root.add(wedgeGroup);
  const dropGroup = new THREE.Group();
  dropGroup.name = 'telecom-drops';
  root.add(dropGroup);

  /* ---------- shared geometry and materials ---------- */
  const lattice = latticeGeometry(),
    latticeDashed = latticeGeometry();
  new THREE.LineSegments(latticeDashed).computeLineDistances();
  const bodyGeometry = new THREE.CylinderGeometry(0.45, 1.6, 1, 4, 1);
  bodyGeometry.translate(0, 0.5, 0);
  bodyGeometry.rotateY(Math.PI / 4);
  const cap = new THREE.CylinderGeometry(0.8, 0.8, 1.6, 12);
  const panelGeometry = new THREE.BoxGeometry(0.55, 2.4, 0.2);
  const omniGeometry = new THREE.CylinderGeometry(0.12, 0.12, 3.2, 8);
  const pickMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, opacity: 0 });
  const materials = new Map<string, THREE.Material>();
  const material = <T extends THREE.Material>(key: string, make: () => T) => {
    let value = materials.get(key) as T | undefined;
    if (!value) {
      value = make();
      materials.set(key, value);
    }
    return value;
  };
  const mastMaterial = (status: TowerStatus) =>
    status === 'MAINTENANCE'
      ? material('mast:dashed', () => new THREE.LineDashedMaterial({ color: palette.mast, dashSize: 0.04, gapSize: 0.035 }))
      : material(
          `mast:${status}`,
          () =>
            new THREE.LineBasicMaterial({
              color: palette.mast,
              transparent: status !== 'ACTIVE',
              opacity: status === 'PLANNED' ? 0.35 : status === 'DOWN' ? 0.6 : 1,
            }),
        );
  /** The top: the operator's colour while the tower can serve; mast-gray when it is down (never red). */
  const topMaterial = (tower: Tower) => {
    const gray = tower.status === 'DOWN',
      color = colorOf(tower);
    return material(
      `top:${gray ? 'mast' : color}:${tower.status === 'PLANNED' ? 'faint' : 'solid'}`,
      () =>
        new THREE.MeshStandardMaterial({
          color: gray ? palette.mast : operatorColor(color),
          roughness: 0.55,
          transparent: tower.status === 'PLANNED',
          opacity: tower.status === 'PLANNED' ? 0.4 : 1,
        }),
    );
  };
  const repaintMaterials = () => {
    for (const [key, value] of materials) {
      const [kind, which] = key.split(':');
      const color =
        kind === 'mast'
          ? palette.mast
          : kind === 'top'
            ? which === 'mast'
              ? palette.mast
              : operatorColor(which)
            : kind === 'wedge'
              ? operatorColor(which)
              : kind === 'drop'
                ? palette.drop
                : null;
      if (color) (value as THREE.MeshBasicMaterial).color.set(color);
    }
  };

  /* ---------- state ---------- */
  let towers: Tower[] = [],
    operators: Operator[] = [];
  const operatorOf = (id: string) => operators.find((operator) => operator.id === id) ?? null;
  /** A tower's colour name: its operator's, slate while the list loads or for an unknown operator. */
  const colorOf = (tower: Pick<Tower, 'operatorId'>) => operatorOf(tower.operatorId)?.color ?? 'slate';
  const inactiveOperator = (tower: Pick<Tower, 'operatorId'>) => {
    const operator = operatorOf(tower.operatorId);
    return Boolean(operator && (operator.status !== 'ACTIVE' || operator.deletedAt));
  };
  let operatorFilter: OperatorChoice = ALL_OPERATORS,
    showLabels = readLabels();
  const technologyFilter = new Set<Technology>(TECHNOLOGIES),
    statusFilter = new Set<TowerStatus>(STATUSES);
  let showDeleted = false,
    showTowers = true,
    showCoverage = false,
    opacity = 0.55;
  let view: { operator: OperatorChoice; technology: TechnologyChoice } = { operator: ALL_OPERATORS, technology: '4G' };
  let coverage: DecodedCoverage | null = null,
    coverageMeta: Pick<CoverageResponse, 'computing' | 'computedAt'> | null = null,
    coverageError = false;
  let whatIf = false,
    whatIfResult: WhatIfResponse | null = null,
    whatIfRasters: DecodedCoverage | null = null,
    whatIfBusy = false;
  const off = new Set<string>();
  let selectedId: string | null = null,
    draft: Draft | null = null,
    placing = false,
    moving = false,
    confirmDelete = false,
    message: { key: MessageKey; params?: Record<string, string | number>; error?: boolean } | null = null;
  const abort = new AbortController();
  const visible = (tower: Tower) =>
    (showDeleted || !tower.deletedAt) &&
    (operatorFilter === ALL_OPERATORS || tower.operatorId === operatorFilter) &&
    statusFilter.has(tower.status) &&
    tower.technologies.some((entry) => technologyFilter.has(entry.technology));
  const selected = () => towers.find((tower) => tower.id === selectedId) ?? null;

  /* ---------- API ---------- */
  const call = async <T>(path: string, init?: { method: string; body?: unknown }): Promise<T> => {
    const response = await session.fetch(path, abort.signal, init);
    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.json()) as { message?: string | string[] };
        detail = Array.isArray(body.message) ? body.message.join(' ') : (body.message ?? '');
      } catch {
        /* no body */
      }
      throw new Error(detail || `HTTP ${response.status}`);
    }
    return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  };
  const loadTowers = async () => {
    const [list, operatorList] = await Promise.all([
      call<TowerList>(`/telecom/towers${canDelete ? '?includeDeleted=true' : ''}`),
      call<OperatorList>('/telecom/operators'),
    ]);
    towers = list.data;
    operators = operatorList.data;
    // A filter or view on an operator that is no longer pickable falls back to all operators.
    if (operatorFilter !== ALL_OPERATORS && !pickable(operators).some((operator) => operator.id === operatorFilter)) operatorFilter = ALL_OPERATORS;
    drawTowers();
    renderPanel();
  };
  /** Loads the coverage; after a change, waits (in the background) for the API to finish the new result. */
  const loadCoverage = async (waitForNew = false) => {
    const previous = coverageMeta?.computedAt;
    for (let attempt = 0; attempt < (waitForNew ? 40 : 1); attempt += 1) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
      if (abort.signal.aborted) return;
      try {
        const response = await call<CoverageResponse>('/telecom/coverage');
        coverageError = false;
        if (waitForNew && (response.computing || response.computedAt === previous)) continue;
        coverage = decodeCoverage(response);
        coverageMeta = { computing: response.computing, computedAt: response.computedAt };
        if (view.operator !== ALL_OPERATORS && !coverage.operators.includes(view.operator)) view = { ...view, operator: ALL_OPERATORS };
        if (whatIfResult) void runWhatIf();
        else paintOverlay();
        renderPanel();
        return;
      } catch {
        if (abort.signal.aborted) return;
        coverageError = true;
        renderPanel();
        return;
      }
    }
  };

  /* ---------- tower models ---------- */
  const badges = el('div', undefined, undefined, 'tower-badges');
  badges.setAttribute('aria-hidden', 'true');
  ui.append(badges);
  /** With labels off: a tooltip for the tower under the mouse (name, operator, technologies, status). */
  const tooltip = el('div', undefined, undefined, 'tower-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.id = 'tower-tooltip';
  tooltip.hidden = true;
  ui.append(tooltip);
  let tooltipFor: string | null = null;
  function hideTooltip() {
    tooltip.hidden = true;
    tooltipFor = null;
  }
  function showTooltip(tower: Tower, clientX: number, clientY: number) {
    if (tooltipFor !== tower.id) {
      tooltipFor = tower.id;
      tooltip.replaceChildren();
      tooltip.style.setProperty('--tower-operator', `var(${operatorColorToken(colorOf(tower))})`);
      const title = el('strong', undefined, undefined, 'tower-tooltip-name');
      title.textContent = toLatinDigits(towerName(tower, getLanguage()));
      const operatorLine = el('span', undefined, undefined, 'tower-tooltip-operator');
      const dot = el('i', undefined, undefined, 'tower-dot');
      dot.setAttribute('aria-hidden', 'true');
      operatorLine.append(dot, operatorText(tower.operatorId));
      if (inactiveOperator(tower)) operatorLine.append(' · ', el('span', 'telecom.towers.operatorInactive'));
      const tech = document.createElement('bdi');
      tech.dir = 'ltr';
      tech.className = 'tower-tooltip-tech';
      tech.textContent = technologyLabel(tower);
      const status = el(
        'span',
        tower.deletedAt ? 'telecom.status.deleted' : (`telecom.status.${tower.status}` as MessageKey),
        undefined,
        'tower-tooltip-status',
      );
      tooltip.append(title, operatorLine, tech, status);
    }
    tooltip.hidden = false;
    // Physical placement next to the pointer, kept inside the window.
    const width = tooltip.offsetWidth,
      height = tooltip.offsetHeight,
      x = Math.min(clientX + 14, window.innerWidth - width - 8),
      y = clientY + height + 20 > window.innerHeight ? clientY - height - 12 : clientY + 16;
    tooltip.style.transform = `translate(${Math.max(8, x)}px,${Math.max(8, y)}px)`;
  }
  /** Turns the labels on or off (the switch in the Layers panel and the one in this panel), remembered in this browser. */
  const labelSwitches = new Set<HTMLInputElement>();
  function setLabels(on: boolean) {
    showLabels = on;
    writeLabels(on);
    hideTooltip();
    for (const input of labelSwitches) input.checked = on;
    badges.hidden = !showTowers || !showLabels;
    placeBadges();
    renderPanel();
    requestDraw();
  }
  const badgeOf = new Map<string, HTMLElement>();
  function drawTowers() {
    for (const child of [...towerGroup.children]) towerGroup.remove(child);
    badges.replaceChildren();
    badgeOf.clear();
    for (const tower of towers) {
      if (!visible(tower)) continue;
      const [x, y] = options.project(tower.longitude, tower.latitude),
        ground = options.groundAt(x, y),
        height = tower.antennaHeightM;
      const group = new THREE.Group();
      group.position.set(x, ground, -y);
      group.userData.towerId = tower.id;
      group.name = `tower-${tower.id}`;
      const mast = new THREE.LineSegments(tower.status === 'MAINTENANCE' ? latticeDashed : lattice, mastMaterial(tower.status));
      mast.scale.set(1, height, 1);
      const pick = new THREE.Mesh(bodyGeometry, pickMaterial);
      pick.scale.set(1.4, height + 2, 1.4);
      pick.userData.towerId = tower.id;
      const top = new THREE.Mesh(cap, topMaterial(tower));
      top.position.y = height + 0.8;
      group.add(mast, pick, top);
      if (tower.sectors.length)
        for (const sector of tower.sectors) {
          const panel = new THREE.Mesh(panelGeometry, topMaterial(tower)),
            a = THREE.MathUtils.degToRad(sector.azimuthDeg);
          panel.position.set(Math.sin(a) * 0.95, height - 0.6, -Math.cos(a) * 0.95);
          panel.rotation.y = -a;
          group.add(panel);
        }
      else {
        const whip = new THREE.Mesh(omniGeometry, topMaterial(tower));
        whip.position.y = height + 2.6;
        group.add(whip);
      }
      if (whatIf && off.has(tower.id))
        group.traverse((object) => {
          if (object instanceof THREE.Mesh && object.material !== pickMaterial)
            object.material = material('off', () => new THREE.MeshStandardMaterial({ color: palette.mast, transparent: true, opacity: 0.45 }));
        });
      towerGroup.add(group);
      const badge = el('span', undefined, undefined, 'tower-badge');
      badge.dataset.status = tower.status;
      badge.style.setProperty('--tower-operator', `var(${operatorColorToken(colorOf(tower))})`);
      if (tower.id === selectedId) badge.dataset.selected = '';
      if (off.has(tower.id) && whatIf) badge.dataset.off = '';
      const dot = el('i', undefined, undefined, 'tower-dot');
      dot.setAttribute('aria-hidden', 'true');
      const tech = document.createElement('bdi');
      tech.dir = 'ltr';
      tech.textContent = technologyLabel(tower);
      badge.append(dot, tech);
      if (tower.status !== 'ACTIVE') badge.append(el('small', `telecom.status.${tower.status}` as MessageKey));
      badges.append(badge);
      badgeOf.set(tower.id, badge);
    }
    towerGroup.visible = showTowers;
    badges.hidden = !showTowers || !showLabels;
    hideTooltip();
    drawWedges();
    placeBadges();
    requestDraw();
  }
  function drawWedges() {
    for (const child of [...wedgeGroup.children]) {
      wedgeGroup.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
    const tower = selected();
    if (!tower || !showTowers || !visible(tower)) return;
    const [x, y] = options.project(tower.longitude, tower.latitude),
      ground = options.groundAt(x, y);
    const color = colorOf(tower),
      wedgeMaterial = material(
        `wedge:${color}`,
        () => new THREE.MeshBasicMaterial({ color: operatorColor(color), transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
      );
    const sectors = tower.sectors.length ? tower.sectors : [{ azimuthDeg: 0, beamwidthDeg: 360 }];
    for (const sector of sectors) {
      const width = Math.min(360, sector.beamwidthDeg),
        start = THREE.MathUtils.degToRad(90 - sector.azimuthDeg - width / 2);
      const geometry = new THREE.CircleGeometry(WEDGE_RADIUS, 32, start, THREE.MathUtils.degToRad(width));
      geometry.rotateX(-Math.PI / 2);
      const wedge = new THREE.Mesh(geometry, wedgeMaterial);
      wedge.position.set(x, ground + OVERLAY_HEIGHT + 0.15, -y);
      wedge.renderOrder = 3;
      wedgeGroup.add(wedge);
    }
  }
  /** Places the HTML badges over the tower tops (called by the map when the view changes). */
  const scratch = new THREE.Vector3();
  function placeBadges() {
    if (!showTowers || !showLabels || !badgeOf.size) return;
    const rect = options.canvas.getBoundingClientRect(),
      camera = options.camera;
    for (const group of towerGroup.children) {
      const badge = badgeOf.get(group.userData.towerId as string);
      if (!badge) continue;
      const tower = towers.find((item) => item.id === group.userData.towerId);
      group.localToWorld(scratch.set(0, (tower?.antennaHeightM ?? 30) + 3.6, 0));
      const distance = scratch.distanceTo(camera.position);
      scratch.project(camera);
      const shown = scratch.z < 1 && Math.abs(scratch.x) < 1.05 && Math.abs(scratch.y) < 1.05 && distance < BADGE_RANGE;
      badge.hidden = !shown;
      if (!shown) continue;
      badge.style.transform = `translate(${rect.left + ((scratch.x + 1) / 2) * rect.width}px,${rect.top + ((1 - scratch.y) / 2) * rect.height}px) translate(-50%,-100%)`;
    }
  }

  /* ---------- coverage overlay ---------- */
  let overlay: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null,
    texture: THREE.DataTexture | null = null,
    pixels = new Uint8Array(0);
  function paintOverlay() {
    const source = whatIfRasters ?? coverage;
    if (!source || !showCoverage) {
      if (overlay) overlay.visible = false;
      requestDraw();
      return;
    }
    const { grid } = source,
      cells = grid.columns * grid.rows;
    if (!overlay || !texture || texture.image.width !== grid.columns || texture.image.height !== grid.rows) {
      overlay?.geometry.dispose();
      overlay?.material.dispose();
      texture?.dispose();
      if (overlay) root.remove(overlay);
      pixels = new Uint8Array(cells * 4);
      texture = new THREE.DataTexture(pixels, grid.columns, grid.rows, THREE.RGBAFormat);
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.colorSpace = THREE.SRGBColorSpace;
      const [x0, y0] = options.project(grid.west, grid.south),
        [x1, y1] = options.project(grid.east, grid.north);
      const geometry = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
      geometry.rotateX(-Math.PI / 2);
      overlay = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      overlay.position.set((x0 + x1) / 2, OVERLAY_HEIGHT, -(y0 + y1) / 2);
      overlay.renderOrder = 2;
      overlay.name = 'telecom-coverage';
      root.add(overlay);
    }
    const rgb = Object.fromEntries(
      LEVELS.map((level) => {
        const color = new THREE.Color(palette[level]);
        return [level, [Math.round(color.r * 255), Math.round(color.g * 255), Math.round(color.b * 255)]];
      }),
    ) as Record<LevelName, number[]>;
    const data = pixels;
    for (let cell = 0; cell < cells; cell += 1) {
      const level = LEVEL_BY_VALUE[levelAt(source, cell, view.operator, view.technology)],
        [r, g, b] = rgb[level],
        o = cell * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = level === 'none' ? 140 : 255;
    }
    texture.needsUpdate = true;
    overlay.material.opacity = opacity;
    overlay.visible = true;
    requestDraw();
  }

  /* ---------- what-if ---------- */
  function clearDrops() {
    for (const child of [...dropGroup.children]) {
      dropGroup.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
  }
  async function runWhatIf() {
    if (!off.size) {
      resetWhatIf();
      return;
    }
    whatIfBusy = true;
    renderPanel();
    try {
      const result = await call<WhatIfResponse>('/telecom/coverage/what-if', {
        method: 'POST',
        body: { towerIds: [...off], operator: view.operator, technology: view.technology },
      });
      whatIfResult = result;
      whatIfRasters = {
        grid: result.grid,
        thresholds: result.thresholds,
        operators: result.operators ?? [],
        rasters: new Map(Object.entries(result.rasters).map(([key, value]) => [key, decodeRaster(value)])),
      };
      clearDrops();
      const { tint, rim } = options.footprints(result.droppedBuildings);
      const dropMaterial = material(
        'drop:mesh',
        () => new THREE.MeshBasicMaterial({ color: palette.drop, transparent: true, opacity: 0.7, depthWrite: false }),
      );
      for (const geometry of [tint, rim])
        if (geometry) {
          const mesh = new THREE.Mesh(geometry, dropMaterial);
          mesh.renderOrder = 4;
          dropGroup.add(mesh);
        }
      message = null;
    } catch (error) {
      if (abort.signal.aborted) return;
      message = { key: 'telecom.map.error', error: true };
      console.warn(error);
    }
    whatIfBusy = false;
    paintOverlay();
    renderPanel();
  }
  function resetWhatIf() {
    off.clear();
    whatIfResult = null;
    whatIfRasters = null;
    clearDrops();
    paintOverlay();
    drawTowers();
    renderPanel();
  }

  /* ---------- editing ---------- */
  const draftOf = (tower: Tower | null, at?: [number, number]): Draft => ({
    id: tower?.id ?? null,
    name: tower?.name ?? '',
    nameAr: tower?.nameAr ?? '',
    operatorId: tower?.operatorId ?? (operatorFilter !== ALL_OPERATORS ? operatorFilter : (pickable(operators)[0]?.id ?? '')),
    status: tower?.status ?? 'ACTIVE',
    height: String(tower?.antennaHeightM ?? 30),
    ground: tower?.groundElevationM == null ? '' : String(tower.groundElevationM),
    longitude: String(tower?.longitude ?? at?.[0] ?? ''),
    latitude: String(tower?.latitude ?? at?.[1] ?? ''),
    notes: tower?.notes === SAMPLE_NOTE ? '' : (tower?.notes ?? ''),
    technologies: Object.fromEntries(
      TECHNOLOGIES.map((technology) => {
        const entry = tower?.technologies.find((item) => item.technology === technology);
        return [
          technology,
          {
            on: tower ? Boolean(entry) : technology === '4G' || technology === '2G',
            eirp: String(entry?.eirpDbm ?? RADIO_DEFAULTS[technology].eirpDbm),
            band: String(entry?.bandMhz ?? RADIO_DEFAULTS[technology].bandMhz),
          },
        ];
      }),
    ) as Draft['technologies'],
    sectors: (tower
      ? tower.sectors
      : [
          { azimuthDeg: 0, beamwidthDeg: 65 },
          { azimuthDeg: 120, beamwidthDeg: 65 },
          { azimuthDeg: 240, beamwidthDeg: 65 },
        ]
    ).map((sector) => ({ azimuth: String(sector.azimuthDeg), beamwidth: String(sector.beamwidthDeg) })),
  });
  const LIMITS = {
    height: [3, 150],
    ground: [-50, 500],
    longitude: [-180, 180],
    latitude: [-90, 90],
    eirp: [20, 90],
    band: [400, 6000],
    azimuth: [0, 360],
    beamwidth: [10, 360],
  } as const;
  const bad = (raw: string, [min, max]: readonly [number, number], optional = false) => {
    if (optional && raw.trim() === '') return false;
    const value = number(raw);
    return !Number.isFinite(value) || value < min || value > max;
  };
  const draftProblems = (value: Draft) => {
    const fields = new Set<string>();
    if (!value.name.trim()) fields.add('name');
    if (!value.operatorId) fields.add('operator');
    for (const [key, limit] of [
      ['height', LIMITS.height],
      ['longitude', LIMITS.longitude],
      ['latitude', LIMITS.latitude],
    ] as const)
      if (bad(value[key], limit)) fields.add(key);
    if (bad(value.ground, LIMITS.ground, true)) fields.add('ground');
    for (const technology of TECHNOLOGIES) {
      const entry = value.technologies[technology];
      if (!entry.on) continue;
      if (bad(entry.eirp, LIMITS.eirp)) fields.add(`eirp-${technology}`);
      if (bad(entry.band, LIMITS.band)) fields.add(`band-${technology}`);
    }
    value.sectors.forEach((sector, index) => {
      if (bad(sector.azimuth, LIMITS.azimuth)) fields.add(`azimuth-${index}`);
      if (bad(sector.beamwidth, LIMITS.beamwidth)) fields.add(`beamwidth-${index}`);
    });
    const noTechnology = !TECHNOLOGIES.some((technology) => value.technologies[technology].on);
    return { fields, noTechnology };
  };
  async function saveDraft() {
    if (!draft) return;
    const problems = draftProblems(draft);
    if (problems.fields.size || problems.noTechnology) {
      message = { key: problems.noTechnology ? 'telecom.map.needTechnology' : 'telecom.map.invalid', error: true };
      renderPanel();
      return;
    }
    const body = {
      name: draft.name.trim(),
      nameAr: draft.nameAr.trim() || undefined,
      operatorId: draft.operatorId,
      status: draft.status,
      longitude: number(draft.longitude),
      latitude: number(draft.latitude),
      antennaHeightM: number(draft.height),
      groundElevationM: draft.ground.trim() ? number(draft.ground) : null,
      technologies: TECHNOLOGIES.filter((technology) => draft!.technologies[technology].on).map((technology) => ({
        technology,
        eirpDbm: number(draft!.technologies[technology].eirp),
        bandMhz: number(draft!.technologies[technology].band),
      })),
      sectors: draft.sectors.map((sector) => ({ azimuthDeg: number(sector.azimuth), beamwidthDeg: number(sector.beamwidth) })),
      notes: draft.notes.trim() || null,
    };
    try {
      const saved = await call<Tower>(draft.id ? `/telecom/towers/${draft.id}` : '/telecom/towers', { method: draft.id ? 'PATCH' : 'POST', body });
      message = { key: draft.id ? 'telecom.towers.saved' : 'telecom.towers.created', params: { name: towerName(saved, getLanguage()) } };
      draft = null;
      selectedId = saved.id;
      await afterChange();
    } catch (error) {
      message = { key: 'telecom.map.error', error: true };
      console.warn(error);
      renderPanel();
    }
  }
  async function patchTower(tower: Tower, body: Record<string, unknown>, done: MessageKey) {
    try {
      await call<Tower>(`/telecom/towers/${tower.id}`, { method: 'PATCH', body });
      message = { key: done, params: { name: towerName(tower, getLanguage()) } };
      await afterChange();
    } catch (error) {
      message = { key: 'telecom.map.error', error: true };
      console.warn(error);
      await loadTowers();
    }
  }
  async function removeOrRestore(tower: Tower) {
    try {
      if (tower.deletedAt) await call(`/telecom/towers/${tower.id}/restore`, { method: 'POST' });
      else await call(`/telecom/towers/${tower.id}`, { method: 'DELETE' });
      message = { key: tower.deletedAt ? 'telecom.towers.restored' : 'telecom.towers.deleted', params: { name: towerName(tower, getLanguage()) } };
      confirmDelete = false;
      await afterChange();
    } catch (error) {
      message = { key: 'telecom.map.error', error: true };
      console.warn(error);
      renderPanel();
    }
  }
  async function afterChange() {
    await loadTowers();
    void loadCoverage(true);
  }
  /** A map point (x, y) → the tower's new place: moved now, saved through the API. */
  const lonLat = (x: number, y: number) => options.unproject(x, y).map((value) => Math.round(value * 1e6) / 1e6) as [number, number];

  /* ---------- the panel ---------- */
  const panel = document.createElement('details');
  panel.id = 'telecom-panel';
  panel.append(el('summary', 'telecom.map.layer'));
  const body = el('div', undefined, undefined, 'telecom-body');
  panel.append(body);
  ui.append(panel);
  const toggleRow = (key: MessageKey, checked: boolean, onChange: (value: boolean) => void) => {
    const row = el('label', undefined, undefined, 'network-toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = checked;
    input.onchange = () => onChange(input.checked);
    row.append(input, el('span', key));
    return row;
  };
  const chipGroup = (labelKey: MessageKey, role: 'radiogroup' | 'group', kind?: 'technology' | 'status') => {
    const group = el('div', undefined, undefined, 'network-filter');
    if (kind) group.dataset.filter = kind;
    group.setAttribute('role', role);
    attr(group, 'aria-label', labelKey);
    return group;
  };
  const chip = (group: HTMLElement, content: (HTMLElement | string)[], pressed: boolean, onClick: () => void, radio = true, swatch?: string) => {
    const button = el('button', undefined, undefined, 'network-chip');
    button.type = 'button';
    if (radio) {
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(pressed));
    } else button.setAttribute('aria-pressed', String(pressed));
    if (swatch) {
      const dot = el('i', undefined, undefined, 'network-swatch');
      dot.style.background = swatch;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot);
    }
    button.append(...content);
    button.onclick = onClick;
    group.append(button);
    return button;
  };
  const techText = (technology: Technology) => {
    const value = document.createElement('bdi');
    value.dir = 'ltr';
    value.textContent = technology;
    return value;
  };
  const heading = (key: MessageKey) => el('strong', key, undefined, 'analysis-label');
  /** The operator's name in the current language (its code as a fallback), isolated for mixed-direction text. */
  const operatorText = (id: string) => {
    const operator = operatorOf(id);
    const value = document.createElement('bdi');
    value.textContent = operator ? toLatinDigits(operatorName(operator, getLanguage()) || operator.code) : '';
    return value;
  };
  const choiceText = (choice: OperatorChoice) => (choice === ALL_OPERATORS ? el('span', 'telecom.operator.all') : operatorText(choice));
  const customSelect = <T extends string>(
    id: string,
    key: MessageKey,
    current: T,
    choices: T[],
    render: (choice: T) => HTMLElement,
    onChange: (next: T) => void,
  ) => {
    const wrap = el('label', undefined, undefined, 'telecom-field');
    wrap.append(el('span', key));
    const control = document.createElement('details');
    control.className = 'telecom-select';
    control.id = `telecom-${id}`;
    const summary = document.createElement('summary');
    summary.append(render(current));
    control.append(summary);
    const menu = document.createElement('div');
    menu.className = 'telecom-select-menu';
    for (const choice of choices) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'telecom-select-option';
      option.setAttribute('aria-pressed', String(choice === current));
      option.append(render(choice));
      option.onclick = () => {
        onChange(choice);
        summary.replaceChildren(render(choice));
        for (const sibling of menu.querySelectorAll<HTMLButtonElement>('.telecom-select-option'))
          sibling.setAttribute('aria-pressed', String(sibling === option));
        control.open = false;
      };
      menu.append(option);
    }
    control.append(menu);
    wrap.append(control);
    return wrap;
  };

  function renderPanel() {
    const focusId = document.activeElement instanceof HTMLElement && body.contains(document.activeElement) ? document.activeElement.id : '';
    body.replaceChildren();
    const sample = towers.some((tower) => tower.source === 'simulated');
    if (sample) {
      const note = el('p', 'telecom.towers.sample', undefined, 'utility-warning');
      note.setAttribute('role', 'note');
      body.append(note);
    }
    if (message) {
      const status = el('p', message.key, message.params, 'analysis-status');
      status.setAttribute('role', 'status');
      if (message.error) status.dataset.error = '';
      body.append(status);
    }

    // Layers.
    body.append(
      toggleRow('telecom.map.showTowers', showTowers, (value) => {
        showTowers = value;
        drawTowers();
        renderPanel();
      }),
    );
    const labelsRow = toggleRow('telecom.map.showLabels', showLabels, (value) => setLabels(value));
    for (const input of labelSwitches) if (!input.isConnected) labelSwitches.delete(input);
    const labelsInput = labelsRow.querySelector('input');
    if (labelsInput) labelSwitches.add(labelsInput);
    body.append(labelsRow);
    body.append(
      toggleRow('telecom.map.showCoverage', showCoverage, (value) => {
        showCoverage = value;
        if (value && !coverage) void loadCoverage();
        paintOverlay();
        renderPanel();
      }),
    );

    // Filters (towers): operator with counts, technology, status.
    const counted = towers.filter(
      (tower) =>
        (showDeleted || !tower.deletedAt) && statusFilter.has(tower.status) && tower.technologies.some((entry) => technologyFilter.has(entry.technology)),
    );
    const count = (choice: OperatorChoice) => (choice === ALL_OPERATORS ? counted.length : counted.filter((tower) => tower.operatorId === choice).length);
    body.append(heading('telecom.filter.operator'));
    const operatorChips = chipGroup('telecom.filter.operator', 'radiogroup');
    for (const choice of [ALL_OPERATORS, ...pickable(operators).map((operator) => operator.id)]) {
      const value = el('bdi', undefined, undefined, 'network-count');
      value.textContent = n(count(choice));
      chip(
        operatorChips,
        [choiceText(choice), value],
        operatorFilter === choice,
        () => {
          operatorFilter = choice;
          drawTowers();
          renderPanel();
        },
        true,
        choice === ALL_OPERATORS ? undefined : operatorColor(operatorOf(choice)?.color ?? 'slate'),
      );
    }
    body.append(operatorChips);
    body.append(heading('telecom.filter.technology'));
    const technologies = chipGroup('telecom.filter.technology', 'group', 'technology');
    for (const technology of TECHNOLOGIES)
      chip(
        technologies,
        [techText(technology)],
        technologyFilter.has(technology),
        () => {
          if (technologyFilter.has(technology) && technologyFilter.size > 1) technologyFilter.delete(technology);
          else technologyFilter.add(technology);
          drawTowers();
          renderPanel();
        },
        false,
      );
    body.append(technologies);
    body.append(heading('telecom.filter.status'));
    const statuses = chipGroup('telecom.filter.status', 'group', 'status');
    for (const status of STATUSES)
      chip(
        statuses,
        [el('span', `telecom.status.${status}` as MessageKey)],
        statusFilter.has(status),
        () => {
          if (statusFilter.has(status) && statusFilter.size > 1) statusFilter.delete(status);
          else statusFilter.add(status);
          drawTowers();
          renderPanel();
        },
        false,
      );
    body.append(statuses);
    if (canDelete)
      body.append(
        toggleRow('telecom.filter.deleted', showDeleted, (value) => {
          showDeleted = value;
          drawTowers();
          renderPanel();
        }),
      );

    // Coverage view.
    if (showCoverage) {
      const box = el('section', undefined, undefined, 'telecom-coverage');
      box.append(el('h3', 'telecom.map.coverage', undefined, 'telecom-title'));
      const note = el('p', 'telecom.estimateNote', undefined, 'utility-warning');
      note.setAttribute('role', 'note');
      box.append(note);
      if (coverageError) box.append(el('p', 'telecom.map.error', undefined, 'analysis-status'));
      else if (!coverage) box.append(el('p', 'telecom.map.loading', undefined, 'analysis-status'));
      else if (coverageMeta?.computing) box.append(el('p', 'telecom.coverage.computing', undefined, 'analysis-status'));
      const operatorView = chipGroup('telecom.filter.operator', 'radiogroup');
      for (const choice of [...(coverage?.operators ?? []), ALL_OPERATORS])
        chip(
          operatorView,
          [choice === ALL_OPERATORS ? el('span', 'telecom.operator.bestOfAll') : operatorText(choice)],
          view.operator === choice,
          () => {
            view = { ...view, operator: choice };
            if (whatIfResult) void runWhatIf();
            paintOverlay();
            renderPanel();
          },
          true,
          choice === ALL_OPERATORS ? undefined : operatorColor(operatorOf(choice)?.color ?? 'slate'),
        );
      const technologyView = chipGroup('telecom.filter.technology', 'radiogroup');
      for (const choice of [...TECHNOLOGIES, 'BEST'] as TechnologyChoice[])
        chip(technologyView, [choice === 'BEST' ? el('span', 'telecom.technology.best') : techText(choice)], view.technology === choice, () => {
          view = { ...view, technology: choice };
          if (whatIfResult) void runWhatIf();
          paintOverlay();
          renderPanel();
        });
      box.append(heading('telecom.filter.operator'), operatorView, heading('telecom.filter.technology'), technologyView);
      const slider = el('label', undefined, undefined, 'telecom-opacity');
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0.15';
      range.max = '0.9';
      range.step = '0.05';
      range.value = String(opacity);
      range.id = 'telecom-opacity';
      range.oninput = () => {
        opacity = Number(range.value);
        if (overlay) {
          overlay.material.opacity = opacity;
          requestDraw();
        }
      };
      slider.append(el('span', 'telecom.map.opacity'), range);
      box.append(slider);
      const legend = el('ul', undefined, undefined, 'analysis-legend');
      attr(legend, 'aria-label', 'telecom.map.legend');
      const thresholds = coverage && view.technology !== 'BEST' ? coverage.thresholds[view.technology] : null;
      for (const level of LEVELS) {
        const item = document.createElement('li');
        const dot = el('i', undefined, undefined, 'network-swatch');
        dot.style.background = palette[level];
        dot.setAttribute('aria-hidden', 'true');
        item.append(dot, el('span', LEVEL_LABEL[level]));
        if (thresholds) {
          const bound = level === 'none' ? `< ${n(thresholds.weak)}` : `≥ ${n(thresholds[level as 'excellent' | 'good' | 'weak'])}`;
          const value = document.createElement('bdi');
          value.dir = 'ltr';
          value.className = 'telecom-threshold';
          value.textContent = `${bound} ${t('telecom.unit.dbm')}`;
          item.append(value);
        } // i18n-ignore
        legend.append(item);
      }
      box.append(legend);
      body.append(box);
    }

    // What-if.
    const whatIfBox = el('section', undefined, undefined, 'analysis-whatif');
    whatIfBox.append(
      toggleRow('telecom.map.whatIf', whatIf, (value) => {
        whatIf = value;
        if (!value) resetWhatIf();
        else {
          if (!showCoverage) {
            showCoverage = true;
            if (!coverage) void loadCoverage();
          }
          draft = null;
          placing = false;
          moving = false;
          paintOverlay();
          drawTowers();
          renderPanel();
        }
      }),
    );
    if (whatIf) {
      whatIfBox.append(el('p', 'telecom.map.whatIfHelp'));
      whatIfBox.append(el('p', 'telecom.map.towersOff', { count: off.size }, 'analysis-picked'));
      const analyse = el('button', 'map.analysis.analyse', undefined, 'analysis-primary');
      analyse.type = 'button';
      analyse.disabled = !off.size || whatIfBusy;
      analyse.onclick = () => void runWhatIf();
      const reset = el('button', 'telecom.map.reset');
      reset.type = 'button';
      reset.disabled = !off.size && !whatIfResult;
      reset.onclick = () => resetWhatIf();
      whatIfBox.append(analyse, reset);
      if (whatIfResult) {
        const drop = whatIfResult.drops[whatIfResult.view.operator]?.[whatIfResult.view.technology] ?? { dropped: 0, lostCoverage: 0 };
        const viewName =
          whatIfResult.view.operator === ALL_OPERATORS
            ? { $t: 'telecom.operator.bestOfAll' as MessageKey }
            : toLatinDigits(operatorName(operatorOf(whatIfResult.view.operator), getLanguage()));
        whatIfBox.append(
          drop.dropped
            ? el(
                'p',
                'telecom.map.dropsLine',
                {
                  operator: viewName,
                  technology: view.technology === 'BEST' ? { $t: 'telecom.technology.best' } : view.technology,
                  dropped: n(drop.dropped),
                  lost: n(drop.lostCoverage),
                },
                'analysis-picked',
              )
            : el('p', 'telecom.map.noDrops'),
        );
        if (drop.dropped) {
          const key = el('p', undefined, undefined, 'telecom-drop-key');
          const dot = el('i', undefined, undefined, 'network-swatch');
          dot.style.background = palette.drop;
          dot.setAttribute('aria-hidden', 'true');
          key.append(dot, el('span', 'telecom.map.drops', { count: n(whatIfResult.droppedBuildings.length) }));
          whatIfBox.append(key);
        }
      }
    }
    body.append(whatIfBox);

    // Add.
    if (canEdit && !draft) {
      const add = el('button', placing ? 'telecom.map.cancel' : 'telecom.map.add', undefined, placing ? undefined : 'analysis-primary');
      add.type = 'button';
      add.id = 'telecom-add';
      add.onclick = () => {
        placing = !placing;
        moving = false;
        whatIf = false;
        resetWhatIf();
        options.canvas.style.cursor = placing ? 'crosshair' : '';
        renderPanel();
      };
      body.append(add);
      if (placing) body.append(el('p', 'telecom.map.addHint', undefined, 'analysis-picked'));
    }

    // The form, or the selected tower.
    if (draft) body.append(renderForm(draft));
    else {
      const tower = selected();
      if (tower) body.append(renderCard(tower));
    }

    // The list (filtered).
    const list = el('ol', undefined, undefined, 'telecom-list');
    attr(list, 'aria-label', 'telecom.map.towers');
    for (const tower of towers.filter(visible)) {
      const item = document.createElement('li');
      const button = el('button', undefined, undefined, 'telecom-row');
      button.type = 'button';
      button.id = `telecom-row-${tower.id}`;
      if (whatIf) button.setAttribute('aria-pressed', String(off.has(tower.id)));
      else button.setAttribute('aria-current', String(tower.id === selectedId));
      const dot = el('i', undefined, undefined, 'network-swatch');
      dot.style.background = operatorColor(colorOf(tower));
      dot.setAttribute('aria-hidden', 'true');
      const nameText = el('span', undefined, undefined, 'telecom-row-name');
      nameText.textContent = toLatinDigits(towerName(tower, getLanguage()));
      const tech = document.createElement('bdi');
      tech.dir = 'ltr';
      tech.className = 'telecom-row-tech';
      tech.textContent = technologyLabel(tower);
      const status = el(
        'small',
        tower.deletedAt ? 'telecom.status.deleted' : (`telecom.status.${tower.status}` as MessageKey),
        undefined,
        'telecom-row-status',
      );
      if (inactiveOperator(tower)) status.append(' · ', el('span', 'telecom.towers.operatorInactive'));
      button.append(dot, nameText, tech, status);
      button.onclick = () => {
        if (whatIf) {
          toggleOff(tower.id);
          return;
        }
        selectTower(tower.id, true);
      };
      item.append(button);
      list.append(item);
    }
    if (!list.children.length) list.append(el('li', 'telecom.towers.emptyTitle', undefined, 'telecom-empty'));
    body.append(list);
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  }

  function renderCard(tower: Tower) {
    const card = el('section', undefined, undefined, 'telecom-card');
    card.style.setProperty('--tower-operator', `var(${operatorColorToken(colorOf(tower))})`);
    const title = el('h3', undefined, undefined, 'telecom-title');
    title.textContent = toLatinDigits(towerName(tower, getLanguage()));
    const close = el('button', undefined, undefined, 'telecom-close');
    close.type = 'button';
    close.innerHTML = viewerIconMarkup('close');
    label(close, 'telecom.map.close');
    close.onclick = () => {
      selectedId = null;
      moving = false;
      confirmDelete = false;
      drawTowers();
      renderPanel();
    };
    const head = el('div', undefined, undefined, 'telecom-card-head');
    head.append(title, close);
    card.append(head);
    const rows = el('dl', undefined, undefined, 'telecom-facts');
    const row = (key: MessageKey, value: HTMLElement | string) => {
      const line = document.createElement('div');
      const term = el('dt', key);
      const detail = document.createElement('dd');
      detail.append(value);
      line.append(term, detail);
      rows.append(line);
    };
    const ltr = (value: string) => {
      const element = document.createElement('bdi');
      element.dir = 'ltr';
      element.textContent = value;
      return element;
    };
    const operatorLine = el('span');
    operatorLine.append(operatorText(tower.operatorId));
    if (inactiveOperator(tower)) operatorLine.append(' · ', el('span', 'telecom.towers.operatorInactive'));
    row('telecom.field.operator', operatorLine);
    row('telecom.field.status', el('span', tower.deletedAt ? 'telecom.status.deleted' : (`telecom.status.${tower.status}` as MessageKey)));
    for (const entry of TECHNOLOGIES.map((technology) => tower.technologies.find((item) => item.technology === technology)).filter(
      (item): item is Tower['technologies'][number] => Boolean(item),
    ))
      row(
        'telecom.field.technologies',
        ltr(`${entry.technology} · ${n(entry.eirpDbm, 1)} ${t('telecom.unit.dbm')} · ${n(entry.bandMhz)} ${t('telecom.unit.mhz')}`),
      ); // i18n-ignore
    row(
      'telecom.field.sectors',
      tower.sectors.length
        ? ltr(tower.sectors.map((sector) => `${n(sector.azimuthDeg)}${t('telecom.unit.deg')} / ${n(sector.beamwidthDeg)}${t('telecom.unit.deg')}`).join(' · '))
        : el('span', 'telecom.map.omni'),
    );
    row('telecom.field.height', ltr(`${n(tower.antennaHeightM, 1)} ${t('telecom.unit.m')}`));
    row('telecom.field.longitude', ltr(n(tower.longitude, 6)));
    row('telecom.field.latitude', ltr(n(tower.latitude, 6)));
    if (tower.district) row('telecom.field.district', toLatinDigits(tower.district));
    row('telecom.field.source', el('span', tower.source === 'simulated' ? 'telecom.towers.sample' : 'telecom.towers.manual'));
    if (tower.notes) row('telecom.field.notes', tower.notes === SAMPLE_NOTE ? el('span', 'telecom.towers.sampleNote') : toLatinDigits(tower.notes));
    card.append(rows);
    if (canEdit && !tower.deletedAt) {
      const actions = el('div', undefined, undefined, 'telecom-actions');
      const edit = el('button', 'telecom.map.edit');
      edit.type = 'button';
      edit.onclick = () => {
        draft = draftOf(tower);
        moving = false;
        renderPanel();
      };
      const move = el('button', moving ? 'telecom.map.cancel' : 'telecom.map.move');
      move.type = 'button';
      move.onclick = () => {
        moving = !moving;
        options.canvas.style.cursor = moving ? 'move' : '';
        renderPanel();
      };
      const statusLabel = customSelect(
        'status',
        'telecom.field.status',
        tower.status,
        [...STATUSES],
        (status) => el('span', `telecom.status.${status}` as MessageKey),
        (next) => void patchTower(tower, { status: next }, 'telecom.towers.statusChanged'),
      );
      actions.append(edit, move);
      if (canDelete) {
        const remove = el(
          'button',
          confirmDelete ? 'telecom.map.confirmDelete' : 'telecom.map.delete',
          undefined,
          confirmDelete ? 'telecom-danger' : undefined,
        );
        remove.type = 'button';
        remove.onclick = () => {
          if (!confirmDelete) {
            confirmDelete = true;
            renderPanel();
            return;
          }
          void removeOrRestore(tower);
        };
        actions.append(remove);
        if (confirmDelete) {
          const cancel = el('button', 'telecom.map.cancel');
          cancel.type = 'button';
          cancel.onclick = () => {
            confirmDelete = false;
            renderPanel();
          };
          actions.append(cancel);
        }
      }
      card.append(statusLabel, actions);
      if (moving) card.append(el('p', 'telecom.map.moveHint', undefined, 'analysis-picked'));
    } else if (canDelete && tower.deletedAt) {
      const restore = el('button', 'telecom.map.restore');
      restore.type = 'button';
      restore.onclick = () => void removeOrRestore(tower);
      card.append(restore);
    }
    return card;
  }

  function renderForm(value: Draft) {
    const form = el('form', undefined, undefined, 'telecom-form');
    form.noValidate = true;
    const problems = message?.error ? draftProblems(value).fields : new Set<string>();
    const field = (
      id: string,
      key: MessageKey,
      raw: string,
      onInput: (next: string) => void,
      options: { dir?: string; unit?: MessageKey; wide?: boolean } = {},
    ) => {
      const wrap = el('label', undefined, undefined, options.wide ? 'telecom-field telecom-wide' : 'telecom-field');
      const input = document.createElement('input');
      input.id = `telecom-${id}`;
      input.value = raw;
      input.dir = options.dir ?? 'ltr';
      if (problems.has(id)) input.setAttribute('aria-invalid', 'true');
      input.oninput = () => {
        const next = options.dir === 'auto' ? input.value : toLatinDigits(input.value);
        if (next !== input.value) input.value = next;
        onInput(next);
      };
      const caption = el('span', key);
      if (options.unit) {
        const unit = el('small', options.unit);
        caption.append(' ', unit);
      }
      wrap.append(caption, input);
      return wrap;
    };
    // The operator picker: active operators, plus the tower's own operator when it is inactive (so editing keeps it).
    const operatorChoices = [
      ...new Set([...pickable(operators).map((operator) => operator.id), ...(value.operatorId && operatorOf(value.operatorId) ? [value.operatorId] : [])]),
    ];
    form.append(el('h3', value.id ? 'telecom.map.edit' : 'telecom.map.add', undefined, 'telecom-title'));
    const grid = el('div', undefined, undefined, 'telecom-grid');
    grid.append(
      field(
        'name',
        'telecom.field.nameEn',
        value.name,
        (next) => {
          value.name = next;
        },
        { dir: 'auto', wide: true },
      ),
      field(
        'nameAr',
        'telecom.field.nameAr',
        value.nameAr,
        (next) => {
          value.nameAr = next;
        },
        { dir: 'auto', wide: true },
      ),
      operatorChoices.length
        ? customSelect(
            'operator',
            'telecom.field.operator',
            value.operatorId,
            operatorChoices,
            (choice) => {
              const line = el('span');
              const dot = el('i', undefined, undefined, 'network-swatch');
              dot.style.background = operatorColor(operatorOf(choice)?.color ?? 'slate');
              dot.setAttribute('aria-hidden', 'true');
              line.append(dot, ' ', operatorText(choice));
              return line;
            },
            (next) => {
              value.operatorId = next;
            },
          )
        : el('p', 'telecom.map.noOperators', undefined, 'analysis-status'),
      customSelect(
        'status',
        'telecom.field.status',
        value.status,
        [...STATUSES],
        (choice) => el('span', `telecom.status.${choice}` as MessageKey),
        (next) => {
          value.status = next;
        },
      ),
      field(
        'height',
        'telecom.field.height',
        value.height,
        (next) => {
          value.height = next;
        },
        { unit: 'telecom.unit.m' },
      ),
      field(
        'ground',
        'telecom.field.groundElevation',
        value.ground,
        (next) => {
          value.ground = next;
        },
        { unit: 'telecom.unit.m' },
      ),
      field('longitude', 'telecom.field.longitude', value.longitude, (next) => {
        value.longitude = next;
      }),
      field('latitude', 'telecom.field.latitude', value.latitude, (next) => {
        value.latitude = next;
      }),
    );
    form.append(grid);
    const techBox = document.createElement('fieldset');
    techBox.className = 'telecom-fieldset';
    techBox.append(el('legend', 'telecom.field.technologies'));
    for (const technology of TECHNOLOGIES) {
      const entry = value.technologies[technology];
      const line = el('div', undefined, undefined, 'telecom-tech');
      const check = el('label', undefined, undefined, 'telecom-check');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = entry.on;
      box.id = `telecom-tech-${technology}`;
      box.onchange = () => {
        entry.on = box.checked;
        renderPanel();
      };
      check.append(box, techText(technology));
      line.append(check);
      if (entry.on)
        line.append(
          field(
            `eirp-${technology}`,
            'telecom.field.eirp',
            entry.eirp,
            (next) => {
              entry.eirp = next;
            },
            { unit: 'telecom.unit.dbm' },
          ),
          field(
            `band-${technology}`,
            'telecom.field.band',
            entry.band,
            (next) => {
              entry.band = next;
            },
            { unit: 'telecom.unit.mhz' },
          ),
        );
      techBox.append(line);
    }
    form.append(techBox);
    const sectorBox = document.createElement('fieldset');
    sectorBox.className = 'telecom-fieldset';
    sectorBox.append(el('legend', 'telecom.field.sectors'));
    if (!value.sectors.length) sectorBox.append(el('p', 'telecom.map.omni'));
    value.sectors.forEach((sector, index) => {
      const line = el('div', undefined, undefined, 'telecom-tech');
      const remove = el('button', undefined, undefined, 'telecom-close');
      remove.type = 'button';
      remove.innerHTML = viewerIconMarkup('close');
      label(remove, 'telecom.map.removeSector');
      remove.onclick = () => {
        value.sectors.splice(index, 1);
        renderPanel();
      };
      line.append(
        field(
          `azimuth-${index}`,
          'telecom.field.azimuth',
          sector.azimuth,
          (next) => {
            sector.azimuth = next;
          },
          { unit: 'telecom.unit.deg' },
        ),
        field(
          `beamwidth-${index}`,
          'telecom.field.beamwidth',
          sector.beamwidth,
          (next) => {
            sector.beamwidth = next;
          },
          { unit: 'telecom.unit.deg' },
        ),
        remove,
      );
      sectorBox.append(line);
    });
    if (value.sectors.length < 3) {
      const add = el('button', 'telecom.map.addSector');
      add.type = 'button';
      add.onclick = () => {
        value.sectors.push({ azimuth: String((value.sectors.length * 120) % 360), beamwidth: '65' });
        renderPanel();
      };
      sectorBox.append(add);
    }
    form.append(sectorBox);
    const notes = el('label', undefined, undefined, 'telecom-field telecom-wide');
    const area = document.createElement('textarea');
    area.id = 'telecom-notes';
    area.dir = 'auto';
    area.rows = 2;
    area.value = value.notes;
    area.oninput = () => {
      value.notes = area.value;
    };
    notes.append(el('span', 'telecom.field.notes'), area);
    form.append(notes);
    const actions = el('div', undefined, undefined, 'telecom-actions');
    const save = el('button', 'telecom.map.save', undefined, 'analysis-primary');
    save.type = 'submit';
    const cancel = el('button', 'telecom.map.cancel');
    cancel.type = 'button';
    cancel.onclick = () => {
      draft = null;
      message = null;
      renderPanel();
    };
    actions.append(save, cancel);
    form.append(actions);
    form.onsubmit = (event) => {
      event.preventDefault();
      void saveDraft();
    };
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        draft = null;
        renderPanel();
      }
    });
    return form;
  }

  function selectTower(id: string | null, fly = false) {
    selectedId = id;
    draft = null;
    moving = false;
    confirmDelete = false;
    message = null;
    if (!panel.open) panel.open = true;
    drawTowers();
    renderPanel();
    const tower = selected();
    if (fly && tower) {
      const [x, y] = options.project(tower.longitude, tower.latitude);
      options.focus(x, options.groundAt(x, y) + tower.antennaHeightM, y, 260);
    }
  }
  function toggleOff(id: string) {
    if (off.has(id)) off.delete(id);
    else off.add(id);
    drawTowers();
    renderPanel();
  }

  /* ---------- pointer: pick, place, move, drag ---------- */
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const groundPoint = (ray: THREE.Ray) => {
    const hit = ray.intersectPlane(groundPlane, new THREE.Vector3());
    if (!hit) return null;
    const local = options.group.worldToLocal(hit);
    return [local.x, -local.z] as [number, number];
  };
  const towerAt = (ray: THREE.Raycaster) => {
    if (!showTowers) return null;
    const hit = ray.intersectObjects(towerGroup.children, true).find((item) => item.object.userData.towerId);
    return hit ? (towers.find((tower) => tower.id === hit.object.userData.towerId) ?? null) : null;
  };
  function handlePick(ray: THREE.Raycaster) {
    if (placing) {
      const point = groundPoint(ray.ray);
      if (!point) return true;
      placing = false;
      options.canvas.style.cursor = '';
      draft = draftOf(null, lonLat(...point));
      selectedId = null;
      message = null;
      if (!panel.open) panel.open = true;
      renderPanel();
      document.getElementById('telecom-name')?.focus();
      return true;
    }
    const tower = towerAt(ray);
    if (moving && !tower) {
      const current = selected(),
        point = groundPoint(ray.ray);
      if (current && point) {
        const [longitude, latitude] = lonLat(...point);
        moving = false;
        options.canvas.style.cursor = '';
        void patchTower(current, { longitude, latitude }, 'telecom.towers.moved');
      }
      return true;
    }
    if (!tower) return false;
    if (whatIf) {
      toggleOff(tower.id);
      return true;
    }
    selectTower(tower.id);
    return true;
  }
  let dragging: { tower: Tower; pointer: number; point: [number, number] | null } | null = null;
  const rayFrom = (event: PointerEvent) => {
    const rect = options.canvas.getBoundingClientRect(),
      ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, (-(event.clientY - rect.top) / rect.height) * 2 + 1),
      options.camera,
    );
    return ray;
  };
  const down = (event: PointerEvent) => {
    if (!moving || event.button !== 0) return;
    const current = selected();
    if (!current) return;
    const tower = towerAt(rayFrom(event));
    if (tower?.id !== current.id) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    options.canvas.setPointerCapture(event.pointerId);
    dragging = { tower: current, pointer: event.pointerId, point: null };
  };
  const move = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== dragging.pointer) return;
    const point = groundPoint(rayFrom(event).ray);
    if (!point) return;
    dragging.point = point;
    const group = towerGroup.children.find((child) => child.userData.towerId === dragging!.tower.id);
    if (group) {
      group.position.set(point[0], options.groundAt(point[0], point[1]), -point[1]);
      for (const wedge of wedgeGroup.children) {
        wedge.position.x = point[0];
        wedge.position.z = -point[1];
      }
      placeBadges();
      requestDraw();
    }
  };
  const up = (event: PointerEvent) => {
    if (!dragging || event.pointerId !== dragging.pointer) return;
    const { tower, point } = dragging;
    dragging = null;
    options.canvas.releasePointerCapture(event.pointerId);
    if (point) {
      const [longitude, latitude] = lonLat(...point);
      moving = false;
      options.canvas.style.cursor = '';
      void patchTower(tower, { longitude, latitude }, 'telecom.towers.moved');
    }
  };
  let hoverFrame = 0,
    hoverEvent: PointerEvent | null = null;
  const hover = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || showLabels || !showTowers || dragging || event.buttons) {
      if (tooltipFor) hideTooltip();
      return;
    }
    hoverEvent = event;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      const last = hoverEvent;
      if (!last) return;
      const tower = towerAt(rayFrom(last));
      if (tower) showTooltip(tower, last.clientX, last.clientY);
      else if (tooltipFor) hideTooltip();
    });
  };
  const leave = () => {
    hoverEvent = null;
    if (tooltipFor) hideTooltip();
  };
  options.canvas.addEventListener('pointerdown', down, { capture: true });
  options.canvas.addEventListener('pointermove', move);
  options.canvas.addEventListener('pointerup', up);
  options.canvas.addEventListener('pointermove', hover);
  options.canvas.addEventListener('pointerleave', leave);
  options.canvas.addEventListener('wheel', leave, { passive: true });
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || (!placing && !moving)) return;
    placing = false;
    moving = false;
    options.canvas.style.cursor = '';
    if (dragging) {
      dragging = null;
      drawTowers();
    }
    renderPanel();
  };
  document.addEventListener('keydown', keys);

  /* ---------- building card: the coverage line ---------- */
  /** The building's record ID when the map has it, else its external ID (people who cannot see building records). */
  function buildingCard(ids: { id: string; externalId: string }) {
    if (!ids.id && !ids.externalId) return null;
    const card = el('section', undefined, undefined, 'info-damage telecom-building');
    card.append(el('h3', 'telecom.map.buildingLine', undefined, 'info-section-title'));
    const line = el('p', undefined, undefined, 'telecom-building-line');
    line.append(el('span', 'telecom.map.loading'));
    card.append(line);
    card.append(el('small', 'telecom.estimateNote'));
    call<{ operators: string[]; levels: Record<OperatorChoice, Record<TechnologyChoice, LevelName>> }>(
      ids.id ? `/telecom/coverage/buildings/${encodeURIComponent(ids.id)}` : `/telecom/coverage/building?externalId=${encodeURIComponent(ids.externalId)}`,
    )
      .then((result) => {
        line.replaceChildren();
        if (!result.operators.length) {
          line.append(el('span', 'telecom.map.noOperatorCoverage'));
          return;
        }
        result.operators.forEach((operator, index) => {
          if (index) line.append(' · ');
          const name = el('strong');
          name.append(operatorText(operator));
          line.append(name, ': ');
          (['4G', '5G'] as Technology[]).forEach((technology, position) => {
            if (position) line.append(', ');
            const level = result.levels[operator]?.[technology] ?? 'none';
            if (level === 'none') line.append(el('span', 'telecom.map.noTech', { technology }));
            else line.append(techText(technology), ' ', el('span', LEVEL_LABEL[level]));
          });
        });
      })
      .catch(() => {
        card.remove();
      }); // not in the register (or no longer): no line rather than an error
    return card;
  }

  /* ---------- "Show tower labels" in the Layers panel ---------- */
  let layerToggle: HTMLLabelElement | null = null;
  {
    const fieldset = options.layersPanel?.querySelector('fieldset');
    if (fieldset) {
      // Styled like the layer switches next to it (their module class is copied from the first one).
      layerToggle = document.createElement('label');
      layerToggle.className = fieldset.querySelector('label')?.className ?? '';
      layerToggle.dataset.towerLabels = '';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = showLabels;
      input.onchange = () => setLabels(input.checked);
      labelSwitches.add(input);
      const swatch = document.createElement('i');
      swatch.style.background = 'var(--telecom-mast)';
      layerToggle.append(input, swatch, el('span', 'telecom.map.showLabels'));
      fieldset.append(layerToggle);
    }
  }

  /* ---------- theme and language ---------- */
  const stopTheme = onThemeChange(() => {
    palette = colors();
    repaintMaterials();
    paintOverlay();
    drawTowers();
    renderPanel();
  });
  const stopLanguage = subscribeLanguage(() => {
    tooltipFor = null;
    hideTooltip();
    renderPanel();
  });

  renderPanel();
  void loadTowers().catch(() => {
    message = { key: 'telecom.map.error', error: true };
    renderPanel();
  });

  return {
    panel,
    handlePick,
    buildingCard,
    placeBadges,
    /** ?focus=towers | tower:new | tower:<id> from the console. */
    focusParam(value: string) {
      panel.open = true;
      if (value === 'tower:new' && canEdit) {
        placing = true;
        options.canvas.style.cursor = 'crosshair';
        renderPanel();
        return;
      }
      if (value.startsWith('tower:')) {
        const id = value.slice(6);
        const go = () => {
          if (towers.some((tower) => tower.id === id)) selectTower(id, true);
        };
        if (towers.length) go();
        else void loadTowers().then(go);
      }
    },
    dispose() {
      abort.abort();
      stopTheme();
      stopLanguage();
      document.removeEventListener('keydown', keys);
      options.canvas.removeEventListener('pointerdown', down, { capture: true });
      options.canvas.removeEventListener('pointermove', move);
      options.canvas.removeEventListener('pointerup', up);
      options.canvas.removeEventListener('pointermove', hover);
      options.canvas.removeEventListener('pointerleave', leave);
      options.canvas.removeEventListener('wheel', leave);
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      layerToggle?.remove();
      tooltip.remove();
      clearDrops();
      for (const child of [...wedgeGroup.children]) (child as THREE.Mesh).geometry.dispose();
      overlay?.geometry.dispose();
      overlay?.material.dispose();
      texture?.dispose();
      [lattice, latticeDashed, bodyGeometry, cap, panelGeometry, omniGeometry].forEach((geometry) => geometry.dispose());
      pickMaterial.dispose();
      materials.forEach((value) => value.dispose());
      root.removeFromParent();
      badges.remove();
      panel.remove();
    },
  };
}
