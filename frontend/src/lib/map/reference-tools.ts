import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createMapInterface } from './interface';
import { mountViewerInterface } from './viewer-interface';
import { viewerIconMarkup } from './viewer-icons';
import { forwardLabelWheel } from './label-wheel';
import { featureName, tagKey, tagValue, matchesFeatureQuery } from './locale';
import { createUtilityModels } from './utility-models';
import { mountNetworkPanel } from './network-panel';
import { mountNetworkAnalysis, type AnalysisNode, type AnalysisSegment } from './network-analysis';
import { NETWORKS, NETWORK_KINDS, UTILITY_TYPES, kindOf, type UtilityType } from './networks';
import type { NetworkEdge, NetworkKind, NetworkNode } from './networks';
import { mapSession } from './map-session';
import { mountTowers } from './towers';
import { mountDeadEnds } from './dead-ends';
import { mountClosures } from './closures';
import { referenceElevation, referenceMatrix } from './reference-frame';
import { readCafePlacement } from './cafe-placement';
import type { ReferenceManifest } from './reference-frame';
import { getTags, coordinatesFlat, polygonsOf, linesOf } from './types';
import { DAMAGE_LABEL, DAMAGE_LEVELS, damageColor, damageGradientCss, damageLevel, damageShade, parseDamagePercent } from '../damage';
import { SCENE, VOXEL } from './scene-palette';
import { attr, el, label, text } from '@/i18n/dom';
import { t, dataLabel, type MessageKey } from '@/i18n/translate';
import { formatMoney, formatPercent, toLatinDigits } from '@/i18n/format';
import { directionOf } from '@/i18n/registry';
import { getLanguage, subscribeLanguage } from '@/i18n/state';
import type { Feature, FeatureCollection, Tags } from './types';

/** Categories that get a service marker and a map label; their names come from osm.value.* in the packs. */
const SERVICES = new Set([
  'place_of_worship',
  'marketplace',
  'school',
  'restaurant',
  'fuel',
  'bicycle_parking',
  'hospital',
  'hotel',
  'museum',
  'viewpoint',
  'platform',
  'stop_position',
  'park',
  'garden',
  'cemetery',
  'sauna',
  'stadium',
  'swimming_pool',
  'monument',
  'archaeological_site',
  'ruins',
  'tower',
  'suburb',
  'neighbourhood',
]);
// The site scan already depicts these towers; avoid covering it with duplicate coloured extrusions.
const SCANNED_TOWERS = new Set(['w219387102', 'w315851701']);
/** Legend rows: message key, swatch token (tokens.css --scene-* / --damage-historic) and swatch shape. */
const LEGEND: [MessageKey, string, string][] = [
  ['map.legend.residential', '--scene-residential', 'legend-building'],
  ['map.legend.darkStone', '--scene-dark-stone', 'legend-building'],
  ['map.legend.worship', '--scene-worship', 'legend-building'],
  ['map.legend.markets', '--scene-market', 'legend-building'],
  ['map.legend.fortifications', '--scene-fortification', 'legend-building'],
  ['map.legend.historicDamage', '--damage-historic', 'legend-building'],
  ['map.legend.asphalt', '--scene-asphalt', 'legend-road'],
  ['map.legend.alleys', '--scene-alley', 'legend-alley'],
  ['map.legend.coveredRoofs', '--scene-covered-roof', ''],
  ['map.legend.water', '--scene-water', ''],
  ['map.legend.parks', '--scene-green', ''],
  ['map.legend.cemeteries', '--scene-cemetery', ''],
  ['map.legend.rock', '--scene-rock', ''],
  ['map.legend.trees', '--scene-tree', 'legend-tree'],
  ['map.legend.walls', '--scene-fortification', 'legend-wall'],
  ['map.legend.services', '--scene-service', 'legend-service'],
  ['map.legend.selected', '--scene-selection', 'legend-ring'],
  ['map.legend.deadEnd', '--dead-end', 'legend-dead-end'],
  ['map.legend.closure', '--closure', 'legend-closure'],
];
/** Search aliases for the Great Mosque, whose source record has no usable name tag. Matching data, not display text. */
const GREAT_MOSQUE_ALIASES = 'الجامع الكبير جامع حلب الكبير الجامع الأموي great mosque umayyad mosque'; // i18n-ignore
const isGreatMosque = (tags: Tags) => tags.wikidata === 'Q1481968' || tags.full_id === 'r71855';
/** Pre-war photo shown on the Great Mosque's card; CC BY 4.0, so the credit and licence links must stay with it. */
const GREAT_MOSQUE_PHOTO = {
  src: '/grand-mosque/photo-panorama.jpg',
  author: 'Vyacheslav Argenberg', // i18n-ignore
  source: 'https://commons.wikimedia.org/wiki/File:Great_Mosque_of_Aleppo,_Panoramic_view,_Aleppo,_Syria.jpg',
  license: 'https://creativecommons.org/licenses/by/4.0/',
};

type Entity = {
  feature: Feature;
  tags: Tags;
  category: string;
  x: number;
  y: number;
  ground: number;
  height: number;
  bounds: number[];
  position: THREE.Vector3;
  label?: HTMLButtonElement;
};
type Options = {
  root: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  origin: [number, number];
  registration: ReferenceManifest;
  geographicBounds: [number, number, number, number];
  signal: AbortSignal;
  buildingCount: number;
  requestDraw: () => void;
  focus: (position: [number, number, number], distance?: number) => void;
  setCutaway: (enabled: boolean) => void;
  setHeight: (factor: number) => void;
  setShadows: (enabled: boolean) => void;
  solidObjects: () => THREE.Object3D[];
  roadsVisible: () => boolean;
  buildingsVisible: () => boolean;
  setBuildingsVisible: (visible: boolean) => void;
  /** Network X-ray: fade the buildings (and their colour overlays) so networks show through them. */
  setBuildingsFaded?: (faded: boolean) => void;
  groundVisible: () => boolean;
  greenVisible: () => boolean;
  /** Embedded map only: metres around a footprint that still count as a tap on it (default 3). */
  pickTolerance?: number;
  /**
   * Embedded map only: a building was selected (its city asset ID when the API sent its record, and its external ID);
   * true when the host handles it, so the in-map panel stays closed.
   */
  onSelect?: (building: { id: string | null; externalId: string | null }) => boolean;
  /**
   * Data editors (access.proposesEdits): "Edit shape" on a building's card and "Edit line" on a road's start editing
   * that record's geometry on the map (VoxelCity runs the editor and saves the change request).
   */
  onEditShape?: (target: EditTarget) => void;
};

/** A building or road whose geometry a data editor starts to edit from the map. */
export type EditTarget = { entity: 'building' | 'road'; assetId: string | null; externalId: string; featureId: string; geometry: Feature['geometry'] };
/** An imported building whose footprint or height an approved data edit changed (re-voxelized in the browser). */
export type EditedBuilding = { key: string; before: Feature['geometry']; after: Feature['geometry']; levels: number | null; heightMeters: number | null };

const hasName = (t: Tags) => Boolean(t.name || t['name:ar'] || t['name:en']);
const NETWORK_LABEL: Record<NetworkKind, MessageKey> = {
  electricity: 'utilities.network.electricity',
  sewer: 'utilities.network.sewer',
  telephone: 'utilities.network.telephone',
  water: 'utilities.network.water',
};
/** Name shown on labels, titles and search results, in the current language. */
function displayName(entity: Entity) {
  const tags = entity.tags;
  if (hasName(tags)) return featureName(tags);
  if (SERVICES.has(entity.category)) return dataLabel('osm.value', entity.category);
  if (tags.building) return tags.building !== 'yes' ? dataLabel('osm.value', tags.building) : t('map.info.unnamedBuilding');
  return tags.highway ? dataLabel('osm.value', tags.highway) : String(entity.feature.id);
}

