/**
 * The 3D model export: the city as the 3D map shows it, as glTF 2.0 (metres, y up, x east, z south, from the city
 * models' origin in EPSG:32637).
 *
 * Layout: one root node "aleppo-map" (placement and notices in its extras) with a group per layer. Buildings sit in
 * 250 m tiles, one named node per building with its record in extras (selectable in Blender); a building is one
 * primitive whose material is its map colour, and materials are shared by colour. Roads, green areas and networks are
 * merged per material inside each tile. The grand mosque is the project's own reconstruction and replaces its voxel
 * building; the citadel model is a third-party model without a redistribution licence, so the voxel citadel is
 * exported unless the server allows third-party models (EXPORT_THIRD_PARTY_MODELS=true).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document, NodeIO, type Material, type Node } from '@gltf-transform/core';
import { mergeDocuments, unpartition } from '@gltf-transform/functions';
import { linesOf, MODEL_ORIGIN, pointOf, polygonsOf, toLocal, utm37ToWgs84 } from './geo.js';
import { MeshData } from './mesh.js';
import { buildingColor, LAYER_COLORS, linearColor, NETWORK_STYLE, OPERATOR_HEX } from './palette.js';
import { buildingHeight, surface, voxelize, type Footprint } from './voxel.js';
import { OSM_ATTRIBUTION, SAMPLE_NOTICE } from './osm-writer.js';
import type { ExportArea, ExportBuilding, ExportData } from './export-data.js';

export const TILE_METRES = 250;
export const MOSQUE_SOURCE_ID = 'relation/71855';
export const CITADEL_REPLACED_ID = 'way/315851701';

export type ModelOptions = {
  resolution: 1 | 2 | 5;
  damageColors: boolean;
  area: ExportArea;
  /** frontend/public (city models, green areas, mosque and citadel files). */
  assetsDir: string | null;
  thirdPartyModels: boolean;
  generatedAt: string;
};

export type Placement = {
  crs: 'EPSG:32637';
  units: 'metres';
  up: 'y';
  axes: string;
  origin_epsg32637: [number, number];
  origin_wgs84: [number, number];
  resolution_metres: number;
  area: ExportArea;
  extent_wgs84: [number, number, number, number] | null;
  damage_colours: boolean;
  pending_values: boolean;
  layers: string[];
  skipped: { layer: string; reason: string }[];
  counts: Record<string, number>;
  notice: string;
  attribution: string[];
  generated_at: string;
  ground: string;
};

type Progress = (fraction: number, stage: string) => void;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const roadWidth: Record<string, number> = {
  MOTORWAY: 14,
  TRUNK: 12,
  PRIMARY: 10,
  SECONDARY: 9,
  TERTIARY: 7,
  RESIDENTIAL: 5,
  LIVING_STREET: 4,
  SERVICE: 4,
  PEDESTRIAN: 4,
  FOOTWAY: 2,
  TRACK: 3,
  OTHER: 4,
};

export class ModelBuilder {
  readonly doc = new Document();
  private buffer = this.doc.createBuffer('city');
  private scene = this.doc.createScene('Aleppo');
  private materials = new Map<string, Material>();
  readonly root: Node;
  readonly counts: Record<string, number> = { buildings: 0, emptyBuildings: 0, roads: 0, networkSegments: 0, towers: 0, triangles: 0 };

  constructor(name = 'aleppo-map') {
    this.root = this.doc.createNode(name);
    this.scene.addChild(this.root);
  }

  material(hex: string, name?: string): Material {
    const key = hex.toLowerCase();
    let material = this.materials.get(key);
    if (!material) {
      material = this.doc
        .createMaterial(name ?? `colour ${key}`)
        .setBaseColorFactor(linearColor(key))
        .setRoughnessFactor(0.9)
        .setMetallicFactor(0)
        .setDoubleSided(true);
      this.materials.set(key, material);
    }
    return material;
  }

