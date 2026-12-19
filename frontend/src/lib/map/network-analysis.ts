/**
 * The 3D map's "Network analysis" panel and its layer: which nodes, segments and buildings lose service when parts of
 * a utility network are out of service (GET /networks/outage/current), or with parts the user breaks on the map
 * (POST /networks/outage/what-if; nothing is saved), and the critical segments (bridges) ranked by the buildings each
 * would cut off alone. The analysis runs on the API; this file draws it:
 *
 *  - served segments in the network's colour, with dashes flowing away from the sources (toward them in sewers);
 *  - segments and nodes cut off from every source (intact but unreachable) muted gray, no flow; only broken parts
 *    (damaged status or picked in a what-if) are red and dashed with a break mark (red is reserved for damage);
 *  - parts no source reaches even when nothing is broken (islands in the data) keep the plain network look;
 *  - buildings without service tinted violet; a damaged one keeps its damage colour and gets a violet rim instead;
 *  - source nodes as an ivory diamond (always, on the network layer);
 *  - what-if: hover a segment or node (tooltip: ID, type, length), click to break it, then Analyse or Reset;
 *  - the building panel gains a "Services" card for an affected building (lost network, linked node, cause).
 *
 * Colours come from the design tokens (networks.ts outageColors) and follow the theme. Everything for one network is
 * batched into a few merged / instanced meshes. Phones and the field app's embedded map get no flow animation and
 * no tubes. The embed gets a view-only "Service status" switch instead of the panel: current state, counts and
 * legend, no what-if, no source editing.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { attr, el, label, text } from '@/i18n/dom';
import { t, dataLabel, type MessageKey } from '@/i18n/translate';
import { formatNumber, isolate } from '@/i18n/format';
import { subscribeLanguage } from '@/i18n/state';
import { NETWORKS, UTILITY_TYPES, kindOf, onThemeChange, outageColors, type NetworkKind, type UtilityType } from './networks';
import type { mapSession } from './map-session';
import type { createUtilityModels } from './utility-models';

type Session = ReturnType<typeof mapSession>;
type Models = ReturnType<typeof createUtilityModels>;
type Part = { from: [number, number]; to: [number, number]; fromHeight: number; toHeight: number };
/** A database segment as drawn: its straight parts in map coordinates (x east, y north; heights in metres). */
export type AnalysisSegment = {
  id: string;
  utilityType: UtilityType;
  kind: NetworkKind;
  externalId: string | null;
  assetKind: string;
  fromNodeId: string | null;
  toNodeId: string | null;
  lengthM: number;
  parts: Part[];
};
export type AnalysisNode = {
  id: string;
  utilityType: UtilityType;
  kind: NetworkKind;
  externalId: string | null;
  nodeKind: string;
  point: [number, number];
  level: number;
  isSource: boolean;
};
type Result = {
  utilityType: UtilityType;
  mode: 'current' | 'whatIf';
  sourceMode: 'sources' | 'assumedLargest';
  sources: number;
  sampleData: boolean;
  flowsToSource: boolean;
  counts: {
    cutOffNodes: number;
    buildingsWithoutService: number;
    buildingsNotCovered: number;
    kmWithoutService: number;
    brokenSegments: number;
    brokenNodes: number;
    buildingsLinked: number;
    kmTotal: number;
  };
  brokenSegmentIds: string[];
  brokenNodeIds: string[];
  cutOffNodeIds: string[];
  cutOffSegmentIds: string[];
  uncoveredSegmentIds: string[];
  reversedSegmentIds: string[];
  affectedBuildings: {
    id: string;
    externalId: string | null;
    nodeId: string;
    nodeExternalId: string | null;
    causes: { segmentIds: string[]; nodeIds: string[] };
  }[];
  tookMs: number;
};
type Critical = { rank: number; segmentId: string; externalId: string | null; lengthM: number; cutOffNodes: number; buildingsCutOff: number };
type Options = {
  ui: HTMLElement;
  group: THREE.Object3D;
  session: Session;
  models: Models;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  segments: AnalysisSegment[];
  nodes: AnalysisNode[];
  sampleData: boolean;
  embedded: boolean;
  requestDraw: () => void;
  focus: (x: number, y: number, z: number, distance: number) => void;
  /**
   * These buildings' footprints (by city asset ID or external ID) as two merged geometries: `tint`, an extrusion
   * over the undamaged ones, and `rim`, a band around the roof edge of the damaged ones (so their damage colour
   * stays visible). Null parts when none is on the map.
   */
  footprints: (buildings: { id: string; externalId: string | null }[]) => { tint: THREE.BufferGeometry | null; rim: THREE.BufferGeometry | null };
  setFaded: (faded: boolean) => void;
  /** The analysis changed which buildings are affected (re-open the building panel if it shows one). */
  onAffectedChange: () => void;
};

const TYPE_LABEL: Record<UtilityType, MessageKey> = {
  WATER: 'map.analysis.type.WATER',
  WASTEWATER: 'map.analysis.type.WASTEWATER',
  STORMWATER: 'map.analysis.type.STORMWATER',
  ELECTRICITY: 'map.analysis.type.ELECTRICITY',
  TELECOMMUNICATIONS: 'map.analysis.type.TELECOMMUNICATIONS',
};
const LIFT = 0.18; // overlay lines sit just above the modelled pipes and wires
const up = new THREE.Vector3(0, 1, 0);