export async function mountReferenceTools(options: Options) {
  const { root, scene, camera, canvas, origin, registration, geographicBounds, signal, requestDraw } = options;
  const listeners: (() => void)[] = [];
  const read = async (path: string, json = true) => {
    const response = await fetch(path, { signal });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return json ? response.json() : response.arrayBuffer();
  };
  const [source, roads, trees] = (await Promise.all([read('/old/details.geojson'), read('/old/roads.geojson'), read('/old/trees.bin', false)])) as [
    FeatureCollection,
    FeatureCollection,
    ArrayBuffer,
  ];
  signal.throwIfAborted();
  const meta = registration.reference_meta;
  const session = mapSession();
  const bbox = geographicBounds.join(',');
  const managedUtilityFeatures: Feature[] = [];
  const editedBuildings: EditedBuilding[] = [];
  const access = session.access;
  let sampleNetworks = false;
  // Networks come from the database, signed in and limited to the person's neighbourhoods. A failed request is reported
  // as such in the Networks panel (not as "no networks"); unassignedHidden counts rows hidden for having no neighbourhood yet.
  let networksFailed = false,
    unassignedNetworks = 0;
  const networksLoaded = session
    .fetch(`/networks/geojson?bbox=${bbox}`, signal)
    .then(async (response) => {
      if (!response.ok) {
        networksFailed = true;
        return;
      }
      const data = (await response.json()) as FeatureCollection & {
        unassignedHidden?: number;
      };
      unassignedNetworks = Number(data.unassignedHidden) || 0;
      for (const feature of data.features) {
        managedUtilityFeatures.push(feature);
        if (feature.properties?.sampleData) sampleNetworks = true;
      }
    })
    .catch((error) => {
      if (signal.aborted) throw error;
      networksFailed = true;
    });
  try {
    const response = await session.fetch(`/map/assets.geojson?bbox=${bbox}${session.includePending ? '&includePending=true' : ''}`, signal);
    if (response.ok) {
      const managed = (await response.json()) as FeatureCollection;
      const byId = new Map(source.features.map((feature) => [String(feature.id || ''), feature]));
      const roadIds = new Set(roads.features.map((feature) => String(feature.id || '')));
      const additions: Feature[] = [];
      for (const update of managed.features) {
        if (update.properties?.kind === 'network') {
          const tags = {
            ...(update.properties.tags && typeof update.properties.tags === 'object' ? (update.properties.tags as Record<string, unknown>) : {}),
          };
          source.features.push({
            ...update,
            properties: { ...update.properties, tags },
          });
          continue;
        }
        if (update.properties?.kind === 'road') {
          const tags = {
            ...(update.properties.tags && typeof update.properties.tags === 'object' ? (update.properties.tags as Record<string, unknown>) : {}),
          };
          const mapFeature = {
            ...update,
            properties: { ...update.properties, tags },
          };
          source.features.push(mapFeature);
          const id = String(update.id || '');
          if (id && !roadIds.has(id)) {
            roads.features.push(mapFeature);
            roadIds.add(id);
          } else if (id) {
            const index = roads.features.findIndex((feature) => String(feature.id || '') === id);
            if (index >= 0) roads.features[index] = mapFeature;
          }
          continue;
        }
        if (update.properties?.kind !== 'building') continue;
        const id = String(update.id || '');
        if (!id) continue;
        // A recorded damage percentage paints the building with its damage-scale step; at 0% or unassessed, a chosen displayColor wins.
        const color = damageColor(update.properties.damagePercent) ?? String(update.properties.displayColor || '');
        const damagePercent = parseDamagePercent(update.properties.damagePercent);
        const editorNote = String(update.properties.editorNote || '');
        const repairCost = update.properties.repairCost == null || update.properties.repairCost === '' ? null : Number(update.properties.repairCost),
          costCurrency = String(update.properties.costCurrency || 'USD');
        // Managed names: the English field when present, otherwise Arabic (featureName reads name:en / name:ar).
        const names = {
          ...(update.properties.name ? { 'name:en': String(update.properties.name) } : {}),
          ...(update.properties.nameAr ? { 'name:ar': String(update.properties.nameAr) } : {}),
        };
        const existing = byId.get(id);
        // An approved data edit changed the footprint or height: the record's geometry replaces the imported one, and
        // VoxelCity re-voxelizes the building (editedBuildings).
        if (existing && update.properties.edited && update.geometry) {
          const editedTags = (update.properties.tags ?? {}) as Record<string, unknown>;
          const levels = Number(editedTags['building:levels'] ?? NaN),
            height = Number(editedTags.height ?? NaN);
          editedBuildings.push({
            key: id,
            before: existing.geometry,
            after: update.geometry,
            levels: Number.isFinite(levels) ? levels : null,
            heightMeters: Number.isFinite(height) ? height : null,
          });
          existing.geometry = update.geometry;
          const tags = getTags(existing.properties);
          if (Number.isFinite(levels)) tags['building:levels'] = String(levels);
          if (Number.isFinite(height)) tags.height = String(height);
        }
        if (existing) {
          const tags = getTags(existing.properties);
          Object.assign(tags, names);
          if (/^#[0-9a-f]{6}$/i.test(color)) tags['building:colour'] = color;
          if (editorNote) tags['editor:note'] = editorNote;
          existing.properties = {
            ...existing.properties,
            cityAssetId: String(update.properties.assetId || ''),
            damagePercent,
            repairCost,
            costCurrency,
            tags,
          };
        } else {
          const tags: Record<string, unknown> = {
            ...(update.properties.tags && typeof update.properties.tags === 'object' ? (update.properties.tags as Record<string, unknown>) : {}),
            ...names,
          };
          if (/^#[0-9a-f]{6}$/i.test(color)) tags['building:colour'] = color;
          if (editorNote) tags['editor:note'] = editorNote;
          additions.push({
            ...update,
            properties: {
              ...update.properties,
              mapOnly: true,
              cityAssetId: String(update.properties.assetId || ''),
              damagePercent,
              repairCost,
              costCurrency,
              tags,
            },
          });
        }
      }
      source.features.push(...additions);
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  await networksLoaded;
  const cafePlacement = await readCafePlacement(signal);
  signal.throwIfAborted();
  const elevation = referenceElevation(source, meta);
  const legacy = new THREE.Scene();
  legacy.name = 'reference-data-overlays';
  legacy.matrixAutoUpdate = false;
  legacy.matrix.copy(referenceMatrix(registration.registration.matrix, origin));
  scene.add(legacy);
  const ui = document.createElement('div');
  ui.className = 'map-root voxel-map-tools';
  ui.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:transparent;z-index:6';
  ui.innerHTML =
    '<div id="hud"><h2></h2><p id="counts"></p><button id="hud-close" type="button"></button><label for="height"><span data-i18n="map.hud.height"></span> <span id="factor">1.0×</span></label><input id="height" type="range" min="0.3" max="2" step="0.1" value="1"><p class="muted"><span data-i18n="map.hud.controls"></span><br><span data-i18n="map.hud.hint"></span></p><div id="search-slot"><input id="search"><div id="results"></div></div></div><button id="hud-open" type="button" aria-controls="hud" style="display:none"></button><details id="legend"><summary data-i18n="map.legend.title"></summary><div id="legend-items"></div><p data-i18n="map.legend.note"></p></details><div id="labels"></div><aside id="info" style="display:none"></aside><span id="status"></span><div id="credit" data-i18n="map.footer.credit"></div>';
  // Layout only: colours, type and theme come from interface.css and VoxelCity.module.css (tokens).
  const css = document.createElement('style');
  css.textContent =
    '.voxel-map-tools>*{pointer-events:auto}.voxel-map-tools #labels{pointer-events:none;z-index:2}.voxel-map-tools .map-label{position:absolute;max-inline-size:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;pointer-events:auto;transform:translate(-50%,-100%)}.voxel-map-tools #hud,.voxel-map-tools #hud-open{position:fixed}.voxel-map-tools #legend{position:fixed;max-block-size:55vh;overflow:auto;z-index:4}.voxel-map-tools #legend-items{display:flex;flex-wrap:wrap;gap:12px}.voxel-map-tools .legend-item{display:inline-flex;align-items:center;gap:6px}.voxel-map-tools .legend-swatch{display:inline-block;inline-size:15px;block-size:12px;border-radius:2px}.voxel-map-tools #info{position:fixed;overflow:auto;z-index:7}.voxel-map-tools #results button{display:block;inline-size:100%;text-align:start;border:0;cursor:pointer}.voxel-map-tools #names-toggle{inline-size:100%}@media(max-width:760px){.voxel-map-tools:has(#utility-panel[open]) #legend{display:none}.voxel-map-tools:has(#legend[open]) #utility-panel:not([open]){display:none}}';
  // .building-edit-button is styled with the other map panels in VoxelCity.module.css (DESIGN.md tokens).
  ui.append(css);
  root.append(ui);
  const find = <T extends HTMLElement = HTMLElement>(id: string) => ui.querySelector<T>('#' + id)!;
  const hud = find('hud'),
    info = find('info'),
    labels = find('labels'),
    results = find('results');
  attr(info, 'aria-label', 'map.info.label');
  // DESIGN.md §11, §12: the building panel minimises to its header and is a bottom sheet on phones; the legend is a chip.
  const cleanupSheet = mountInfoSheet(info);
  {
    const summary = find('legend').querySelector('summary')!;
    summary.removeAttribute('data-i18n');
    // The damage gradient on the chip only for people who see damage (src/lib/access.ts canSeeBuildings).
    summary.innerHTML = `${viewerIconMarkup('legend')}<span data-i18n="console.map.legendChip"></span>${session.can('buildings.view') ? '<i class="legend-chip-bar" aria-hidden="true"></i>' : ''}`;
    const chipBar = summary.querySelector<HTMLElement>('.legend-chip-bar') ?? document.createElement('i');
    const paintChip = () => {
      chipBar.style.background = damageGradientCss(directionOf(getLanguage()) === 'ltr' ? 'left' : 'right');
    };
    paintChip();
    listeners.push(subscribeLanguage(paintChip));
  }
  const cleanupLabelWheel = forwardLabelWheel(labels, canvas);
  const search = find<HTMLInputElement>('search');
  // This viewer has no cutaway control (the voxel city does): the flag stays off.
  const cutaway = false;
  let names = true,
    services = true,
    heightFactor = 1,
    disposed = false;
  const closeHud = find<HTMLButtonElement>('hud-close'),
    openHud = find<HTMLButtonElement>('hud-open');
  hud.prepend(closeHud);
  closeHud.onclick = () => {
    hud.hidden = true;
    openHud.style.display = 'block';
    openHud.setAttribute('aria-expanded', 'false');
  };
  openHud.onclick = () => {
    hud.hidden = false;
    openHud.style.display = 'none';
    openHud.setAttribute('aria-expanded', 'true');
  };
  const legendItems = find('legend-items');
  // The damage scale only for people who may see building records (a utility company never sees damage).
  if (session.can('buildings.view')) {
    const scale = el('div', undefined, undefined, 'legend-damage');
    scale.setAttribute('role', 'group');
    const heading = el('strong', 'map.legend.damageTitle');
    heading.id = 'legend-damage-title';
    scale.setAttribute('aria-labelledby', heading.id);
    const bar = el('div', undefined, undefined, 'legend-damage-bar');
    bar.setAttribute('aria-hidden', 'true');
    const paintBar = () => {
      bar.style.background = damageGradientCss(directionOf(getLanguage()) === 'ltr' ? 'left' : 'right');
    };
    paintBar();
    const list = document.createElement('ul');
    for (const level of DAMAGE_LEVELS) {
      if (!level.color) continue;
      const item = document.createElement('li');
      const swatch = el('span', undefined, undefined, 'legend-swatch');
      swatch.style.background = damageShade((level.min + level.max) / 2);
      const range = el('bdi', level.min === level.max ? 'damage.range.single' : 'damage.range.span', { min: level.min, max: level.max }, 'legend-range');
      item.append(swatch, range, el('span', DAMAGE_LABEL[level.tone]));
      list.append(item);
    }
    scale.append(heading, bar, list);
    legendItems.before(scale);
    listeners.push(subscribeLanguage(paintBar));
  }
  for (const [name, token, shape] of LEGEND) {
    if (token === '--damage-historic' && !session.can('buildings.view')) continue;
    const item = el('span', undefined, undefined, 'legend-item');
    const swatch = el('span', undefined, undefined, 'legend-swatch ' + shape);
    swatch.style.setProperty('--swatch', `var(${token})`);
    swatch.setAttribute('aria-hidden', 'true');
    item.append(swatch, el('span', name));
    legendItems.append(item);
  }
  const toggle = (name: MessageKey, checked: boolean, apply: (value: boolean) => void) => {
    const label = el('label', undefined, undefined, 'toggle');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.onchange = () => {
      apply(input.checked);
      requestDraw();
    };
    label.append(input, el('span', name));
    hud.append(label);
    return input;
  };
  const serviceGroup = new THREE.Group(),
    landGroup = new THREE.Group(),
    greenGroup = new THREE.Group(),
    treeGroup = new THREE.Group(),
    roadGroup = new THREE.Group();
  legacy.add(serviceGroup, landGroup, greenGroup, treeGroup, roadGroup);
  toggle('map.hud.services', true, (value) => {
    services = value;
    serviceGroup.visible = value;
  });
  toggle('map.hud.shadows', true, (value) => options.setShadows(value));
  const namesButton = el('button', 'map.hud.hideNames');
  namesButton.type = 'button';
  namesButton.id = 'names-toggle';
  namesButton.setAttribute('aria-pressed', 'true');
  const setNames = (value: boolean) => {
    names = value;
    text(namesButton, names ? 'map.hud.hideNames' : 'map.hud.showNames');
    namesButton.setAttribute('aria-pressed', String(names));
    update();
    requestDraw();
  };
  namesButton.onclick = () => setNames(!names);
  hud.append(namesButton);
  const world = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y).applyMatrix4(legacy.matrix);
  const project = (p: number[]) => new THREE.Vector2((p[0] - meta.lon0) * meta.kx, (p[1] - meta.lat0) * meta.ky);
  const entities: Entity[] = [];
  const named: Entity[] = [];
  const points: THREE.Vector3[] = [];
  const managedNetworkNodes: NetworkNode[] = [];
  const managedNetworkEdges: NetworkEdge[] = [];
  const customBuildingBatches = new Map<string, THREE.BufferGeometry[]>();
  const plainBuildingBatch: THREE.BufferGeometry[] = [];
  for (const feature of source.features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    const coords = coordinatesFlat(geometry.coordinates);
    if (!coords.length) continue;
    let x = 0,
      y = 0,
      minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const coordinate of coords) {
      const p = project(coordinate);
      x += p.x;
      y += p.y;
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const geo = coordinatesFlat(geometry.coordinates);
    const [minLon, minLat, maxLon, maxLat] = geographicBounds;
    let geoMinLon = Infinity,
      geoMinLat = Infinity,
      geoMaxLon = -Infinity,
      geoMaxLat = -Infinity;
    for (const coordinate of geo) {
      geoMinLon = Math.min(geoMinLon, coordinate[0]);
      geoMaxLon = Math.max(geoMaxLon, coordinate[0]);
      geoMinLat = Math.min(geoMinLat, coordinate[1]);
      geoMaxLat = Math.max(geoMaxLat, coordinate[1]);
    }
    if (geoMaxLon < minLon || geoMinLon > maxLon || geoMaxLat < minLat || geoMinLat > maxLat) continue;
    x /= coords.length;
    y /= coords.length;
    const t = getTags(feature.properties),
      category =
        t.amenity || t.tourism || t.public_transport || t.historic || t.leisure || t.place || (t.man_made === 'tower' ? 'tower' : '') || t.healthcare || '';
    let ground = elevation(x, y) > 0 ? 40 : 0;
    const h = parseFloat(t.height) || parseFloat(t['building:levels']) * 3.2 || (t.building ? 10 : 0);
    if (t.full_id === cafePlacement.source_id) {
      const [newX, newY] = cafePlacement.target_legacy,
        dx = newX - x,
        dy = newY - y;
      minX += dx;
      maxX += dx;
      minY += dy;
      maxY += dy;
      x = newX;
      y = newY;
      ground = cafePlacement.ground;
    }
    const entity: Entity = {
      feature,
      tags: t,
      category,
      x,
      y,
      ground,
      height: h,
      bounds: [minX, minY, maxX, maxY],
      position: world(x, y, ground + h + 4),
    };
    entities.push(entity);
    const customColor = String(t['building:colour'] || '');
    if (t.building && !SCANNED_TOWERS.has(String(t.full_id)) && /^#[0-9a-f]{6}$/i.test(customColor)) {
      for (const rings of polygonsOf(geometry)) {
        if (!rings[0]?.length) continue;
        const shape = new THREE.Shape(rings[0].map(project));
        for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole.map(project)));
        const overlay = new THREE.ExtrudeGeometry(shape, {
          depth: Math.max(h, 2),
          bevelEnabled: false,
        });
        overlay.rotateX(-Math.PI / 2);
        overlay.translate(0, ground + 0.2, 0);
        const batch = customBuildingBatches.get(customColor) || [];
        batch.push(overlay);
        customBuildingBatches.set(customColor, batch);
      }
    }
    // Buildings added in the console are not in the voxel model: give each its own plain extrusion so it shows even
    // with no colour (the colour overlays still draw over it).
    if (t.building && feature.properties?.mapOnly) {
      for (const rings of polygonsOf(geometry)) {
        if (!rings[0]?.length) continue;
        const shape = new THREE.Shape(rings[0].map(project));
        for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole.map(project)));
        const body = new THREE.ExtrudeGeometry(shape, {
          depth: Math.max(h, 2),
          bevelEnabled: false,
        });
        body.rotateX(-Math.PI / 2);
        body.translate(0, ground + 0.2, 0);
        plainBuildingBatch.push(body);
      }
    }
    if (hasName(t) || SERVICES.has(category)) {
      const label = document.createElement('button');
      label.className = 'map-label' + (SERVICES.has(category) ? ' is-service' : '');
      label.tabIndex = -1;
      label.onclick = () => select(entity);
      labels.append(label);
      entity.label = label;
      named.push(entity);
    }
    if (SERVICES.has(category)) points.push(new THREE.Vector3(x, ground + 2, -y));
  }
  /** Label text and tooltip in the current language (re-run on every language switch). */
  const renderLabels = () => {
    for (const entity of named) {
      entity.label!.textContent = displayName(entity);
      entity.label!.title = SERVICES.has(entity.category) ? dataLabel('osm.value', entity.category) : t('map.info.landmark');
    }
  };
  renderLabels();
  for (const feature of managedUtilityFeatures) {
    const geometry = feature.geometry,
      props = feature.properties;
    if (!geometry) continue;
    const kind = kindOf(props.utilityType),
      spec = NETWORKS[kind];
    if (props.kind === 'network-node') {
      if (geometry.type !== 'Point') continue;
      const p = project(geometry.coordinates),
        sourceNode = String(props.nodeKind || '').toUpperCase();
      const nodeType: NetworkNode['nodeType'] =
        kind === 'water'
          ? sourceNode === 'HYDRANT'
            ? 'junction'
            : 'valve'
          : kind === 'sewer'
            ? 'manhole'
            : kind === 'electricity'
              ? sourceNode === 'TRANSFORMER'
                ? 'transformer'
                : 'pole'
              : 'pole';
      const attributes = (props.attributes && typeof props.attributes === 'object' ? props.attributes : {}) as Record<string, unknown>;
      const storedType = String(attributes.visualNodeType || '');
      const depth = Number.isFinite(Number(attributes.depthM)) ? Number(attributes.depthM) : kind === 'water' ? 1.35 : kind === 'sewer' ? 2.6 : 0;
      managedNetworkNodes.push({
        id: String(feature.id || ''),
        kind,
        point: [p.x, p.y],
        depth,
        height: spec.height,
        connections: Number(attributes.connections) || 0,
        nodeType: (['pole', 'transformer', 'manhole', 'valve', 'junction'].includes(storedType) ? storedType : nodeType) as NetworkNode['nodeType'],
        sample: Boolean(props.sampleData),
      });
    } else if (props.kind === 'network-segment') {
      const attributes = (props.attributes && typeof props.attributes === 'object' ? props.attributes : {}) as Record<string, unknown>;
      const depth =
          Number.isFinite(Number(props.depthMeters)) && props.depthMeters != null
            ? Number(props.depthMeters)
            : kind === 'water'
              ? 1.35
              : kind === 'sewer'
                ? 2.6
                : 0,
        level = spec.overhead ? spec.height : -depth;
      const fromLevel = Number.isFinite(Number(attributes.fromLevelM)) ? Number(attributes.fromLevelM) : level,
        toLevel = Number.isFinite(Number(attributes.toLevelM)) ? Number(attributes.toLevelM) : level;
      for (const line of linesOf(geometry)) {
        for (let index = 1; index < line.length; index++) {
          const from = project(line[index - 1]),
            to = project(line[index]),
            length = from.distanceTo(to);
          if (!length) continue;
          managedNetworkEdges.push({
            id: `${String(feature.id || 'segment')}:${index}`,
            kind,
            from: [from.x, from.y],
            to: [to.x, to.y],
            fromHeight: fromLevel,
            toHeight: toLevel,
            depth,
            height: spec.height,
            diameterMm: Number(props.diameterMm) || 150,
            length,
            road: String(props.name || ''),
            status: props.status === 'UNDER_MAINTENANCE' ? 'maintenance' : 'normal',
            attributes: {
              ...(attributes.attributes && typeof attributes.attributes === 'object' ? (attributes.attributes as Record<string, string | number>) : {}),
              ...(props.material && !(attributes.attributes as Record<string, unknown> | undefined)?.material ? { material: String(props.material) } : {}),
              ...(props.voltageKv ? { voltageKv: Number(props.voltageKv) } : {}),
            },
            sample: Boolean(props.sampleData),
          });
        }
      }
    }
  }
  // Networks sit beside the service markers, not inside them, so hiding services leaves the networks on the map.
  const managedNetworkModels = createUtilityModels({
    edges: managedNetworkEdges,
    nodes: managedNetworkNodes,
  });
  legacy.add(managedNetworkModels.group);
  const plainGroup = new THREE.Group();
  plainGroup.name = 'console-buildings';
  legacy.add(plainGroup);
  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'building-colour-overlays';
  legacy.add(overlayGroup);
  /** The plain buildings and their colour overlays follow the buildings switch. */
  const syncOverlays = () => {
    const visible = options.buildingsVisible();
    plainGroup.visible = visible;
    overlayGroup.visible = visible;
  };
  const cleanupNetworkPanel = mountNetworkPanel(ui, {
    models: managedNetworkModels,
    present: new Set<NetworkKind>([...managedNetworkEdges, ...managedNetworkNodes].map((item) => item.kind)),
    emptyReason: networksFailed ? 'failed' : unassignedNetworks ? 'unassigned' : 'none',
    label: NETWORK_LABEL,
    namesVisible: () => names,
    setNamesVisible: setNames,
    buildingsVisible: options.buildingsVisible,
    setBuildingsVisible: (visible) => {
      options.setBuildingsVisible(visible);
      syncOverlays();
    },
    requestDraw,
  });
  {
    const present = new Set<NetworkKind>(managedNetworkEdges.map((edge) => edge.kind));
    if (present.size) {
      const block = el('div', undefined, undefined, 'legend-networks');
      const head = el('strong', 'access.map.networksTitle');
      block.append(head);
      if (sampleNetworks) {
        const badge = el('span', 'access.sample.badge', undefined, 'sample-badge');
        badge.setAttribute('role', 'note');
        head.after(badge);
      }
      for (const kind of NETWORK_KINDS) {
        if (!present.has(kind)) continue;
        const item = el('span', undefined, undefined, 'legend-item');
        const swatch = el('span', undefined, undefined, 'legend-swatch legend-road');
        swatch.style.setProperty('--swatch', NETWORKS[kind].color);
        swatch.setAttribute('aria-hidden', 'true');
        item.append(swatch, el('span', NETWORK_LABEL[kind]));
        block.append(item);
      }
      if (sampleNetworks) block.append(el('p', 'access.sample.note', undefined, 'legend-note'));
      if (session.can('export') && session.can('networks.view')) {
        const exportButton = el('button', 'access.map.exportNetworks', undefined, 'legend-export');
        exportButton.setAttribute('type', 'button');
        exportButton.onclick = () =>
          void session.download('/networks/export.geojson', 'aleppo-utility-networks.geojson').catch(() => {
            exportButton.dataset.failed = 'true';
          });
        block.append(exportButton);
      }
      legendItems.after(block);
    }
  }
  if (session.can('assessments.approve')) {
    const pending = toggle('access.map.includePending', session.includePending, (value) => {
      const url = new URL(window.location.href);
      if (value) url.searchParams.set('pending', '1');
      else url.searchParams.delete('pending');
      window.location.replace(url);
    });
    pending.id = 'include-pending';
  }
  {
    const geometry = plainBuildingBatch.length ? mergeGeometries(plainBuildingBatch) : null;
    plainBuildingBatch.forEach((item) => item.dispose());
    if (geometry) {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: VOXEL.buildings,
          side: THREE.DoubleSide,
          roughness: 0.9,
        }),
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      plainGroup.add(mesh);
    }
  }
  for (const [color, batch] of customBuildingBatches) {
    const geometry = mergeGeometries(batch);
    batch.forEach((item) => item.dispose());
    if (geometry) {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color,
          side: THREE.DoubleSide,
          roughness: 0.9,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      overlayGroup.add(mesh);
    }
  }
  const serviceGeometry = new THREE.SphereGeometry(1.5, 8, 6),
    serviceMaterial = new THREE.MeshBasicMaterial({ color: SCENE.service });
  const markers = new THREE.InstancedMesh(serviceGeometry, serviceMaterial, points.length);
  const matrix = new THREE.Matrix4();
  points.forEach((p, i) => markers.setMatrixAt(i, matrix.makeTranslation(p.x, p.y, p.z)));
  serviceGroup.add(markers);
  const selection = new THREE.Mesh(
    new THREE.RingGeometry(4, 5, 32),
    new THREE.MeshBasicMaterial({
      color: SCENE.selection,
      side: THREE.DoubleSide,
      depthTest: false,
    }),
  );
  selection.rotation.x = -Math.PI / 2;
  selection.visible = false;
  selection.renderOrder = 10;
  legacy.add(selection);
  const externalIdOf = (entity: Entity) =>
    entity.tags.osm_type && entity.tags.osm_id ? `${entity.tags.osm_type}/${entity.tags.osm_id}` : String(entity.feature.id || '');
  function select(entity: Entity, notify = true) {
    // Embedded: a building the engineer can assess opens in the app instead of the in-map panel.
    const assetId = String(entity.feature.properties?.cityAssetId || '');
    if (
      notify &&
      options.onSelect &&
      entity.tags.building &&
      options.onSelect({
        id: assetId || null,
        externalId: externalIdOf(entity) || null,
      })
    ) {
      selected = entity;
      info.style.display = 'none';
      selection.position.set(entity.x, entity.ground + 0.3, -entity.y);
      selection.visible = true;
      requestDraw();
      return;
    }
    selected = entity;
    const model = root.querySelector<HTMLDetailsElement>('[data-voxel-model-panel]');
    if (model) model.open = false;
    info.replaceChildren();
    info.style.display = 'block';
    const title = document.createElement('h2');
    title.textContent = displayName(entity);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'info-close';
    label(close, 'map.info.close');
    close.innerHTML = viewerIconMarkup('close');
    // A road: the dead-end handles on its ends (for people who may change them).
    deadEnds.select(
      entity.tags.highway && /LineString/.test(String(entity.feature.geometry?.type || ''))
        ? {
            feature: entity.feature,
            externalId: externalIdOf(entity),
            assetId: String(entity.feature.properties?.assetId || entity.feature.properties?.cityAssetId || '') || null,
          }
        : null,
    );
    closures.select(
      entity.tags.highway && /LineString/.test(String(entity.feature.geometry?.type || ''))
        ? {
            feature: entity.feature,
            externalId: externalIdOf(entity),
            assetId: String(entity.feature.properties?.assetId || entity.feature.properties?.cityAssetId || '') || null,
          }
        : null,
    );
    close.onclick = () => {
      deadEnds.select(null);
      closures.select(null);
      info.style.display = 'none';
      selection.visible = false;
      requestDraw();
    };
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'info-go';
    go.innerHTML = viewerIconMarkup('pin');
    go.append(el('span', 'map.info.go'));
    go.onclick = () => {
      const p = world(entity.x, entity.y, entity.ground + entity.height * heightFactor);
      options.focus(p.toArray() as [number, number, number], 140);
    };
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'building-edit-button';
    edit.innerHTML = viewerIconMarkup('edit');
    edit.append(el('span', 'map.info.edit'));
    edit.style.display = entity.tags.building && window.parent !== window && session.can('buildings.view') ? 'block' : 'none';
    edit.onclick = () => {
      const externalId = externalIdOf(entity);
      window.parent.postMessage(
        {
          type: 'ALEPPO_BUILDING_EDIT_REQUEST',
          buildingId: String(entity.feature.properties?.cityAssetId || ''),
          externalId,
        },
        window.location.origin,
      );
    };
    const note = el('p', 'map.info.sourceNote', undefined, 'info-note');
    const id = el('p', undefined, undefined, 'info-id');
    id.dir = 'ltr';
    id.textContent = String(entity.feature.id || '');
    const table = document.createElement('table');
    table.className = 'info-tags';
    for (const [key, value] of Object.entries(entity.tags)) {
      const row = table.insertRow();
      row.dataset.sourceKey = key;
      row.dataset.sourceValue = value;
      row.insertCell().textContent = tagKey(key);
      row.insertCell().textContent = tagValue(key, value, entity.tags);
    }
    const percent = parseDamagePercent(entity.feature.properties?.damagePercent);
    let damageBlock: HTMLElement | undefined;
    const rawCost = entity.feature.properties?.repairCost,
      cost = rawCost == null || rawCost === '' || !Number.isFinite(Number(rawCost)) ? null : Number(rawCost);
    // Damage and cost are not shown to roles whose work is the data only (data editors).
    if (access.seesDamage && entity.tags.building && (percent !== null || cost !== null)) {
      damageBlock = document.createElement('section');
      damageBlock.className = 'info-damage';
    }
    if (damageBlock && percent !== null) {
      const level = damageLevel(percent);
      damageBlock.dataset.damagePercent = String(percent);
      damageBlock.dataset.tone = level.tone;
      const head = el('div', undefined, undefined, 'info-damage-head');
      const name = el('span', undefined, undefined, 'info-damage-level');
      const chip = document.createElement('i');
      chip.style.background = damageColor(percent) || 'transparent';
      name.append(chip, el('span', DAMAGE_LABEL[level.tone]));
      const value = el('bdi', undefined, undefined, 'info-damage-value');
      value.textContent = formatPercent(Math.round(percent));
      head.append(name, value);
      const meter = el('div', undefined, undefined, 'info-damage-meter');
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', '100');
      meter.setAttribute('aria-valuenow', String(Math.round(percent)));
      attr(meter, 'aria-label', 'map.info.damage');
      attr(meter, 'aria-valuetext', 'damage.valueText', {
        percent: formatPercent(Math.round(percent)),
        level: t(DAMAGE_LABEL[level.tone]),
      });
      const fill = document.createElement('span');
      fill.style.inlineSize = `${percent}%`;
      fill.style.background = damageColor(percent) || 'transparent';
      meter.append(fill);
      damageBlock.append(head, meter, el('small', 'map.info.damageCaption'));
    }
    if (damageBlock && cost !== null) {
      const currency = String(entity.feature.properties?.costCurrency || 'USD');
      const row = el('div', undefined, undefined, 'info-cost');
      row.dataset.repairCost = String(cost);
      const amount = el('bdi', undefined, undefined, 'info-cost-value');
      amount.textContent = formatMoney(cost, currency);
      row.append(el('span', 'map.info.repairCost'), amount);
      damageBlock.append(row);
    }
    const actions = el('div', undefined, undefined, 'info-actions');
    actions.append(go, edit);
    // Data editors: close the road (or a part of it), change or reopen a closure.
    if (entity.tags.highway && /LineString/.test(String(entity.feature.geometry?.type || ''))) {
      const closeRoad = closures.cardAction({
        feature: entity.feature,
        externalId: externalIdOf(entity),
        assetId: String(entity.feature.properties?.assetId || entity.feature.properties?.cityAssetId || '') || null,
      });
      if (closeRoad) actions.append(closeRoad);
    }
    // Data editors: edit this building's footprint or this road's line on the map (reviewed before it applies).
    // Administrators: edit a road's line, saved at once.
    const line = Boolean(entity.tags.highway) && /LineString/.test(String(entity.feature.geometry?.type || ''));
    if (
      options.onEditShape &&
      (access.proposesEdits || (line && access.savesRoadLines)) &&
      (entity.tags.building || line) &&
      /Polygon|LineString/.test(String(entity.feature.geometry?.type || ''))
    ) {
      const shape = document.createElement('button');
      shape.type = 'button';
      shape.className = 'building-edit-button';
      shape.dataset.editShape = entity.tags.building ? 'building' : 'road';
      shape.innerHTML = viewerIconMarkup(entity.tags.building ? 'building' : 'road');
      shape.append(el('span', entity.tags.building ? 'map.edit.editShape' : 'map.edit.editLine'));
      shape.onclick = () => {
        info.style.display = 'none';
        selection.visible = false;
        requestDraw();
        options.onEditShape?.({
          entity: entity.tags.building ? 'building' : 'road',
          assetId: String(entity.feature.properties?.cityAssetId || entity.feature.properties?.assetId || '') || null,
          externalId: externalIdOf(entity),
          featureId: String(entity.feature.id || ''),
          geometry: entity.feature.geometry,
        });
      };
      actions.append(shape);
    }
    let target: HTMLElement = info;
    {
      // Header (name, minimise, close) above a body; the grip resizes the bottom sheet on phones.
      const entityKey = String(entity.feature.id || entity.tags.full_id || displayName(entity));
      if (info.dataset.entity !== entityKey) {
        info.dataset.entity = entityKey;
        info.dataset.minimized = 'false';
        info.dataset.sheet = 'half';
      }
      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'info-grip';
      label(grip, 'console.map.sheet');
      grip.innerHTML = '<span aria-hidden="true"></span>';
      const minimize = document.createElement('button');
      minimize.type = 'button';
      minimize.className = 'info-minimize';
      const syncMinimize = () => {
        const minimized = info.dataset.minimized === 'true';
        minimize.innerHTML = viewerIconMarkup(minimized ? 'chevronDown' : 'chevronUp');
        label(minimize, minimized ? 'console.map.expand' : 'console.map.minimize');
        minimize.setAttribute('aria-expanded', String(!minimized));
        minimize.setAttribute('aria-controls', 'info-body');
      };
      minimize.onclick = () => {
        info.dataset.minimized = info.dataset.minimized === 'true' ? 'false' : 'true';
        if (info.dataset.minimized === 'true') info.dataset.sheet = 'peek';
        else if (info.dataset.sheet === 'peek') info.dataset.sheet = 'half';
        syncMinimize();
      };
      syncMinimize();
      const head = el('div', undefined, undefined, 'info-head'),
        tools = el('div', undefined, undefined, 'info-head-actions');
      tools.append(minimize, close);
      head.append(title, tools);
      const body = el('div', undefined, undefined, 'info-body');
      body.id = 'info-body';
      info.append(grip, head, body);
      target = body;
    }
    const outageCard = entity.tags.building
      ? analysis?.buildingCard({
          id: String(entity.feature.properties?.cityAssetId || ''),
          externalId: externalIdOf(entity),
        })
      : null;
    if (isGreatMosque(entity.tags)) {
      const figure = el('figure', undefined, undefined, 'info-photo');
      const img = document.createElement('img');
      img.src = GREAT_MOSQUE_PHOTO.src;
      img.width = 1200;
      img.height = 675;
      img.loading = 'lazy';
      img.decoding = 'async';
      attr(img, 'alt', 'map.info.mosquePhoto.alt');
      // Translated strings sit in their own spans: a language switch rewrites a bound element's whole text.
      const caption = el('figcaption');
      caption.append(el('span', 'map.info.mosquePhoto.caption'));
      const credit = el('small');
      const author = document.createElement('a');
      author.href = GREAT_MOSQUE_PHOTO.source;
      author.target = '_blank';
      author.rel = 'noreferrer';
      author.textContent = GREAT_MOSQUE_PHOTO.author;
      const license = document.createElement('a');
      license.href = GREAT_MOSQUE_PHOTO.license;
      license.target = '_blank';
      license.rel = 'noreferrer';
      license.dir = 'ltr';
      license.textContent = 'CC BY 4.0'; // i18n-ignore
      credit.append(el('span', 'map.info.mosquePhoto.credit'), ' ', author, ' · ', license, ' · ', el('span', 'map.info.mosquePhoto.cropped'));
      caption.append(credit);
      figure.append(img, caption);
      target.append(figure);
    }
    const coverageCard =
      entity.tags.building && towers
        ? towers.buildingCard({
            id: String(entity.feature.properties?.cityAssetId || ''),
            externalId: externalIdOf(entity),
          })
        : null;
    target.append(...(damageBlock ? [damageBlock] : []), ...(outageCard ? [outageCard] : []), ...(coverageCard ? [coverageCard] : []), actions);
    if (entity.tags['editor:note']) {
      const editorNote = el('section', undefined, undefined, 'info-editor-note');
      editorNote.dataset.editorNote = 'true';
      const body = document.createElement('p');
      body.textContent = toLatinDigits(entity.tags['editor:note']);
      editorNote.append(el('h3', 'map.info.editorNote', undefined, 'info-section-title'), body);
      target.append(editorNote);
    }
    {
      const source = document.createElement('details');
      source.className = 'info-source';
      source.append(el('summary', 'map.info.sourceData'), table, id, note);
      target.append(source);
    }
    selection.position.set(entity.x, entity.ground + 0.3, -entity.y);
    selection.visible = true;
    requestDraw();
    target.append(el('p', 'map.info.localeNote'));
    if (entity.tags.full_id === cafePlacement.source_id) {
      const correction = el('p', 'map.info.cafeCorrection');
      correction.dataset.cafePlacement = 'corrected';
      target.append(correction);
    }
  }
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  const runSearch = () => {
    results.replaceChildren();
    const query = search.value.trim().toLowerCase();
    if (!query) return;
    const matches = entities.filter(
      (e) => matchesFeatureQuery(e.tags, query, String(e.feature.id)) || (isGreatMosque(e.tags) && GREAT_MOSQUE_ALIASES.includes(query)),
    );
    results.append(
      el('p', 'map.header.resultsSummary', {
        count: matches.length,
        shown: Math.min(30, matches.length),
      }),
    );
    for (const entity of matches.slice(0, 30)) {
      const button = document.createElement('button');
      button.textContent = displayName(entity);
      button.onclick = () => select(entity);
      results.append(button);
    }
  };
  search.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 150);
  };
  const landBatches = new Map<string, THREE.BufferGeometry[]>();
  for (const entity of entities) {
    const t = entity.tags;
    if (t.building) continue;
    let color: string | undefined;
    if (t.natural === 'water' || t.water || t.waterway === 'riverbank' || t.leisure === 'swimming_pool' || t.amenity === 'fountain') color = SCENE.water;
    else if (
      ['park', 'garden', 'pitch', 'playground', 'golf_course'].includes(t.leisure) ||
      ['grass', 'forest', 'meadow', 'village_green', 'orchard'].includes(t.landuse) ||
      ['wood', 'scrub', 'grassland'].includes(t.natural)
    )
      color = SCENE.green;
    else if (t.natural === 'bare_rock') color = SCENE.rock;
    else if (t.landuse === 'cemetery') color = SCENE.cemetery;
    else if (t.highway === 'pedestrian' || t.amenity === 'marketplace') color = SCENE.pedestrianArea;
    if (!color) continue;
    for (const rings of polygonsOf(entity.feature.geometry)) {
      if (!rings[0]?.length) continue;
      const shape = new THREE.Shape(rings[0].map(project));
      for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole.map(project)));
      const geometry = new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      geometry.translate(0, 0.12, 0);
      const batch = landBatches.get(color) || [];
      batch.push(geometry);
      landBatches.set(color, batch);
    }
  }
  for (const [color, batch] of landBatches) {
    const merged = mergeGeometries(batch);
    batch.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new THREE.Mesh(
        merged,
        new THREE.MeshStandardMaterial({
          color,
          side: THREE.DoubleSide,
          roughness: 1,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      mesh.receiveShadow = true;
      (color === SCENE.green ? greenGroup : landGroup).add(mesh);
    }
  }
  const treeData = new DataView(trees);
  if (trees.byteLength % 12) throw new Error('Invalid reference trees');
  const treeCount = trees.byteLength / 12;
  const trunkShape = new THREE.CylinderGeometry(0.25, 0.4, 1, 7);
  trunkShape.translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkShape, new THREE.MeshStandardMaterial({ color: SCENE.trunk, roughness: 1 }), treeCount);
  const crowns = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: SCENE.tree, roughness: 1 }),
    treeCount * 3,
  );
  const dummy = new THREE.Object3D();
  for (let i = 0; i < treeCount; i++) {
    const x = treeData.getFloat32(i * 12, true),
      y = treeData.getFloat32(i * 12 + 4, true),
      h = treeData.getFloat32(i * 12 + 8, true);
    dummy.position.set(x, 0, -y);
    dummy.scale.set(1, h * 0.65, 1);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    for (let j = 0; j < 3; j++) {
      const a = (j * Math.PI * 2) / 3;
      dummy.position.set(x + Math.cos(a) * 0.5, h * (0.55 + j * 0.1), -y + Math.sin(a) * 0.5);
      dummy.scale.set(2 + h * 0.4, h * 0.5, 2 + h * 0.4);
      dummy.updateMatrix();
      crowns.setMatrixAt(i * 3 + j, dummy.matrix);
    }
  }
  trunks.castShadow = crowns.castShadow = true;
  trunks.receiveShadow = crowns.receiveShadow = true;
  treeGroup.add(trunks, crowns);
  // Street surfaces and markings use the same source highway/bridge/tunnel tags. Roads saved later in the console are
  // added the same way (addRoad), with the same materials, so the citadel scan mask and layer toggle apply to them too.
  const widths: Record<string, number> = {
    motorway: 12,
    trunk: 12,
    primary: 11,
    secondary: 9,
    tertiary: 7.5,
    residential: 6,
    unclassified: 6,
    living_street: 4,
    service: 4,
    pedestrian: 3.8,
    footway: 2.2,
    path: 2.2,
    steps: 2.2,
    cycleway: 2.5,
    corridor: 2.2,
  };
  const roadSurface = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMarkLines = new THREE.LineBasicMaterial({ color: SCENE.roadMark }),
    roadMarkArrows = new THREE.MeshBasicMaterial({
      color: SCENE.roadMark,
      side: THREE.DoubleSide,
    });
  const roadParts: (THREE.Mesh | THREE.LineSegments)[] = [];
  const buildRoads = (features: Feature[]) => {
    const roadVertices: number[] = [],
      roadColors: number[] = [],
      dashes: number[] = [],
      arrowVertices: number[] = [];
    const quad = (a: THREE.Vector2, b: THREE.Vector2, width: number, z: number, color: string) => {
      const d = b.clone().sub(a),
        n = new THREE.Vector2(-d.y, d.x).normalize().multiplyScalar(width / 2);
      const corners = [a.clone().add(n), a.clone().sub(n), b.clone().sub(n), b.clone().add(n)];
      const rgb = new THREE.Color(color);
      for (const i of [0, 1, 2, 0, 2, 3]) {
        roadVertices.push(corners[i].x, z, -corners[i].y);
        roadColors.push(rgb.r, rgb.g, rgb.b);
      }
    };
    for (const feature of features) {
      const t = getTags(feature.properties),
        width = widths[t.highway] ?? (t.highway ? 4 : 0);
      if (!width) continue;
      const z = t.bridge === 'yes' ? 3 : t.tunnel && t.tunnel !== 'no' ? -3 : 0.08;
      for (const line of linesOf(feature.geometry)) {
        for (let i = 1; i < line.length; i++) {
          const a = project(line[i - 1]),
            b = project(line[i]),
            length = a.distanceTo(b);
          if (!length) continue;
          quad(a, b, width + 0.45, z - 0.02, SCENE.curb);
          quad(a, b, width, z, width > 4 ? SCENE.asphalt : SCENE.alley);
          if (t.covered === 'yes') quad(a, b, width, z + 4.2, SCENE.coveredRoof);
          const direction = b.clone().sub(a).normalize();
          if (width > 5.5) {
            for (let at = 0; at < length; at += 7) {
              const x = a.clone().addScaledVector(direction, at),
                y = a.clone().addScaledVector(direction, Math.min(length, at + 3));
              dashes.push(x.x, z + 0.03, -x.y, y.x, z + 0.03, -y.y);
            }
          }
          if (['yes', '1', '-1'].includes(t.oneway) && length > 10) {
            const v = direction.clone().multiplyScalar(t.oneway === '-1' ? -1 : 1),
              p = a.clone().lerp(b, 0.5),
              n = new THREE.Vector2(-v.y, v.x);
            for (const q of [
              p.clone().addScaledVector(v, 1.2),
              p.clone().addScaledVector(v, -0.8).addScaledVector(n, 0.6),
              p.clone().addScaledVector(v, -0.8).addScaledVector(n, -0.6),
            ])
              arrowVertices.push(q.x, z + 0.04, -q.y);
          }
        }
      }
    }
    const roadGeometry = new THREE.BufferGeometry();
    roadGeometry.setAttribute('position', new THREE.Float32BufferAttribute(roadVertices, 3));
    roadGeometry.setAttribute('color', new THREE.Float32BufferAttribute(roadColors, 3));
    roadGeometry.computeVertexNormals();
    const parts = [
      new THREE.Mesh(roadGeometry, roadSurface),
      new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(dashes, 3)), roadMarkLines),
      new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(arrowVertices, 3)), roadMarkArrows),
    ];
    roadParts.push(...parts);
    roadGroup.add(...parts);
  };
  /** Draws every road again (an approved line replaced one): the merged road meshes are rebuilt from roads.features. */
  const rebuildRoads = () => {
    for (const part of roadParts.splice(0)) {
      part.removeFromParent();
      part.geometry.dispose();
    }
    buildRoads(roads.features);
  };
  buildRoads(roads.features);
  // Dead ends (no exit) on road ends: markers, tooltips and, on a selected road, the end handles (dead-ends.ts).
  const screenOf = ([lon, lat]: [number, number]) => {
    const q = project([lon, lat]);
    const v = world(q.x, q.y, (elevation(q.x, q.y) > 0 ? 40 : 0) + 1.5).project(camera);
    if (v.z < -1 || v.z > 1) return null;
    return { x: ((v.x + 1) * innerWidth) / 2, y: ((1 - v.y) * innerHeight) / 2 };
  };
  const deadEnds = mountDeadEnds({
    root: ui,
    toScreen: screenOf,
    roads: () => roads.features as Feature[],
    shown: () => options.roadsVisible() && !utilities.cutaway,
    session,
    requestDraw,
  });
  void deadEnds.loadPending();
  // Road closures: hatching and barriers on closed parts, and the closures panel (closures.ts).
  const groundOf = (clientX: number, clientY: number): [number, number] | null => {
    const rect = canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, (-(clientY - rect.top) / rect.height) * 2 + 1), camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!hit) return null;
    const local = legacy.worldToLocal(hit.clone());
    return [local.x / meta.kx + meta.lon0, -local.z / meta.ky + meta.lat0];
  };
  const closures = mountClosures({
    root: ui,
    toScreen: screenOf,
    ground: groundOf,
    roads: () => roads.features as Feature[],
    shown: () => options.roadsVisible() && !utilities.cutaway,
    session,
    requestDraw,
  });
  void closures.loadPending();
  text(find('counts'), 'map.hud.counts', {
    buildings: options.buildingCount,
    trees: treeCount,
  });
  const referenceCount = el('p', 'map.hud.searchable', { count: entities.length }, 'hud-meta');
  hud.append(referenceCount);
  const input = find<HTMLInputElement>('height');
  input.oninput = () => {
    heightFactor = Number(input.value);
    find('factor').textContent = heightFactor.toFixed(1) + '×';
    treeGroup.scale.y = heightFactor;
    options.setHeight(heightFactor);
    update();
    requestDraw();
  };
  /*
   * Network analysis (GET/POST /networks/outage/*): the segments and nodes as the map drew them, with their database
   * ids, end nodes and heights. In the field app's embedded map it is the view-only "Service status" switch.
   */
  const asType = (value: unknown): UtilityType => {
    const upper = String(value || '').toUpperCase();
    return (UTILITY_TYPES as readonly string[]).includes(upper) ? (upper as UtilityType) : 'WATER';
  };
  const partsById = new Map<string, NetworkEdge[]>();
  for (const edge of managedNetworkEdges) {
    const id = edge.id.slice(0, edge.id.lastIndexOf(':'));
    const list = partsById.get(id) ?? [];
    list.push(edge);
    partsById.set(id, list);
  }
  const nodeById = new Map(managedNetworkNodes.map((node) => [node.id, node]));
  const analysisSegments: AnalysisSegment[] = [],
    analysisNodes: AnalysisNode[] = [];
  // Not built yet (PLANNED): left out of the analysis, as on the API (networks/outage/outage.config.ts NOT_BUILT_STATUSES).
  for (const feature of managedUtilityFeatures) {
    const props = feature.properties ?? {},
      id = String(feature.id || '');
    if (!id || !feature.geometry || props.status === 'PLANNED') continue;
    const kind = kindOf(props.utilityType);
    if (props.kind === 'network-segment') {
      const parts = partsById.get(id) ?? [];
      if (!parts.length) continue;
      analysisSegments.push({
        id,
        utilityType: asType(props.utilityType),
        kind,
        externalId: props.externalId ? String(props.externalId) : null,
        assetKind: String(props.assetKind || 'PIPE'),
        fromNodeId: props.fromNodeId ? String(props.fromNodeId) : null,
        toNodeId: props.toNodeId ? String(props.toNodeId) : null,
        lengthM: Number(props.lengthMeters) || parts.reduce((sum, part) => sum + part.length, 0),
        parts: parts.map((part) => ({
          from: part.from,
          to: part.to,
          fromHeight: part.fromHeight,
          toHeight: part.toHeight,
        })),
      });
    } else if (props.kind === 'network-node' && feature.geometry.type === 'Point') {
      const node = nodeById.get(id);
      if (!node) continue;
      analysisNodes.push({
        id,
        utilityType: asType(props.utilityType),
        kind,
        externalId: props.externalId ? String(props.externalId) : null,
        nodeKind: String(props.nodeKind || 'JUNCTION'),
        point: node.point,
        level: NETWORKS[kind].overhead ? node.height : -node.depth,
        isSource: Boolean(props.isSource),
      });
    }
  }
  const buildingByAsset = new Map<string, Entity>();
  for (const entity of entities) {
    if (!entity.tags.building) continue;
    const asset = String(entity.feature.properties?.cityAssetId || '');
    if (asset) buildingByAsset.set(asset, entity);
    buildingByAsset.set(String(entity.feature.id || ''), entity);
    buildingByAsset.set(externalIdOf(entity), entity);
    if (entity.tags.full_id) buildingByAsset.set(String(entity.tags.full_id), entity);
  }
  /** Buildings faded for the network X-ray, colour overlays included. */
  const setFaded = (faded: boolean) => {
    options.setBuildingsFaded?.(faded);
    for (const group of [plainGroup, overlayGroup])
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          const value = object.material as THREE.Material;
          value.transparent = faded;
          value.opacity = faded ? 0.18 : 1;
          value.depthWrite = !faded;
          value.needsUpdate = true;
        }
      });
    requestDraw();
  };
  /**
   * These buildings' footprints (by city asset ID or external ID): a tint over the undamaged ones and a rim around the
   * roof edge of the damaged ones (the network analysis and the tower what-if outline buildings with them).
   */
  const footprints = (list: { id: string; externalId: string | null }[]) => {
    // Undamaged buildings: a violet extrusion over the footprint. Damaged ones keep their damage colour and get a
    // violet band instead: flat along the roof edge (seen from above) with a short skirt down the walls (seen from the side).
    const parts: THREE.BufferGeometry[] = [],
      band: number[] = [];
    for (const item of list) {
      const entity = buildingByAsset.get(item.id) ?? (item.externalId ? buildingByAsset.get(item.externalId) : undefined);
      if (!entity?.feature.geometry) continue;
      const depth = Math.max(entity.height * heightFactor, 2) + 0.4,
        top = entity.ground + 0.1 + depth,
        damaged = damageColor(entity.feature.properties?.damagePercent) !== null;
      for (const rings of polygonsOf(entity.feature.geometry)) {
        if (!rings[0]?.length) continue;
        if (!damaged) {
          const shape = new THREE.Shape(rings[0].map(project));
          for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole.map(project)));
          const overlay = new THREE.ExtrudeGeometry(shape, {
            depth,
            bevelEnabled: false,
          });
          overlay.rotateX(-Math.PI / 2);
          overlay.translate(0, entity.ground + 0.1, 0);
          parts.push(overlay);
          continue;
        }
        const ring = rings[0].map(project);
        let twice = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) twice += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
        const side = twice >= 0 ? 1 : -1;
        const width = 0.9,
          skirt = Math.min(1.6, depth);
        for (let i = 1; i < ring.length; i++) {
          const a = ring[i - 1],
            b = ring[i],
            dx = b.x - a.x,
            dy = b.y - a.y,
            length = Math.hypot(dx, dy);
          if (length < 0.05) continue;
          const nx = (dy / length) * side,
            ny = (-dx / length) * side; // outward
          const quad = (p: number[][]) => band.push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]);
          const at = (x: number, y: number, h: number) => [x, h, -y];
          quad([
            at(a.x - (nx * width) / 2, a.y - (ny * width) / 2, top + 0.06),
            at(b.x - (nx * width) / 2, b.y - (ny * width) / 2, top + 0.06),
            at(b.x + (nx * width) / 2, b.y + (ny * width) / 2, top + 0.06),
            at(a.x + (nx * width) / 2, a.y + (ny * width) / 2, top + 0.06),
          ]);
          quad([
            at(a.x + nx * 0.08, a.y + ny * 0.08, top + 0.06),
            at(b.x + nx * 0.08, b.y + ny * 0.08, top + 0.06),
            at(b.x + nx * 0.08, b.y + ny * 0.08, top - skirt),
            at(a.x + nx * 0.08, a.y + ny * 0.08, top - skirt),
          ]);
        }
      }
    }
    const tint = parts.length ? mergeGeometries(parts) : null;
    parts.forEach((part) => part.dispose());
    const rim = band.length ? new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(band, 3)) : null;
    return { tint, rim };
  };
  const analysis =
    analysisSegments.length && session.can('networks.view')
      ? mountNetworkAnalysis({
          ui,
          group: legacy,
          session,
          models: managedNetworkModels,
          camera,
          canvas,
          segments: analysisSegments,
          nodes: analysisNodes,
          sampleData: sampleNetworks,
          embedded: Boolean(options.onSelect),
          requestDraw,
          setFaded,
          focus: (x, height, y, distance) => options.focus(world(x, y, height).toArray() as [number, number, number], distance),
          footprints,
          onAffectedChange: () => {
            if (selected && info.style.display !== 'none') select(selected);
          },
        })
      : null;
  // Telecom towers and the coverage estimate: only for people who may see them (src/lib/access.ts), in the console
  // and in the field app's embedded map (the "Show tower labels" switch goes in the Layers panel of both).
  const towers = session.access.canSeeTowers
    ? mountTowers({
        ui,
        group: legacy,
        session,
        canvas,
        camera,
        project: (longitude, latitude) => {
          const point = project([longitude, latitude]);
          return [point.x, point.y];
        },
        unproject: (x, y) => [x / meta.kx + meta.lon0, y / meta.ky + meta.lat0],
        groundAt: (x, y) => elevation(x, y),
        requestDraw,
        focus: (x, height, y, distance) => options.focus(world(x, y, height).toArray() as [number, number, number], distance),
        footprints,
        layersPanel: root.querySelector<HTMLElement>('[data-voxel-model-panel]'),
      })
    : null;
  // The Networks panel's X-ray switch and the analysis panel's stay in step; its type chips show or hide source marks too.
  if (analysis) {
    const setXray = managedNetworkModels.setXray.bind(managedNetworkModels);
    managedNetworkModels.setXray = (enabled: boolean) => {
      setXray(enabled);
      analysis.setXray(enabled);
    };
    for (const chipButton of ui.querySelectorAll<HTMLButtonElement>('#utility-panel .network-chip'))
      chipButton.addEventListener('click', () => analysis.syncVisibility());
  }
  const utilities = {
    cutaway: false,
    handlePick: (ray: THREE.Raycaster) => (towers?.handlePick(ray) ?? false) || (analysis?.handlePick(ray) ?? false),
    dispose: () => {
      towers?.dispose();
      analysis?.dispose();
    },
  };
  const cleanupInterface = createMapInterface(ui, root);
  const cleanupWorkspace = mountViewerInterface(ui, root);
  let selected: Entity | undefined;
  const status = find('status');
  function update() {
    if (disposed) return;
    legacy.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const occupied: { x: number; y: number }[] = [];
    for (const entity of named) {
      entity.label!.style.display = 'none';
      entity.position.copy(world(entity.x, entity.y, entity.ground + entity.height * heightFactor + 4));
    }
    if (names && !cutaway) {
      let shown = 0;
      for (const entity of [...named].sort((a, b) => a.position.distanceToSquared(camera.position) - b.position.distanceToSquared(camera.position))) {
        if (shown >= 55) break;
        const p = entity.position.clone().project(camera);
        if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
        const x = ((p.x + 1) * innerWidth) / 2,
          y = ((1 - p.y) * innerHeight) / 2;
        if (y < 120 || (!hud.hidden && x > innerWidth - 335) || occupied.some((o) => Math.abs(o.x - x) < 155 && Math.abs(o.y - y) < 32)) continue;
        occupied.push({ x, y });
        const label = entity.label!;
        label.style.display = 'block';
        label.style.left = x + 'px';
        label.style.top = y + 'px';
        shown++;
      }
    }
    roadGroup.visible = options.roadsVisible();
    deadEnds.update();
    closures.update();
    landGroup.visible = !cutaway && options.groundVisible();
    greenGroup.visible = !cutaway && options.greenVisible();
    serviceGroup.visible = services && !cutaway;
    syncOverlays();
    const altitude = Math.round(camera.position.y);
    if (status.dataset.altitude !== String(altitude)) {
      status.dataset.altitude = String(altitude);
      text(status, 'map.hud.altitude', { value: altitude });
    }
    if (selected) selection.position.y = selected.ground + 0.3;
    towers?.placeBadges();
  }
  update();
  requestDraw();
  // Deep link (DESIGN.md §12): ?focus=<external ID, e.g. way/123> selects that building and flies to it ("View on map" in the console).
  const focusId = new URLSearchParams(window.location.search).get('focus');
  // Console links: ?focus=analysis opens the network analysis; towers, tower:new and tower:<id> the telecom panel.
  if (focusId === 'analysis' && analysis) analysis.panel.open = true;
  else if (focusId === 'towers' || focusId?.startsWith('tower:')) towers?.focusParam(focusId);
  else if (focusId) {
    const target = entities.find(
      (e) =>
        String(e.feature.id) === focusId ||
        e.tags.full_id === focusId ||
        Boolean(e.tags.osm_type && e.tags.osm_id && `${e.tags.osm_type}/${e.tags.osm_id}` === focusId),
    );
    if (target) {
      select(target);
      const p = world(target.x, target.y, target.ground + target.height * heightFactor);
      window.setTimeout(() => {
        if (!disposed) options.focus(p.toArray() as [number, number, number], 140);
      }, 300);
    }
  }
  listeners.push(
    subscribeLanguage(() => {
      renderLabels();
      if (selected && info.style.display !== 'none') select(selected);
      if (search.value.trim()) runSearch();
      update();
      requestDraw();
    }),
  );
  return {
    entities,
    utilities,
    ui,
    update,
    /** Every road on the map (source data and roads from the console), for snapping when drawing a new one. */
    roadFeatures: () => roads.features as Feature[],
    /** Closes the selected record's card (editing a shape starts with the map clear). */
    closeInfo() {
      info.style.display = 'none';
      selection.visible = false;
      requestDraw();
    },
    /** Dead-end markers on or off (the toggle under the roads layer). */
    setDeadEndsVisible: (value: boolean) => deadEnds.setVisible(value),
    deadEndsVisible: () => deadEnds.visible,
    /** Closure hatching and barriers on or off (the toggle under the roads layer). */
    setClosuresVisible: (value: boolean) => closures.setVisible(value),
    closuresVisible: () => closures.visible,
    /** A map click while the closure form is open (true: handled, select nothing). */
    closureClick: (clientX: number, clientY: number) => closures.click(clientX, clientY),
    /** Building footprints on the map, for snapping a footprint being edited. */
    buildingFeatures: () => entities.filter((entity) => entity.tags.building).map((entity) => entity.feature),
    /** Imported buildings an approved data edit changed (VoxelCity re-voxelizes them when the model has loaded). */
    editedBuildings: () => editedBuildings,
    /** A building or road by its city asset ID, external ID (way/123) or feature ID, for editing from the console. */
    editTarget(entity: 'building' | 'road', ...ids: string[]): EditTarget | null {
      const wanted = new Set(ids.filter(Boolean));
      const match = entities.find(
        (e) =>
          (entity === 'building' ? Boolean(e.tags.building) : Boolean(e.tags.highway)) &&
          (wanted.has(String(e.feature.properties?.cityAssetId || e.feature.properties?.assetId || '')) ||
            wanted.has(String(e.feature.id)) ||
            wanted.has(String(e.tags.full_id || '')) ||
            wanted.has(externalIdOf(e))),
      );
      if (!match) return null;
      return {
        entity,
        assetId: String(match.feature.properties?.cityAssetId || match.feature.properties?.assetId || '') || null,
        externalId: externalIdOf(match),
        featureId: String(match.feature.id || ''),
        geometry: match.feature.geometry,
      };
    },
    /**
     * An approved data edit (announced by the review queue): the feature takes the new geometry and data; a road is
     * redrawn. Returns the building's geometry before the change, for re-voxelizing, or null.
     */
    applyApproved(entityType: string, record: Record<string, unknown>): { key: string; before: Feature['geometry'] } | null {
      const ids = new Set([String(record.externalId || ''), String(record.id || '')].filter(Boolean));
      const target = entities.find(
        (e) =>
          (entityType === 'road' ? Boolean(e.tags.highway) : Boolean(e.tags.building)) &&
          (ids.has(String(e.feature.id)) ||
            ids.has(externalIdOf(e)) ||
            ids.has(String(e.feature.properties?.cityAssetId || e.feature.properties?.assetId || ''))),
      );
      if (!target || !record.geometry) return null;
      const before = target.feature.geometry;
      target.feature.geometry = record.geometry as Feature['geometry'];
      const tags = getTags(target.feature.properties);
      if (record.name) tags['name:en'] = String(record.name);
      if (record.nameAr) tags['name:ar'] = String(record.nameAr);
      if (entityType === 'road') {
        const road = roads.features.find((feature) => String(feature.id || '') === String(target.feature.id || ''));
        if (road) {
          road.geometry = record.geometry as Feature['geometry'];
          road.properties = { ...road.properties, assetId: record.id, deadEnd: record.deadEnd ?? 'NONE', deadEndNote: record.deadEndNote ?? null };
        }
        void deadEnds.loadPending();
        void closures.refreshRoad(String(record.id), record.externalId ? String(record.externalId) : null);
        rebuildRoads();
        requestDraw();
        return null;
      }
      if (record.levels != null) tags['building:levels'] = String(record.levels);
      if (record.heightMeters != null) tags.height = String(record.heightMeters);
      requestDraw();
      return { key: String(target.feature.id || ''), before };
    },
    /** A road saved in the console while this map is open: drawn now, without reloading the map. */
    addRoad(feature: Feature) {
      const id = String(feature.id || '');
      if (id && roads.features.some((item) => String(item.id || '') === id)) return;
      roads.features.push(feature);
      buildRoads([feature]);
      requestDraw();
    },
    /** Selects a building by its city asset ID or external ID (way/123) and flies to it; false when it is not on the map. */
    focusBuilding(...ids: string[]) {
      const wanted = new Set(ids.filter(Boolean));
      const target = entities.find(
        (e) =>
          e.tags.building &&
          (wanted.has(String(e.feature.properties?.cityAssetId || '')) ||
            wanted.has(String(e.feature.id)) ||
            wanted.has(String(e.tags.full_id || '')) ||
            wanted.has(externalIdOf(e))),
      );
      if (!target) return false;
      select(target, false);
      const p = world(target.x, target.y, target.ground + target.height * heightFactor);
      options.focus(p.toArray() as [number, number, number], 140);
      return true;
    },
    /**
     * Centre and size (scene metres) of an area: a longitude/latitude box when given (the field app sends the extent of
     * the engineer's buildings), otherwise the buildings the API returned a record for (also limited to their areas).
     */
    extent(bounds?: [number, number, number, number]) {
      const points = bounds
        ? [
            [bounds[0], bounds[1]],
            [bounds[2], bounds[3]],
          ].map(([lon, lat]) => {
            const q = project([lon, lat]);
            return world(q.x, q.y, 0);
          })
        : entities.filter((e) => e.tags.building && e.feature.properties?.cityAssetId).map((e) => world(e.x, e.y, e.ground));
      if (!points.length) return null;
      const box = new THREE.Box3().setFromPoints(points),
        center = box.getCenter(new THREE.Vector3()),
        size = box.getSize(new THREE.Vector3());
      return {
        center: [center.x, 0, center.z] as [number, number, number],
        span: Math.max(size.x, size.z),
      };
    },
    surfaceMaterials() {
      const result = new Set<THREE.Material>();
      for (const group of [landGroup, roadGroup, greenGroup])
        group.traverse((object) => {
          if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
            const list = Array.isArray(object.material) ? object.material : [object.material];
            list.forEach((m) => result.add(m));
          }
        });
      return [...result];
    },
    handlePick(ray: THREE.Raycaster) {
      if (utilities.handlePick(ray)) {
        info.style.display = 'none';
        selection.visible = false;
        requestDraw();
        return true;
      }
      if (utilities.cutaway) return false;
      const hit = ray.intersectObjects(options.solidObjects(), true)[0];
      if (!hit) return false;
      const p = legacy.worldToLocal(hit.point.clone());
      let best: Entity | undefined,
        distance = Infinity;
      const tolerance = options.pickTolerance ?? 3;
      // Embedded (wider tolerance for fingers): a building near the tap wins over a street or a land area.
      const candidates = options.onSelect ? entities.filter((entity) => entity.tags.building) : entities;
      for (const pass of options.onSelect ? [candidates, entities] : [entities]) {
        for (const entity of pass) {
          const [a, b, c, d] = entity.bounds;
          if (p.x < a - tolerance || p.x > c + tolerance || -p.z < b - tolerance || -p.z > d + tolerance) continue;
          const delta = (entity.x - p.x) ** 2 + (entity.y + p.z) ** 2;
          if (delta < distance) {
            distance = delta;
            best = entity;
          }
        }
        if (best) break;
      }
      if (best) {
        selected = best;
        select(best);
        return true;
      }
      return false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(searchTimer);
      cleanupSheet();
      listeners.forEach((stop) => stop());
      cleanupLabelWheel();
      cleanupWorkspace();
      cleanupInterface();
      cleanupNetworkPanel();
      deadEnds.dispose();
      closures.dispose();
      utilities.dispose();
      managedNetworkModels.dispose();
      legacy.traverse((object) => {
        if (object instanceof THREE.InstancedMesh) object.dispose();
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((m) => m.dispose());
        }
      });
      legacy.removeFromParent();
      ui.remove();
    },
  };
}