  group(name: string, parent: Node = this.root, extras?: Record<string, unknown>): Node {
    const node = this.doc.createNode(name);
    if (extras) node.setExtras(extras);
    parent.addChild(node);
    return node;
  }

  /** A node with one mesh made of one primitive per (material, mesh data) pair. */
  meshNode(name: string, parent: Node, parts: { mesh: MeshData; hex: string }[], extras?: Record<string, unknown>): Node | null {
    const filled = parts.filter((part) => !part.mesh.empty);
    if (!filled.length) return null;
    const mesh = this.doc.createMesh(name);
    for (const { mesh: data, hex } of filled) {
      const position = this.doc.createAccessor().setType('VEC3').setArray(new Float32Array(data.positions)).setBuffer(this.buffer);
      const normal = this.doc.createAccessor().setType('VEC3').setArray(new Float32Array(data.normals)).setBuffer(this.buffer);
      const indices = this.doc
        .createAccessor()
        .setType('SCALAR')
        .setArray(data.vertexCount > 65535 ? new Uint32Array(data.indices) : new Uint16Array(data.indices))
        .setBuffer(this.buffer);
      mesh.addPrimitive(
        this.doc.createPrimitive().setAttribute('POSITION', position).setAttribute('NORMAL', normal).setIndices(indices).setMaterial(this.material(hex)),
      );
      this.counts.triangles += data.indices.length / 3;
    }
    const node = this.doc.createNode(name).setMesh(mesh);
    if (extras) node.setExtras(extras);
    parent.addChild(node);
    return node;
  }

  /** A glTF/GLB file of another model, merged in as a child group at a translation. */
  async mergeModel(file: string, name: string, translation: [number, number, number], extras: Record<string, unknown>) {
    const source = await new NodeIO().readBinary(new Uint8Array(await readFile(file)));
    const sourceScene = source.getRoot().getDefaultScene() ?? source.getRoot().listScenes()[0];
    const children = sourceScene ? sourceScene.listChildren() : [];
    const map = mergeDocuments(this.doc, source);
    const group = this.group(name, this.root, extras).setTranslation(translation);
    for (const child of children) {
      const merged = map.get(child) as Node | undefined;
      if (merged) group.addChild(merged);
    }
    if (sourceScene) (map.get(sourceScene) as { dispose(): void } | undefined)?.dispose();
  }

  async finish() {
    await this.doc.transform(unpartition());
  }
}

/** Local east/north metres of a WGS84 polygon set. */
const footprintOf = (geometry: unknown): Footprint => polygonsOf(geometry).map((rings) => rings.map((ring) => ring.map(([lon, lat]) => toLocal(lon, lat))));
const tileOf = (east: number, north: number) => [Math.floor(east / TILE_METRES), Math.floor(north / TILE_METRES)] as const;
const tileName = (layer: string, [tx, ty]: readonly [number, number]) => `${layer} tile E${tx * TILE_METRES} N${ty * TILE_METRES}`;

function buildingExtras(building: ExportBuilding, extra: Record<string, unknown> = {}) {
  return {
    aleppo: {
      id: building.id,
      externalId: building.externalId,
      name: building.name,
      nameAr: building.nameAr,
      damagePercent: building.damagePercent,
      condition: building.condition,
      status: building.status,
      use: building.use,
      heritageProtected: building.heritageProtected,
      district: building.district,
      pending: building.pending || undefined,
      ...(building.repairCost !== undefined ? { repairCost: building.repairCost, costCurrency: building.costCurrency } : {}),
      ...(building.note !== undefined ? { note: building.note } : {}),
      ...extra,
    },
  };
}