export function mountNetworkAnalysis(options: Options) {
  const { ui, session, models, requestDraw } = options;
  const phone = options.embedded || window.matchMedia('(pointer: coarse)').matches;
  const segments = new Map(options.segments.map((segment) => [segment.id, segment]));
  const nodes = new Map(options.nodes.map((node) => [node.id, node]));
  const present = UTILITY_TYPES.filter((type) => options.segments.some((segment) => segment.utilityType === type));
  const root = new THREE.Group();
  root.name = 'network-analysis';
  options.group.add(root);
  const layer = new THREE.Group();
  root.add(layer);
  const disposables: { dispose: () => void }[] = [];
  /** Removes a group's children and frees their geometry and materials (except shared ones). */
  const disposeChildren = (group: THREE.Object3D, keepMaterials: Set<THREE.Material> = new Set()) => {
    for (const child of [...group.children]) {
      group.remove(child);
      const object = child as THREE.Mesh;
      if (object instanceof THREE.InstancedMesh) object.dispose();
      object.geometry?.dispose();
      for (const value of Array.isArray(object.material) ? object.material : [object.material])
        if (value && !keepMaterials.has(value)) {
          value.dispose();
          overlayMaterials.delete(value);
        }
    }
  };
  const keep = <T extends { dispose: () => void }>(value: T) => {
    disposables.push(value);
    return value;
  };
  let xray = false;
  const overlayMaterials = new Set<THREE.Material>();
  const material = <T extends THREE.Material>(value: T) => {
    overlayMaterials.add(value);
    value.depthTest = !xray;
    value.depthWrite = !xray;
    return value;
  };

  let colors = outageColors();
  /* ---------- source markers: always on the network layer ---------- */
  const sourceGroup = new THREE.Group();
  sourceGroup.name = 'network-sources';
  root.add(sourceGroup);
  const sourceMaterial = keep(
    material(new THREE.MeshStandardMaterial({ color: colors.source, emissive: colors.source, emissiveIntensity: 0.35, roughness: 0.5 })),
  );
  const sourceGeometry = keep(new THREE.OctahedronGeometry(1.1, 0));
  const drawSources = () => {
    for (const child of [...sourceGroup.children]) {
      sourceGroup.remove(child);
      (child as THREE.InstancedMesh).dispose();
    }
    const byKind = new Map<NetworkKind, AnalysisNode[]>();
    for (const node of nodes.values())
      if (node.isSource) {
        const list = byKind.get(node.kind) ?? [];
        list.push(node);
        byKind.set(node.kind, list);
      }
    const geometry = sourceGeometry,
      value = sourceMaterial;
    for (const [kind, list] of byKind) {
      const mesh = new THREE.InstancedMesh(geometry, value, list.length);
      mesh.name = `${kind}-sources`;
      mesh.userData.kind = kind;
      const matrix = new THREE.Matrix4();
      list.forEach((node, index) =>
        mesh.setMatrixAt(
          index,
          matrix.compose(new THREE.Vector3(node.point[0], Math.max(node.level, 0) + 2.2, -node.point[1]), new THREE.Quaternion(), new THREE.Vector3(1, 1.4, 1)),
        ),
      );
      sourceGroup.add(mesh);
    }
  };
  drawSources();
  const syncSourceVisibility = () => {
    for (const child of sourceGroup.children) child.visible = models.layers.get(child.userData.kind as NetworkKind)?.visible !== false;
  };

  /* ---------- the panel ---------- */
  const panel = document.createElement('details');
  panel.id = 'analysis-panel';
  const summary = el('summary', 'map.analysis.title');
  panel.append(summary);
  const intro = el('p', 'map.analysis.intro');
  const sample = el('p', 'map.analysis.simulated', undefined, 'utility-warning');
  sample.setAttribute('role', 'note');
  sample.hidden = !options.sampleData;
  const typeGroup = el('div', undefined, undefined, 'network-filter');
  typeGroup.setAttribute('role', 'radiogroup');
  attr(typeGroup, 'aria-label', 'map.analysis.network');
  const modeGroup = el('div', undefined, undefined, 'network-filter analysis-modes');
  modeGroup.setAttribute('role', 'radiogroup');
  attr(modeGroup, 'aria-label', 'map.analysis.mode');
  const status = el('p', undefined, undefined, 'analysis-status');
  status.setAttribute('role', 'status');
  const counts = el('dl', undefined, undefined, 'analysis-counts');
  const sourceNote = el('p', 'map.analysis.noSources', undefined, 'utility-warning');
  sourceNote.hidden = true;
  const whatIfBox = el('div', undefined, undefined, 'analysis-whatif');
  const picked = el('p', undefined, undefined, 'analysis-picked');
  const analyseButton = el('button', 'map.analysis.analyse');
  analyseButton.type = 'button';
  analyseButton.className = 'analysis-primary';
  const resetButton = el('button', 'map.analysis.reset');
  resetButton.type = 'button';
  const includeCurrent = toggle('map.analysis.includeCurrent', true);
  whatIfBox.append(el('p', 'map.analysis.whatIfHint'), picked, includeCurrent.row, analyseButton, resetButton);
  const criticalBox = document.createElement('details');
  criticalBox.className = 'analysis-critical';
  const criticalList = el('ol', undefined, undefined, 'analysis-critical-list');
  criticalBox.append(el('summary', 'map.analysis.critical'), el('p', 'map.analysis.criticalHint'), criticalList);
  const xrayToggle = toggle('map.analysis.xray', false),
    flowToggle = toggle('map.analysis.flow', !phone);
  flowToggle.input.disabled = phone;
  const legend = el('ul', undefined, undefined, 'analysis-legend');
  const sourcesBox = el('div', undefined, undefined, 'analysis-sources');
  sourcesBox.append(el('p', 'map.analysis.sourcesHint'));
  const coverageNote = el('p', undefined, undefined, 'analysis-coverage');
  coverageNote.hidden = true;
  /** Whether the analysis is shown: the panel is open (console) or the Service status switch is on (embed). */
  let isOpen = () => panel.open;
  if (options.embedded) {
    // The field app's map: one switch that colours the current state, with the network chips, counts and legend.
    const box = el('section', undefined, undefined, 'service-status');
    box.id = 'service-status';
    const toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className = 'service-status-switch';
    toggleButton.setAttribute('role', 'switch');
    toggleButton.setAttribute('aria-checked', 'false');
    const knob = el('i', undefined, undefined, 'service-status-knob');
    knob.setAttribute('aria-hidden', 'true');
    toggleButton.append(knob, el('span', 'map.analysis.serviceStatus'));
    const body = el('div', undefined, undefined, 'service-status-body');
    body.id = 'service-status-body';
    body.hidden = true;
    toggleButton.setAttribute('aria-controls', body.id);
    text(sample, 'map.analysis.simulatedShort');
    body.append(typeGroup, status, counts, coverageNote, sample, legend);
    box.append(toggleButton, body);
    ui.append(box);
    let on = false;
    isOpen = () => on;
    toggleButton.onclick = () => {
      on = !on;
      toggleButton.setAttribute('aria-checked', String(on));
      body.hidden = !on;
      onToggle();
    };
  } else {
    panel.append(
      intro,
      sample,
      el('strong', 'map.analysis.network', undefined, 'analysis-label'),
      typeGroup,
      el('strong', 'map.analysis.mode', undefined, 'analysis-label'),
      modeGroup,
      status,
      counts,
      coverageNote,
      sourceNote,
      whatIfBox,
      sourcesBox,
      criticalBox,
      xrayToggle.row,
      flowToggle.row,
      legend,
    );
    ui.append(panel);
  }

  function toggle(key: MessageKey, checked: boolean) {
    const row = el('label', undefined, undefined, 'network-toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.checked = checked;
    row.append(input, el('span', key));
    return { row, input };
  }

  let type: UtilityType = present[0] ?? 'WATER';
  type Mode = 'current' | 'whatIf' | 'sources';
  let mode: Mode = 'current';
  const canMarkSources = !options.embedded && (session.can('networks.edit') || session.can('settings.manage'));
  const modes: Mode[] = options.embedded ? ['current'] : canMarkSources ? ['current', 'whatIf', 'sources'] : ['current', 'whatIf'];
  const chip = (group: HTMLElement, key: MessageKey, pressed: () => boolean, onClick: () => void, swatch?: string) => {
    const button = el('button', undefined, undefined, 'network-chip');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    if (swatch) {
      const dot = el('i', undefined, undefined, 'network-swatch');
      dot.style.background = swatch;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot);
    }
    button.append(el('span', key));
    button.onclick = onClick;
    group.append(button);
    return () => button.setAttribute('aria-checked', String(pressed()));
  };
  const syncs = [
    ...present.map((value) =>
      chip(
        typeGroup,
        TYPE_LABEL[value],
        () => type === value,
        () => {
          if (type === value) return;
          type = value;
          breaks.clear();
          refresh();
        },
        NETWORKS[kindOf(value)].color,
      ),
    ),
    ...modes.map((value) =>
      chip(
        modeGroup,
        `map.analysis.modes.${value}` as MessageKey,
        () => mode === value,
        () => {
          if (mode === value) return;
          mode = value;
          if (value !== 'whatIf') breaks.clear();
          refresh();
        },
      ),
    ),
  ];

  /* ---------- state ---------- */
  const breaks = new Map<string, 'segment' | 'node'>();
  let result: Result | null = null,
    critical: Critical[] | null = null,
    loading = 0,
    highlighted: string | null = null;
  const affected = new Map<string, Result['affectedBuildings'][number]>();
  const abort = new AbortController();

  const call = async <T>(path: string, init?: { method: string; body?: unknown }): Promise<T> => {
    const response = await session.fetch(path, abort.signal, init);
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { message?: string | string[] };
        if (body.message) message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
      } catch {
        /* no body */
      }
      throw new Error(message);
    }
    return response.json() as Promise<T>;
  };
  async function analyse() {
    const run = ++loading;
    text(status, 'map.analysis.loading');
    panel.dataset.busy = 'true';
    try {
      const value =
        mode === 'whatIf' && (breaks.size || !includeCurrent.input.checked)
          ? await call<Result>('/networks/outage/what-if', {
              method: 'POST',
              body: {
                type,
                segmentIds: [...breaks].filter(([, kind]) => kind === 'segment').map(([id]) => id),
                nodeIds: [...breaks].filter(([, kind]) => kind === 'node').map(([id]) => id),
                includeCurrent: includeCurrent.input.checked,
              },
            })
          : await call<Result>(`/networks/outage/current?type=${type}`);
      if (run !== loading) return;
      result = value;
      affected.clear();
      for (const building of value.affectedBuildings) affected.set(building.id, building);
      text(status, value.mode === 'whatIf' ? 'map.analysis.resultWhatIf' : 'map.analysis.resultCurrent', { ms: formatNumber(value.tookMs) });
      draw();
      options.onAffectedChange();
    } catch (error) {
      if (run === loading && !abort.signal.aborted) {
        status.dataset.error = 'true';
        status.textContent = t('map.analysis.failed', { detail: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (run === loading) {
        delete panel.dataset.busy;
      }
    }
  }
  async function loadCritical() {
    criticalList.replaceChildren(el('li', 'map.analysis.loading'));
    try {
      const value = await call<{ segments: Critical[]; total: number }>(`/networks/outage/critical?type=${type}&limit=15`);
      critical = value.segments;
      renderCritical();
    } catch (error) {
      if (!abort.signal.aborted)
        criticalList.replaceChildren(el('li', 'map.analysis.failed', { detail: error instanceof Error ? error.message : String(error) }));
    }
  }
  function renderCritical() {
    criticalList.replaceChildren();
    if (!critical?.length) {
      criticalList.append(el('li', 'map.analysis.criticalNone'));
      return;
    }
    for (const item of critical) {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'analysis-critical-item';
      const head = el('span', undefined, undefined, 'analysis-critical-head');
      const rank = el('bdi', undefined, undefined, 'analysis-rank');
      rank.textContent = formatNumber(item.rank);
      const id = el('bdi', undefined, undefined, 'analysis-id');
      id.dir = 'ltr';
      id.textContent = shortId(item.externalId ?? item.segmentId);
      head.append(rank, id);
      button.append(
        head,
        el(
          'span',
          'map.analysis.criticalCount',
          { buildings: formatNumber(item.buildingsCutOff), nodes: formatNumber(item.cutOffNodes), length: formatNumber(Math.round(item.lengthM)) },
          'analysis-critical-count',
        ),
      );
      button.onclick = () => {
        flyTo(item.segmentId);
        mode = 'whatIf';
        breaks.clear();
        breaks.set(item.segmentId, 'segment');
        highlighted = item.segmentId;
        refresh(false);
        void analyse();
      };
      row.append(button);
      criticalList.append(row);
    }
  }
  function flyTo(segmentId: string) {
    const segment = segments.get(segmentId);
    if (!segment?.parts.length) return;
    const part = segment.parts[Math.floor(segment.parts.length / 2)];
    options.focus((part.from[0] + part.to[0]) / 2, (part.fromHeight + part.toHeight) / 2, (part.from[1] + part.to[1]) / 2, 90);
  }

  /** Re-renders the panel's controls; `run` analyses the current state again. */
  function refresh(run = true) {
    for (const sync of syncs) sync();
    whatIfBox.hidden = mode !== 'whatIf';
    sourcesBox.hidden = mode !== 'sources';
    criticalBox.hidden = mode === 'sources';
    renderPicked();
    if (run) {
      critical = null;
      result = null;
      affected.clear();
      clearBuildings();
      void analyse();
      if (criticalBox.open) void loadCritical();
    } else draw();
  }
  function renderPicked() {
    const segmentsPicked = [...breaks.values()].filter((kind) => kind === 'segment').length,
      nodesPicked = breaks.size - segmentsPicked;
    text(picked, 'map.analysis.picked', { segments: formatNumber(segmentsPicked), nodes: formatNumber(nodesPicked) });
    resetButton.disabled = !breaks.size;
  }
  analyseButton.onclick = () => void analyse();
  resetButton.onclick = () => {
    breaks.clear();
    highlighted = null;
    renderPicked();
    void analyse();
  };
  includeCurrent.input.onchange = () => void analyse();
  criticalBox.addEventListener('toggle', () => {
    if (criticalBox.open && !critical) void loadCritical();
  });
  xrayToggle.input.onchange = () => {
    models.setXray(xrayToggle.input.checked);
    models.setTint(xrayToggle.input.checked);
    requestDraw();
  };
  flowToggle.input.onchange = () => {
    draw();
  };

  /* ---------- drawing ---------- */
  const lineGeometry = (list: AnalysisSegment[], reversed: Set<string>) => {
    const vertices: number[] = [];
    for (const segment of list) {
      const parts = reversed.has(segment.id)
        ? [...segment.parts].reverse().map((part) => ({ from: part.to, to: part.from, fromHeight: part.toHeight, toHeight: part.fromHeight }))
        : segment.parts;
      for (const part of parts) vertices.push(part.from[0], part.fromHeight + LIFT, -part.from[1], part.to[0], part.toHeight + LIFT, -part.to[1]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    return geometry;
  };
  const tubes = (list: AnalysisSegment[], color: string, radius: number) => {
    const parts = list.flatMap((segment) => segment.parts);
    if (!parts.length) return null;
    const mesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1, 1, 1, 6),
      material(new THREE.MeshStandardMaterial({ color, roughness: 0.6, emissive: color, emissiveIntensity: 0.25 })),
      parts.length,
    );
    const matrix = new THREE.Matrix4(),
      direction = new THREE.Vector3(),
      rotation = new THREE.Quaternion();
    parts.forEach((part, index) => {
      direction.set(part.to[0] - part.from[0], part.toHeight - part.fromHeight, -(part.to[1] - part.from[1]));
      const length = direction.length() || 0.01;
      rotation.setFromUnitVectors(up, direction.normalize());
      mesh.setMatrixAt(
        index,
        matrix.compose(
          new THREE.Vector3((part.from[0] + part.to[0]) / 2, (part.fromHeight + part.toHeight) / 2 + LIFT, -(part.from[1] + part.to[1]) / 2),
          rotation,
          new THREE.Vector3(radius, length, radius),
        ),
      );
    });
    mesh.frustumCulled = false;
    return mesh;
  };
  const beads = (list: AnalysisNode[], color: string, size: number) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(size, 8, 6),
      material(new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.3 })),
      list.length,
    );
    const matrix = new THREE.Matrix4();
    list.forEach((node, index) => mesh.setMatrixAt(index, matrix.makeTranslation(node.point[0], node.level + LIFT, -node.point[1])));
    mesh.frustumCulled = false;
    return mesh;
  };
  /** A small red "×" at the middle of each broken segment. */
  const breakMarks = (list: AnalysisSegment[]) => {
    const middles = list.map((segment) => segment.parts[Math.floor(segment.parts.length / 2)]).filter(Boolean);
    if (!middles.length) return null;
    const a = new THREE.BoxGeometry(2.4, 0.28, 0.28),
      b = new THREE.BoxGeometry(2.4, 0.28, 0.28);
    a.rotateY(Math.PI / 4);
    b.rotateY(-Math.PI / 4);
    const cross = mergeGeometries([a, b])!;
    a.dispose();
    b.dispose();
    const mesh = new THREE.InstancedMesh(cross, material(new THREE.MeshBasicMaterial({ color: colors.broken })), middles.length);
    const matrix = new THREE.Matrix4();
    middles.forEach((part, index) =>
      mesh.setMatrixAt(
        index,
        matrix.makeTranslation((part.from[0] + part.to[0]) / 2, (part.fromHeight + part.toHeight) / 2 + LIFT + 0.9, -(part.from[1] + part.to[1]) / 2),
      ),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 25;
    return mesh;
  };
  let flowMaterial: THREE.LineDashedMaterial | null = null,
    buildingMesh: THREE.Mesh | null = null,
    buildingsFor: Result | null = null;
  /** The violet building tint and rims, built once per result (re-extruding thousands of footprints on every click would stall). */
  const buildingGroup = new THREE.Group();
  root.add(buildingGroup);
  /** Dashes that move: LineDashedMaterial has no offset in this three.js, so the line distance is shifted in the shader. */
  const flowOffset = { value: 0 };
  const movingDashes = (value: THREE.LineDashedMaterial) => {
    value.onBeforeCompile = (shader) => {
      shader.uniforms.dashOffset = flowOffset;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', `uniform float dashOffset;${'\n'}void main() {`)
        .replace('vLineDistance = scale * lineDistance;', 'vLineDistance = scale * lineDistance - dashOffset;');
    };
    value.customProgramCacheKey = () => 'network-flow';
    return value;
  };
  function clearLayer() {
    disposeChildren(layer);
    flowMaterial = null;
    buildingGroup.visible = false;
  }
  function clearBuildings() {
    disposeChildren(buildingGroup);
    buildingMesh = null;
    buildingsFor = null;
  }
  /** The buildings without service: undamaged ones tinted violet, damaged ones ringed in violet over their damage colour. */
  function drawBuildings(value: Result) {
    clearBuildings();
    buildingsFor = value;
    const { tint, rim } = options.footprints(value.affectedBuildings);
    if (tint) {
      buildingMesh = new THREE.Mesh(
        tint,
        material(
          new THREE.MeshStandardMaterial({
            color: colors.noService,
            transparent: true,
            opacity: 0.82,
            roughness: 0.85,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
          }),
        ),
      );
      (buildingMesh.material as THREE.Material).depthTest = true;
      buildingMesh.renderOrder = 5;
      buildingGroup.add(buildingMesh);
    }
    if (rim) {
      const mesh = new THREE.Mesh(
        rim,
        material(
          new THREE.MeshBasicMaterial({
            color: colors.noService,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3,
          }),
        ),
      );
      (mesh.material as THREE.Material).depthTest = true;
      mesh.renderOrder = 6;
      buildingGroup.add(mesh);
    }
  }
  function draw() {
    clearLayer();
    if (!isOpen() || !result || result.utilityType !== type) {
      stopFlow();
      requestDraw();
      return;
    }
    const kind = kindOf(type),
      color = NETWORKS[kind].color;
    const broken = new Set([...result.brokenSegmentIds, ...[...breaks].filter(([, value]) => value === 'segment').map(([id]) => id)]);
    const cut = new Set(result.cutOffSegmentIds),
      reversed = new Set(result.reversedSegmentIds),
      uncovered = new Set(result.uncoveredSegmentIds ?? []);
    const all = options.segments.filter((segment) => segment.utilityType === type);
    // Islands that no source reaches in the data keep the network layer's own look: no overlay, no flow.
    const served = all.filter((segment) => !broken.has(segment.id) && !cut.has(segment.id) && !uncovered.has(segment.id));
    // Served: the network colour, dashes moving away from the sources (toward them in drainage networks).
    // Without source nodes the BFS starts from an arbitrary node of each part: no direction to show, so no flow.
    const flowOn = flowToggle.input.checked && !phone && result.sourceMode === 'sources';
    flowMaterial = material(
      movingDashes(new THREE.LineDashedMaterial({ color, dashSize: flowOn ? 2.2 : 1, gapSize: flowOn ? 1.4 : 0, transparent: true, opacity: 0.95 })),
    );
    const servedLines = new THREE.LineSegments(lineGeometry(served, reversed), flowMaterial);
    servedLines.computeLineDistances();
    servedLines.renderOrder = 21;
    layer.add(servedLines);
    // Cut off (intact, but no path to a source): muted gray tubes (lines on phones) and gray beads, no flow.
    const cutList = all.filter((segment) => cut.has(segment.id));
    if (phone) {
      const lines = new THREE.LineSegments(lineGeometry(cutList, new Set()), material(new THREE.LineBasicMaterial({ color: colors.cutOff })));
      lines.renderOrder = 22;
      layer.add(lines);
    } else {
      const mesh = tubes(cutList, colors.cutOff, 0.32);
      if (mesh) {
        mesh.renderOrder = 22;
        layer.add(mesh);
      }
    }
    const cutNodes = result.cutOffNodeIds.map((id) => nodes.get(id)).filter((node): node is AnalysisNode => Boolean(node));
    const cutBeads = beads(cutNodes, colors.cutOff, 0.55);
    if (cutBeads) {
      cutBeads.renderOrder = 22;
      layer.add(cutBeads);
    }
    // Broken (damaged status or picked): the damage red, dashed, with a break mark; broken nodes as larger beads.
    const brokenList = all.filter((segment) => broken.has(segment.id));
    const dashed = new THREE.LineSegments(
      lineGeometry(brokenList, new Set()),
      material(new THREE.LineDashedMaterial({ color: colors.broken, dashSize: 0.8, gapSize: 0.6 })),
    );
    dashed.computeLineDistances();
    dashed.renderOrder = 23;
    layer.add(dashed);
    const marks = breakMarks(brokenList);
    if (marks) layer.add(marks);
    const brokenNodes = [...new Set([...result.brokenNodeIds, ...[...breaks].filter(([, value]) => value === 'node').map(([id]) => id)])]
      .map((id) => nodes.get(id))
      .filter((node): node is AnalysisNode => Boolean(node));
    const brokenBeads = beads(brokenNodes, colors.broken, 0.95);
    if (brokenBeads) {
      brokenBeads.renderOrder = 23;
      layer.add(brokenBeads);
    }
    // Highlight (a critical segment from the list).
    if (highlighted && segments.get(highlighted)) {
      const mesh = tubes([segments.get(highlighted)!], colors.hover, 0.5);
      if (mesh) {
        mesh.renderOrder = 24;
        layer.add(mesh);
      }
    }
    // Buildings without service: violet (a rim on damaged ones).
    if (buildingsFor !== result) drawBuildings(result);
    buildingGroup.visible = true;
    renderCounts();
    if (flowOn) startFlow();
    else stopFlow();
    requestDraw();
  }
  function renderCounts() {
    counts.replaceChildren();
    if (!result) return;
    const row = (key: MessageKey, value: string, tone?: string) => {
      const item = document.createElement('div');
      if (tone) item.dataset.tone = tone;
      const term = el('dt', key);
      const data = document.createElement('dd');
      const number = document.createElement('bdi');
      number.textContent = value;
      data.append(number);
      item.append(term, data);
      counts.append(item);
    };
    row('map.analysis.count.nodes', formatNumber(result.counts.cutOffNodes), result.counts.cutOffNodes ? 'cut-off' : undefined);
    row('map.analysis.count.buildings', formatNumber(result.counts.buildingsWithoutService), result.counts.buildingsWithoutService ? 'no-service' : undefined);
    row('map.analysis.count.km', t('map.analysis.km', { value: formatNumber(result.counts.kmWithoutService, { maximumFractionDigits: 1 }) }));
    const notCovered = result.counts.buildingsNotCovered ?? 0;
    coverageNote.hidden = !notCovered;
    if (notCovered) text(coverageNote, 'map.analysis.notCovered', { count: formatNumber(notCovered) });
    sourceNote.hidden = result.sourceMode !== 'assumedLargest';
    flowToggle.input.disabled = phone || result.sourceMode !== 'sources';
    sample.hidden = !result.sampleData;
  }

  /* ---------- flow animation (desktop only, while the panel is open and the tab visible) ---------- */
  let flowFrame = 0,
    last = 0;
  const tick = (now: number) => {
    flowFrame = requestAnimationFrame(tick);
    if (document.hidden || !flowMaterial) return;
    const delta = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    flowOffset.value += delta * 3.2;
    requestDraw();
  };
  function startFlow() {
    if (!flowFrame && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      last = 0;
      flowFrame = requestAnimationFrame(tick);
    }
  }
  function stopFlow() {
    if (flowFrame) cancelAnimationFrame(flowFrame);
    flowFrame = 0;
  }

  /* ---------- legend ---------- */
  function renderLegend() {
    legend.replaceChildren();
    const item = (key: MessageKey, swatch: string, shape: string) => {
      const row = document.createElement('li');
      const mark = el('i', undefined, undefined, `analysis-swatch ${shape}`);
      mark.style.setProperty('--swatch', swatch);
      mark.setAttribute('aria-hidden', 'true');
      row.append(mark, el('span', key));
      legend.append(row);
    };
    item(phone ? 'map.analysis.legend.servedStill' : 'map.analysis.legend.served', `var(--network-${kindOf(type)})`, 'is-line');
    item('map.analysis.legend.cut', 'var(--network-cut-off)', 'is-line');
    item('map.analysis.legend.broken', 'var(--network-broken)', 'is-dashed');
    item('map.analysis.legend.buildings', 'var(--network-no-service)', 'is-block');
    item('map.analysis.legend.damagedBuildings', 'var(--network-no-service)', 'is-ring');
    item('map.analysis.legend.source', 'var(--network-source)', 'is-diamond');
  }

  /* ---------- picking on the map (what-if and source marks) ---------- */
  const tooltip = el('div', undefined, undefined, 'analysis-tooltip');
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  ui.append(tooltip);
  const hoverMaterial = keep(material(new THREE.MeshBasicMaterial({ color: colors.hover, transparent: true, opacity: 0.9 })));
  const hoverGroup = new THREE.Group();
  root.add(hoverGroup);
  const partOf = (item: { id: string } | undefined) => {
    if (!item) return null;
    if ('from' in item) {
      const segment = segments.get(String(item.id).split(':')[0]);
      return segment ? { kind: 'segment' as const, segment } : null;
    }
    const node = nodes.get(String(item.id));
    return node ? { kind: 'node' as const, node } : null;
  };
  const ray = new THREE.Raycaster();
  const rayAt = (x: number, y: number) => {
    const rect = options.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, (-(y - rect.top) / rect.height) * 2 + 1), options.camera);
    return ray;
  };
  const pickable = () => !options.embedded && isOpen() && (mode === 'whatIf' || mode === 'sources');
  let hoverFrame = 0,
    hoverAt: { x: number; y: number } | null = null,
    hovered: string | null = null;
  const hover = (event: PointerEvent) => {
    if (!pickable() || event.pointerType === 'touch') {
      if (hovered) clearHover();
      return;
    }
    hoverAt = { x: event.clientX, y: event.clientY };
    if (!hoverFrame) hoverFrame = requestAnimationFrame(runHover);
  };
  function clearHover() {
    hovered = null;
    disposeChildren(hoverGroup, new Set([hoverMaterial]));
    tooltip.hidden = true;
    options.canvas.style.cursor = '';
    requestDraw();
  }
  function runHover() {
    hoverFrame = 0;
    if (!hoverAt) return;
    const found = partOf(models.pick(rayAt(hoverAt.x, hoverAt.y)) as { id: string } | undefined);
    const own =
      found && (found.kind === 'segment' ? found.segment.utilityType : found.node.utilityType) === type && (mode === 'whatIf' || found.kind === 'node');
    if (!found || !own) {
      if (hovered) clearHover();
      return;
    }
    const id = found.kind === 'segment' ? found.segment.id : found.node.id;
    tooltip.replaceChildren();
    const title = el('strong', found.kind === 'segment' ? 'map.analysis.tip.segment' : 'map.analysis.tip.node');
    const code = document.createElement('bdi');
    code.dir = 'ltr';
    code.className = 'analysis-id';
    code.textContent = shortId((found.kind === 'segment' ? found.segment.externalId : found.node.externalId) ?? id);
    const kindLine = el('span', undefined, undefined, 'analysis-tip-line');
    kindLine.textContent = found.kind === 'segment' ? dataLabel('admin.enum', found.segment.assetKind) : dataLabel('admin.enum', found.node.nodeKind);
    tooltip.append(title, code, kindLine);
    if (found.kind === 'segment')
      tooltip.append(el('span', 'map.analysis.tip.length', { value: formatNumber(Math.round(found.segment.lengthM)) }, 'analysis-tip-line'));
    if (found.kind === 'node' && found.node.isSource) tooltip.append(el('span', 'map.analysis.tip.source', undefined, 'analysis-tip-line'));
    tooltip.append(
      el(
        'span',
        mode === 'sources'
          ? found.kind === 'node' && found.node.isSource
            ? 'map.analysis.tip.unmark'
            : 'map.analysis.tip.mark'
          : breaks.has(id)
            ? 'map.analysis.tip.restore'
            : 'map.analysis.tip.break',
        undefined,
        'analysis-tip-action',
      ),
    );
    // Follows the pointer (screen coordinates, so physical offsets); flipped near the right and bottom edges.
    const flipX = hoverAt.x + 260 > window.innerWidth,
      flipY = hoverAt.y + 140 > window.innerHeight;
    tooltip.style.translate = `${flipX ? 'calc(-100% - 28px)' : '0'} ${flipY ? 'calc(-100% - 28px)' : '0'}`;
    tooltip.style.left = `${hoverAt.x + 14}px`;
    tooltip.style.top = `${hoverAt.y + 14}px`;
    tooltip.hidden = false;
    options.canvas.style.cursor = 'pointer';
    if (hovered === id) return;
    hovered = id;
    disposeChildren(hoverGroup, new Set([hoverMaterial]));
    if (found.kind === 'segment') {
      const mesh = tubes([found.segment], colors.hover, 0.42);
      if (mesh) {
        (mesh.material as THREE.Material).dispose();
        (mesh as THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>).material = hoverMaterial;
        mesh.renderOrder = 26;
        hoverGroup.add(mesh);
      }
    } else {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), hoverMaterial);
      mesh.position.set(found.node.point[0], found.node.level + LIFT, -found.node.point[1]);
      mesh.renderOrder = 26;
      hoverGroup.add(mesh);
    }
    requestDraw();
  }
  options.canvas.addEventListener('pointermove', hover);
  const leave = () => {
    if (hovered) clearHover();
  };
  options.canvas.addEventListener('pointerleave', leave);

  async function markSource(node: AnalysisNode) {
    const source = !node.isSource;
    text(status, 'map.analysis.loading');
    try {
      await call(`/networks/outage/sources/${node.id}`, { method: 'PUT', body: { source } });
      node.isSource = source;
      drawSources();
      syncSourceVisibility();
      text(status, source ? 'map.analysis.sourceMarked' : 'map.analysis.sourceUnmarked');
      void analyse();
      if (criticalBox.open) void loadCritical();
      else critical = null;
    } catch (error) {
      status.textContent = t('map.analysis.failed', { detail: error instanceof Error ? error.message : String(error) });
    }
  }

  /* ---------- open / close, language ---------- */
  const onToggle = () => {
    if (isOpen()) {
      options.setFaded(xrayToggle.input.checked);
      renderLegend();
      if (!result || result.utilityType !== type) refresh();
      else draw();
    } else {
      stopFlow();
      clearHover();
      clearLayer();
      options.setFaded(false);
      options.onAffectedChange();
      requestDraw();
    }
  };
  panel.addEventListener('toggle', onToggle);
  xrayToggle.input.addEventListener('change', () => {
    xray = xrayToggle.input.checked;
    for (const value of overlayMaterials) {
      value.depthTest = !xray || value === buildingMesh?.material;
      value.depthWrite = !xray;
      value.needsUpdate = true;
    }
    options.setFaded(xray);
  });
  const stopLanguage = subscribeLanguage(() => {
    renderLegend();
    renderPicked();
    renderCounts();
    if (critical) renderCritical();
  });
  // Light / dark: the tokens change, so the materials are recoloured and the result redrawn.
  const stopTheme = onThemeChange(() => {
    colors = outageColors();
    sourceMaterial.color.set(colors.source);
    sourceMaterial.emissive.set(colors.source);
    hoverMaterial.color.set(colors.hover);
    if (result && isOpen()) drawBuildings(result);
    draw();
  });
  refresh(false);
  renderLegend();

  return {
    panel,
    /** Called before the map's own building pick: in what-if and source mode a click on a network part is ours. */
    handlePick(pickRay: THREE.Raycaster) {
      if (!pickable()) return false;
      const found = partOf(models.pick(pickRay) as { id: string } | undefined);
      if (!found) return false;
      if (mode === 'sources') {
        if (found.kind !== 'node' || found.node.utilityType !== type) return false;
        void markSource(found.node);
        return true;
      }
      const owner = found.kind === 'segment' ? found.segment.utilityType : found.node.utilityType;
      if (owner !== type) return false;
      const id = found.kind === 'segment' ? found.segment.id : found.node.id;
      if (breaks.has(id)) breaks.delete(id);
      else breaks.set(id, found.kind);
      highlighted = null;
      hovered = null;
      renderPicked();
      draw();
      runHover();
      return true;
    },
    /** The "Services" card for a building without service in the analysis shown now (null otherwise). */
    buildingCard(ids: { id: string; externalId: string }) {
      if (!result || !isOpen()) return null;
      const hit = affected.get(ids.id) ?? [...affected.values()].find((item) => item.externalId && item.externalId === ids.externalId);
      if (!hit) return null;
      const card = el('section', undefined, undefined, 'info-damage analysis-card');
      card.dataset.networkOutage = result.utilityType;
      card.append(el('h3', 'map.analysis.card.title', undefined, 'info-section-title'));
      const lost = el('p', undefined, undefined, 'analysis-card-lost');
      const dot = el('i', undefined, undefined, 'network-swatch');
      dot.style.background = 'var(--network-no-service)';
      dot.setAttribute('aria-hidden', 'true');
      lost.append(dot, el('span', 'map.analysis.card.lost', { network: { $t: TYPE_LABEL[result.utilityType] } }));
      card.append(lost);
      const line = (key: MessageKey, value: string) => {
        const row = el('div', undefined, undefined, 'info-cost');
        const code = document.createElement('bdi');
        code.dir = 'ltr';
        code.className = 'info-cost-value analysis-id';
        code.textContent = value;
        row.append(el('span', key), code);
        card.append(row);
      };
      line('map.analysis.card.node', shortId(hit.nodeExternalId ?? hit.nodeId));
      const cause = hit.causes.segmentIds[0] ? segments.get(hit.causes.segmentIds[0]) : undefined;
      if (cause) {
        line('map.analysis.card.cause', shortId(cause.externalId ?? cause.id));
        const show = el('button', 'map.analysis.card.show', undefined, 'analysis-card-show');
        show.type = 'button';
        show.onclick = () => {
          highlighted = cause.id;
          flyTo(cause.id);
          draw();
        };
        card.append(show);
      } else if (hit.causes.nodeIds[0]) line('map.analysis.card.causeNode', shortId(nodes.get(hit.causes.nodeIds[0])?.externalId ?? hit.causes.nodeIds[0]));
      else card.append(el('p', 'map.analysis.card.noCause'));
      if (result.sampleData) card.append(el('small', 'map.analysis.simulatedShort'));
      return card;
    },
    /** The network layer's per-type visibility changed (Networks panel chips). */
    syncVisibility() {
      syncSourceVisibility();
      requestDraw();
    },
    setXray(value: boolean) {
      if (xrayToggle.input.checked !== value) {
        xrayToggle.input.checked = value;
        xrayToggle.input.dispatchEvent(new Event('change'));
      }
    },
    dispose() {
      abort.abort();
      stopFlow();
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      stopLanguage();
      stopTheme();
      options.canvas.removeEventListener('pointermove', hover);
      options.canvas.removeEventListener('pointerleave', leave);
      panel.removeEventListener('toggle', onToggle);
      clearLayer();
      clearBuildings();
      disposeChildren(hoverGroup, new Set([hoverMaterial]));
      for (const child of [...sourceGroup.children]) (child as THREE.InstancedMesh).dispose();
      root.removeFromParent();
      disposables.forEach((item) => item.dispose());
      tooltip.remove();
      panel.remove();
    },
  };
}

/** "SIM-SEGMENT:SIM-water-way/311982940-0-7-0" → "water-way/311982940-0-7-0"; a UUID → its first 8 characters. */
function shortId(value: string) {
  const text = String(value).replace(/^SIM-(SEGMENT|NODE):SIM-/, '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text) ? text.slice(0, 8) : text;
}