/**
 * Graphite & Olive bottom sheet for the building panel on phones (DESIGN.md §11): peek, half and full states.
 * Drag the grip or the header to move it (transform only), release to snap; press the grip to cycle; drag below
 * peek to close. On wider screens the same panel is a floating card and this does nothing.
 */
function mountInfoSheet(info: HTMLElement) {
  const phone = matchMedia('(max-width: 767.98px)');
  const order = ['peek', 'half', 'full'];
  const offsetOf = (state: string) => {
    const height = info.offsetHeight;
    return state === 'full' ? 0 : state === 'half' ? height * 0.5 : Math.max(0, height - 148);
  };
  let start: { y: number; base: number; id: number } | null = null,
    moved = false;
  const down = (event: PointerEvent) => {
    const target = event.target as HTMLElement;
    if (!phone.matches || !target.closest('.info-grip,.info-head') || target.closest('.info-head-actions')) return;
    start = {
      y: event.clientY,
      base: offsetOf(info.dataset.sheet || 'half'),
      id: event.pointerId,
    };
    moved = false;
    info.dataset.dragging = 'true';
  };
  const move = (event: PointerEvent) => {
    if (!start || event.pointerId !== start.id) return;
    const dy = event.clientY - start.y;
    if (Math.abs(dy) > 4) moved = true;
    info.style.setProperty('--sheet-drag', `${Math.max(-start.base, dy)}px`);
  };
  const up = (event: PointerEvent) => {
    if (!start || event.pointerId !== start.id) return;
    const position = start.base + Math.max(-start.base, event.clientY - start.y);
    start = null;
    delete info.dataset.dragging;
    info.style.removeProperty('--sheet-drag');
    if (!moved) return;
    if (position > offsetOf('peek') + 64) {
      info.querySelector<HTMLButtonElement>('.info-close')?.click();
      return;
    }
    info.dataset.sheet = order.reduce((best, state) => (Math.abs(offsetOf(state) - position) < Math.abs(offsetOf(best) - position) ? state : best), 'half');
    info.dataset.minimized = String(info.dataset.sheet === 'peek');
    window.setTimeout(() => {
      moved = false;
    }, 0);
  };
  const click = (event: MouseEvent) => {
    if (!(event.target as HTMLElement).closest('.info-grip')) return;
    if (moved) {
      event.preventDefault();
      return;
    }
    const next = order[(order.indexOf(info.dataset.sheet || 'half') + 1) % order.length];
    info.dataset.sheet = next;
    info.dataset.minimized = String(next === 'peek');
  };
  info.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  info.addEventListener('click', click);
  return () => {
    info.removeEventListener('pointerdown', down);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    info.removeEventListener('click', click);
  };
}