/** The extent (local metres, [minE, minN, maxE, maxN]) the ground and green areas cover. */
function extentOf(data: ExportData, area: ExportArea): [number, number, number, number] | null {
  if (area.kind === 'bbox') {
    const [w, s, e, n] = area.bbox;
    const a = toLocal(w, s),
      b = toLocal(e, n),
      c = toLocal(w, n),
      d = toLocal(e, s);
    return [Math.min(a[0], c[0]), Math.min(a[1], d[1]), Math.max(b[0], d[0]), Math.max(b[1], c[1])];
  }
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (lon: number, lat: number) => {
    const [x, y] = toLocal(lon, lat);
    box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  };
  for (const building of data.buildings) for (const rings of polygonsOf(building.geometry)) for (const [lon, lat] of rings[0] ?? []) add(lon, lat);
  for (const road of data.roads) for (const line of linesOf(road.geometry)) for (const [lon, lat] of line) add(lon, lat);
  for (const segment of data.segments) for (const line of linesOf(segment.geometry)) for (const [lon, lat] of line) add(lon, lat);
  for (const tower of data.towers) add(tower.longitude, tower.latitude);
  return Number.isFinite(box[0]) ? box : null;
}

type ModelManifest = { anchor_projected: [number, number] };
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function buildModel(
  data: ExportData,
  options: ModelOptions,
  progress: Progress = () => {},
): Promise<{ builder: ModelBuilder; placement: Placement }> {
  const builder = new ModelBuilder();
  const S = options.resolution;
  const skipped = [...data.skipped];
  const layers = new Set(data.layers);
  const extent = extentOf(data, options.area);

  // The grand mosque and the citadel replace their voxel buildings only when they are in the export.
  const ids = new Set(data.buildings.map((b) => b.externalId));
  let mosque = layers.has('mosque') && ids.has(MOSQUE_SOURCE_ID);
  let citadel = layers.has('citadel') && ids.has(CITADEL_REPLACED_ID);
  if (layers.has('mosque') && !ids.has(MOSQUE_SOURCE_ID)) skipped.push({ layer: 'mosque', reason: 'not in the chosen area or your neighbourhoods' });
  if (citadel && !options.thirdPartyModels) {
    skipped.push({ layer: 'citadel', reason: 'third-party citadel model has no redistribution licence; the voxel citadel is exported instead' });
    citadel = false;
  }
  if ((mosque || citadel) && !options.assetsDir) {
    skipped.push({ layer: mosque ? 'mosque' : 'citadel', reason: 'map assets folder not configured (MAP_ASSETS_DIR)' });
    mosque = citadel = false;
  }
  const replaced = new Set([...(mosque ? [MOSQUE_SOURCE_ID] : []), ...(citadel ? [CITADEL_REPLACED_ID] : [])]);

  // Buildings, one node each, in 250 m tiles.
  if (layers.has('buildings')) {
    const group = builder.group('buildings');
    const tiles = new Map<string, Node>();
    let index = 0;
    for (const building of data.buildings) {
      if (++index % 400 === 0) {
        progress(0.05 + 0.6 * (index / data.buildings.length), 'buildings');
        await tick();
      }
      if (building.externalId && replaced.has(building.externalId)) continue;
      const footprint = footprintOf(building.geometry);
      if (!footprint.length) continue;
      const voxels = voxelize(footprint, buildingHeight(building.heightMeters, building.levels), S);
      const anchor = voxels.cells[0] ?? [Math.floor(footprint[0][0][0][0] / S), Math.floor(footprint[0][0][0][1] / S)];
      const tile = tileOf(anchor[0] * S, anchor[1] * S);
      const key = tile.join(',');
      let parent = tiles.get(key);
      if (!parent) tiles.set(key, (parent = builder.group(tileName('buildings', tile), group)));
      const label = `${building.nameAr ?? building.name ?? 'building'} · ${building.externalId ?? building.id}`;
      const color = buildingColor({ tags: building.tags, damagePercent: building.damagePercent, displayColor: building.displayColor }, options.damageColors);
      const node = builder.meshNode(label, parent, [{ mesh: surface(voxels), hex: color }], buildingExtras(building, { colour: color }));
      if (node) builder.counts.buildings++;
      else {
        // Too small for one cell at this resolution (the map draws nothing either): kept as an empty named node.
        builder.group(label, parent, buildingExtras(building, { subvoxel: true }));
        builder.counts.emptyBuildings++;
      }
    }
  }

  // Ground: flat at z = 0 (there is no terrain elevation source), slightly below the streets.
  if (layers.has('ground') && extent) {
    const margin = 20;
    const mesh = new MeshData();
    const [x0, y0, x1, y1] = [extent[0] - margin, extent[1] - margin, extent[2] + margin, extent[3] + margin];
    mesh.quad([x0, -0.05, -y0], [x1, -0.05, -y0], [x1, -0.05, -y1], [x0, -0.05, -y1], [0, 1, 0]);
    builder.meshNode('ground', builder.root, [{ mesh, hex: LAYER_COLORS.ground }], {
      aleppo: { flat: true, note: 'No terrain elevation source: the ground is flat.' },
    });
  }
  progress(0.68, 'ground');

  // Green areas: the city model's green.bin (triangles in the same frame), clipped to the extent.
  if (layers.has('green')) {
    const file = options.assetsDir ? join(options.assetsDir, `aleppo-model-${S}m`, 'green.bin') : null;
    const bytes = file ? await readFile(file).catch(() => null) : null;
    if (!bytes || bytes.byteLength % 36) skipped.push({ layer: 'green', reason: 'green areas file not found (MAP_ASSETS_DIR)' });
    else if (extent) {
      const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      const group = builder.group('green-areas');
      const tiles = new Map<string, MeshData>();
      for (let i = 0; i < values.length; i += 9) {
        const cx = (values[i] + values[i + 3] + values[i + 6]) / 3,
          cn = -(values[i + 2] + values[i + 5] + values[i + 8]) / 3;
        if (cx < extent[0] || cx > extent[2] || cn < extent[1] || cn > extent[3]) continue;
        const key = tileOf(cx, cn).join(',');
        let mesh = tiles.get(key);
        if (!mesh) tiles.set(key, (mesh = new MeshData()));
        const p = (j: number) => [values[i + j], Math.max(values[i + j + 1], 0.02), values[i + j + 2]];
        mesh.triangle(p(0), p(3), p(6));
      }
      for (const [key, mesh] of tiles)
        builder.meshNode(tileName('green', key.split(',').map(Number) as [number, number]), group, [{ mesh, hex: LAYER_COLORS.green }]);
    }
  }
  progress(0.72, 'green');

  // Roads: flat ribbons just above the ground, merged per tile.
  if (layers.has('roads')) {
    const group = builder.group('roads');
    const tiles = new Map<string, MeshData>();
    for (const road of data.roads) {
      for (const line of linesOf(road.geometry)) {
        const points = line.map(([lon, lat]) => toLocal(lon, lat)).map(([e, n]) => [e, -n] as [number, number]);
        if (points.length < 2) continue;
        const key = tileOf(points[0][0], -points[0][1]).join(',');
        let mesh = tiles.get(key);
        if (!mesh) tiles.set(key, (mesh = new MeshData()));
        mesh.ribbon(points, road.widthMeters ?? roadWidth[road.roadClass] ?? 4, 0.03);
      }
      builder.counts.roads++;
    }
    for (const [key, mesh] of tiles)
      builder.meshNode(tileName('roads', key.split(',').map(Number) as [number, number]), group, [{ mesh, hex: LAYER_COLORS.roads }]);
  }
  progress(0.76, 'roads');

  // Networks: tubes at their depth or height, one group per utility type, merged per tile.
  if (layers.has('networks')) {
    const group = builder.group('utility-networks', builder.root, { aleppo: { sampleData: true, notice: SAMPLE_NOTICE } });
    const byType = new Map<string, Map<string, MeshData>>();
    const meshFor = (type: string, east: number, north: number) => {
      let tiles = byType.get(type);
      if (!tiles) byType.set(type, (tiles = new Map()));
      const key = tileOf(east, north).join(',');
      let mesh = tiles.get(key);
      if (!mesh) tiles.set(key, (mesh = new MeshData()));
      return mesh;
    };
    for (const segment of data.segments) {
      const style = NETWORK_STYLE[segment.utilityType] ?? NETWORK_STYLE.TELECOMMUNICATIONS;
      const base = style.overhead ? style.level : segment.depthMeters != null ? -segment.depthMeters : style.level;
      const fromLevel = Number.isFinite(Number(segment.attributes.fromLevelM)) ? Number(segment.attributes.fromLevelM) : base;
      const toLevel = Number.isFinite(Number(segment.attributes.toLevelM)) ? Number(segment.attributes.toLevelM) : base;
      const radius = style.overhead ? 0.06 : Math.max((segment.diameterMm ?? 150) / 2000, 0.08);
      for (const line of linesOf(segment.geometry)) {
        const points = line.map(([lon, lat]) => toLocal(lon, lat));
        const total = points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0) || 1;
        let walked = 0;
        for (let i = 1; i < points.length; i++) {
          const [e0, n0] = points[i - 1],
            [e1, n1] = points[i];
          const step = Math.hypot(e1 - e0, n1 - n0);
          const y0 = fromLevel + (toLevel - fromLevel) * (walked / total);
          walked += step;
          const y1 = fromLevel + (toLevel - fromLevel) * (walked / total);
          meshFor(segment.utilityType, e0, n0).tube([e0, y0, -n0], [e1, y1, -n1], radius);
        }
      }
      builder.counts.networkSegments++;
    }
    for (const node of data.nodes) {
      if (node.nodeKind !== 'POLE') continue;
      const point = pointOf(node.geometry);
      if (!point) continue;
      const [e, n] = toLocal(point[0], point[1]);
      const top = node.elevationM ?? NETWORK_STYLE[node.utilityType]?.level ?? 8;
      meshFor(node.utilityType, e, n).box(e - 0.12, 0, -n - 0.12, e + 0.12, top, -n + 0.12);
    }
    for (const [type, tiles] of byType) {
      const typeGroup = builder.group(`${type.toLowerCase()} network (sample)`, group, { aleppo: { utilityType: type, sampleData: true } });
      for (const [key, mesh] of tiles)
        builder.meshNode(tileName(type.toLowerCase(), key.split(',').map(Number) as [number, number]), typeGroup, [
          { mesh, hex: NETWORK_STYLE[type]?.color ?? '#a899c2' },
        ]);
    }
  }
  progress(0.82, 'networks');

  // Towers: a gray mast with a top in the operator's colour (mast gray when down), one node per tower.
  if (layers.has('towers')) {
    const group = builder.group('telecom-towers', builder.root, { aleppo: { sampleData: true, notice: SAMPLE_NOTICE } });
    for (const tower of data.towers) {
      const [e, n] = toLocal(tower.longitude, tower.latitude);
      const ground = tower.groundElevationM ?? 0,
        height = Math.max(tower.antennaHeightM, 4),
        topHeight = Math.min(3, height / 3);
      const mast = new MeshData(),
        top = new MeshData();
      mast.box(e - 0.5, ground, -n - 0.5, e + 0.5, ground + height - topHeight, -n + 0.5);
      top.box(e - 0.8, ground + height - topHeight, -n - 0.8, e + 0.8, ground + height, -n + 0.8);
      const topColor = tower.status === 'DOWN' ? LAYER_COLORS.mast : (OPERATOR_HEX[tower.operator.color] ?? OPERATOR_HEX.slate);
      builder.meshNode(
        `${tower.nameAr ?? tower.name} · ${tower.operator.code}`,
        group,
        [
          { mesh: mast, hex: LAYER_COLORS.mast },
          { mesh: top, hex: topColor },
        ],
        {
          aleppo: {
            id: tower.id,
            name: tower.name,
            nameAr: tower.nameAr,
            operator: tower.operator,
            technologies: tower.technologies,
            status: tower.status,
            antennaHeightM: tower.antennaHeightM,
            district: tower.district,
            sampleData: tower.sample,
            ...(tower.createdBy !== undefined ? { createdBy: tower.createdBy, updatedBy: tower.updatedBy } : {}),
          },
        },
      );
      builder.counts.towers++;
    }
  }
  progress(0.86, 'towers');

  const attribution = [OSM_ATTRIBUTION];
  if (mosque && options.assetsDir) {
    const manifest = await readJson<ModelManifest>(join(options.assetsDir, 'grand-mosque', 'manifest.json'));
    if (manifest) {
      const [e, n] = manifest.anchor_projected;
      await builder.mergeModel(join(options.assetsDir, 'grand-mosque', 'mosque.glb'), 'grand-mosque', [e - MODEL_ORIGIN[0], 0, -(n - MODEL_ORIGIN[1])], {
        aleppo: {
          sourceId: MOSQUE_SOURCE_ID,
          note: 'Interpretive reconstruction of the historical appearance (1999–2002 archives); not a survey of the current condition.',
        },
      });
      attribution.push('Grand Mosque: interpretive reconstruction made for this project.');
    } else skipped.push({ layer: 'mosque', reason: 'grand mosque model not found' });
  }
  if (citadel && options.assetsDir) {
    const manifest = await readJson<ModelManifest & { asset: string; source_author?: string }>(join(options.assetsDir, 'citadel', 'citadel.json'));
    if (manifest) {
      const [e, n] = manifest.anchor_projected;
      await builder.mergeModel(join(options.assetsDir, 'citadel', manifest.asset), 'citadel', [e - MODEL_ORIGIN[0], 0, -(n - MODEL_ORIGIN[1])], {
        aleppo: { sourceId: CITADEL_REPLACED_ID, author: manifest.source_author ?? null, rights: 'Original author rights retained.' },
      });
      attribution.push(`Citadel model: ${manifest.source_author ?? 'third-party author'}, original rights retained.`);
    } else skipped.push({ layer: 'citadel', reason: 'citadel model not found' });
  }
  progress(0.9, 'models');

  const extentWgs = extent
    ? ([
        ...utm37ToWgs84(extent[0] + MODEL_ORIGIN[0], extent[1] + MODEL_ORIGIN[1]),
        ...utm37ToWgs84(extent[2] + MODEL_ORIGIN[0], extent[3] + MODEL_ORIGIN[1]),
      ].map((v) => Number(v.toFixed(7))) as [number, number, number, number])
    : null;
  const placement: Placement = {
    crs: 'EPSG:32637',
    units: 'metres',
    up: 'y',
    axes: 'x = east, y = up, z = south (−north); position = (easting − origin[0], height, −(northing − origin[1]))',
    origin_epsg32637: [MODEL_ORIGIN[0], MODEL_ORIGIN[1]],
    origin_wgs84: utm37ToWgs84(MODEL_ORIGIN[0], MODEL_ORIGIN[1]).map((v) => Number(v.toFixed(8))) as [number, number],
    resolution_metres: S,
    area: options.area,
    extent_wgs84: extentWgs,
    damage_colours: options.damageColors,
    pending_values: data.pendingApplied,
    layers: [...layers],
    skipped,
    counts: builder.counts,
    notice: SAMPLE_NOTICE,
    attribution,
    generated_at: options.generatedAt,
    ground: 'Flat at height 0: there is no terrain elevation source.',
  };
  builder.root.setExtras({ aleppo: placement });
  const asset = builder.doc.getRoot().getAsset();
  asset.generator = 'Aleppo city assets export';
  asset.copyright = attribution.join(' ');
  await builder.finish();
  progress(0.95, 'writing');
  return { builder, placement };
}
