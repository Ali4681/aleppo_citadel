import { createHash } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import {
  NO_SIGNAL,
  TECHNOLOGIES,
  levelOf,
  normaliseSettings,
  receivedSignal,
  toInt8,
  type CoverageSettings,
  type Level,
  type Operator,
  type Technology,
} from './coverage.math.js';

/**
 * The coverage estimate over the map: a grid of square cells (gridSizeM) aligned with longitude and latitude, in
 * local metres (x = (lon − west)·kx, y = (lat − south)·ky, the same equirectangular frame the 3D map draws its
 * overlays in). Per ACTIVE tower and technology, the signal of every cell is computed once and kept (memory and the
 * coverage_cache table); the operator rasters (one per operator id and technology) are the best server per cell (the
 * maximum over the operator's towers), so a status change, a what-if, "Best of all operators" or "Best available" is a
 * maximum over a subset. Only towers of ACTIVE operators count; an inactive operator has no rasters. A tower's propagation is
 * recomputed only when the tower moves or changes, the settings change or building heights change.
 *
 * Building heights (for the obstruction between a tower and a cell) follow the voxel model's rule
 * (frontend/processing/aleppo/heights.py): the height tag, else levels × 3 m, else 6 m.
 */

export const SETTING_KEY = 'coverage';
export const METRES_PER_DEGREE_LAT = 110_540;
const MARGIN_M = 120;
const FLOOR_HEIGHT_M = 3,
  FALLBACK_HEIGHT_M = 6,
  MAX_HEIGHT_M = 300;

export type TowerTechnology = { technology: Technology; eirpDbm: number; bandMhz: number };
export type TowerSector = { azimuthDeg: number; beamwidthDeg: number };
export type TowerInput = {
  id: string;
  name: string;
  operatorId: Operator;
  status: string;
  longitude: number;
  latitude: number;
  district: string | null;
  groundElevationM: number | null;
  antennaHeightM: number;
  technologies: TowerTechnology[];
  sectors: TowerSector[];
};
export type Grid = { west: number; south: number; east: number; north: number; columns: number; rows: number; cellM: number; kx: number; ky: number };
export type RasterKey = `${Operator}:${Technology}`;
export type CoverageBuildings = { id: string[]; index: Map<string, number>; district: (string | null)[]; cell: Int32Array };
export type CoverageState = {
  version: string;
  settings: CoverageSettings;
  grid: Grid;
  towers: TowerInput[];
  /** The operators whose towers count (ACTIVE, not deleted), in their sort order. */
  operators: Operator[];
  perTower: Map<string, Map<Technology, Int8Array>>;
  rasters: Map<RasterKey, Int8Array>;
  buildings: CoverageBuildings;
  computedAt: Date;
  tookMs: number;
  propagated: number;
  reused: number;
};
type BuildingRow = { id: string; district: string | null; geometry: unknown; heightMeters: unknown; levels: number | null; properties: unknown };
type Polygon = number[][][];

const hash = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 20);
export const rasterKey = (operator: Operator, technology: Technology): RasterKey => `${operator}:${technology}`;

/* ---------------- inputs ---------------- */

const positive = (value: unknown, max: number) => {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : value != null ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? Math.min(number, max) : null;
};
/** The voxel model's height rule: measured height, else levels × 3 m, else 6 m. */
export function buildingHeight(row: Pick<BuildingRow, 'heightMeters' | 'levels' | 'properties'>) {
  const tags = (row.properties && typeof row.properties === 'object' ? row.properties : {}) as Record<string, unknown>;
  const height = positive(row.heightMeters, MAX_HEIGHT_M) ?? positive(tags.height, MAX_HEIGHT_M) ?? positive(tags['building:height'], MAX_HEIGHT_M);
  if (height) return height;
  const levels = positive(row.levels, MAX_HEIGHT_M / FLOOR_HEIGHT_M) ?? positive(tags['building:levels'], MAX_HEIGHT_M / FLOOR_HEIGHT_M);
  return levels ? levels * FLOOR_HEIGHT_M : FALLBACK_HEIGHT_M;
}

export const polygonsOf = (geometry: unknown): Polygon[] => {
  const shape = geometry as { type?: string; coordinates?: unknown } | null;
  if (shape?.type === 'Polygon') return [shape.coordinates as Polygon];
  if (shape?.type === 'MultiPolygon') return shape.coordinates as Polygon[];
  return [];
};

/** Area-weighted centroid of the largest outer ring (bounding-box centre as a fallback). */
export function centroidOf(geometry: unknown): [number, number] | null {
  let best: [number, number] | null = null,
    bestArea = -1;
  for (const polygon of polygonsOf(geometry)) {
    const ring = polygon[0];
    if (!ring?.length) continue;
    // Relative to the first vertex: the products of raw degrees lose the precision of a small footprint.
    const [ox, oy] = ring[0];
    let area = 0,
      cx = 0,
      cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xj = ring[j][0] - ox,
        yj = ring[j][1] - oy,
        xi = ring[i][0] - ox,
        yi = ring[i][1] - oy;
      const cross = xj * yi - xi * yj;
      area += cross;
      cx += (xj + xi) * cross;
      cy += (yj + yi) * cross;
    }
    const size = Math.abs(area);
    if (size > bestArea) {
      bestArea = size;
      if (size > 1e-16) best = [ox + cx / (3 * area), oy + cy / (3 * area)];
      else {
        const xs = ring.map((p) => p[0]),
          ys = ring.map((p) => p[1]);
        best = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      }
    }
  }
  return best;
}

export function towerFromRow(row: {
  id: string;
  name: string;
  operatorId: string;
  status: string;
  longitude: unknown;
  latitude: unknown;
  district: string | null;
  groundElevationM: unknown;
  antennaHeightM: unknown;
  technologies: unknown;
  sectors: unknown;
}): TowerInput {
  const technologies = (Array.isArray(row.technologies) ? row.technologies : [])
    .flatMap((item: Record<string, unknown>) =>
      (TECHNOLOGIES as readonly string[]).includes(String(item?.technology))
        ? [{ technology: item.technology as Technology, eirpDbm: Number(item.eirpDbm), bandMhz: Number(item.bandMhz) }]
        : [],
    )
    .filter((item) => Number.isFinite(item.eirpDbm) && item.bandMhz > 0);
  const sectors = (Array.isArray(row.sectors) ? row.sectors : [])
    .map((item: Record<string, unknown>) => ({ azimuthDeg: Number(item?.azimuthDeg), beamwidthDeg: Number(item?.beamwidthDeg) }))
    .filter((item) => Number.isFinite(item.azimuthDeg) && item.beamwidthDeg > 0);
  return {
    id: row.id,
    name: row.name,
    operatorId: row.operatorId,
    status: row.status,
    longitude: Number(row.longitude),
    latitude: Number(row.latitude),
    district: row.district,
    groundElevationM: row.groundElevationM == null ? null : Number(row.groundElevationM),
    antennaHeightM: Number(row.antennaHeightM),
    technologies,
    sectors,
  };
}

/* ---------------- grid ---------------- */

/** The grid over the buildings' extent (0.2 % trimmed at each edge, like the dashboard mini map) plus a margin. */
export function makeGrid(extent: { west: number; south: number; east: number; north: number }, cellM: number): Grid {
  const kx = 111_320 * Math.cos((((extent.south + extent.north) / 2) * Math.PI) / 180),
    ky = METRES_PER_DEGREE_LAT;
  const west = extent.west - MARGIN_M / kx,
    south = extent.south - MARGIN_M / ky;
  const columns = Math.max(1, Math.ceil(((extent.east - extent.west) * kx + 2 * MARGIN_M) / cellM));
  const rows = Math.max(1, Math.ceil(((extent.north - extent.south) * ky + 2 * MARGIN_M) / cellM));
  return { west, south, east: west + (columns * cellM) / kx, north: south + (rows * cellM) / ky, columns, rows, cellM, kx, ky };
}
/** Cell index of a point (row 0 is the southern edge), or −1 outside the grid. */
export function cellAt(grid: Grid, longitude: number, latitude: number) {
  const column = Math.floor(((longitude - grid.west) * grid.kx) / grid.cellM),
    row = Math.floor(((latitude - grid.south) * grid.ky) / grid.cellM);
  return column < 0 || row < 0 || column >= grid.columns || row >= grid.rows ? -1 : row * grid.columns + column;
}

type Heights = { columns: number; rows: number; cellM: number; data: Float32Array };
/** Building heights on a finer grid (a third of the coverage cell, at least 3 m): the tallest building in each cell. */
export function heightRaster(grid: Grid, buildings: { geometry: unknown; height: number }[]): Heights {
  const cellM = Math.max(3, grid.cellM / 3);
  const columns = Math.ceil((grid.columns * grid.cellM) / cellM),
    rows = Math.ceil((grid.rows * grid.cellM) / cellM);
  const data = new Float32Array(columns * rows);
  for (const building of buildings) {
    for (const polygon of polygonsOf(building.geometry)) {
      const rings = polygon.map((ring) => ring.map(([lon, lat]) => [((lon - grid.west) * grid.kx) / cellM, ((lat - grid.south) * grid.ky) / cellM]));
      if (!rings[0]?.length) continue;
      const ys = rings[0].map((p) => p[1]);
      const rowFrom = Math.max(0, Math.floor(Math.min(...ys))),
        rowTo = Math.min(rows - 1, Math.ceil(Math.max(...ys)));
      // Even-odd scanline fill at each row's centre (holes included).
      for (let row = rowFrom; row <= rowTo; row += 1) {
        const y = row + 0.5,
          crossings: number[] = [];
        for (const ring of rings)
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [x1, y1] = ring[j],
              [x2, y2] = ring[i];
            if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) crossings.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
          }
        crossings.sort((a, b) => a - b);
        for (let k = 0; k + 1 < crossings.length; k += 2) {
          const from = Math.max(0, Math.ceil(crossings[k] - 0.5)),
            to = Math.min(columns - 1, Math.floor(crossings[k + 1] - 0.5));
          for (let column = from; column <= to; column += 1) {
            const at = row * columns + column;
            if (building.height > data[at]) data[at] = building.height;
          }
        }
      }
    }
  }
  return { columns, rows, cellM, data };
}

/* ---------------- propagation ---------------- */

/**
 * One tower's signal over the grid, per technology (Int8 dBm). For each cell: the 2D distance and bearing from the
 * tower, and the number of buildings that rise above the straight line from the antenna to a phone at the cell
 * (sampled on the height raster; the last half cell, the building the phone may stand beside, is not counted).
 */
export function propagate(grid: Grid, heights: Heights, tower: TowerInput, settings: CoverageSettings): Map<Technology, Int8Array> {
  const cells = grid.columns * grid.rows;
  const tx = (tower.longitude - grid.west) * grid.kx,
    ty = (tower.latitude - grid.south) * grid.ky;
  const ground = tower.groundElevationM ?? 0,
    antenna = ground + tower.antennaHeightM,
    receiver = settings.receiverHeightM;
  const distance = new Float32Array(cells),
    bearing = new Float32Array(cells),
    blocked = new Uint8Array(cells),
    inRange = new Uint8Array(cells);
  const step = heights.cellM;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const at = row * grid.columns + column;
      const x = (column + 0.5) * grid.cellM,
        y = (row + 0.5) * grid.cellM,
        dx = x - tx,
        dy = y - ty,
        d = Math.hypot(dx, dy);
      if (d > settings.maxRangeM) continue;
      inRange[at] = 1;
      distance[at] = d;
      bearing[at] = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      const usable = d - grid.cellM / 2;
      if (usable <= step) continue;
      const samples = Math.floor(usable / step);
      let count = 0,
        inside = false;
      for (let s = 1; s <= samples; s += 1) {
        const t = (s * step) / d;
        const hx = Math.floor((tx + dx * t) / heights.cellM),
          hy = Math.floor((ty + dy * t) / heights.cellM);
        const building = hx >= 0 && hy >= 0 && hx < heights.columns && hy < heights.rows ? heights.data[hy * heights.columns + hx] : 0;
        const ray = antenna + (receiver - antenna) * t;
        const above = building > 0 && building > ray;
        if (above && !inside) count += 1;
        inside = above;
      }
      blocked[at] = Math.min(255, count);
    }
  }
  const result = new Map<Technology, Int8Array>();
  for (const entry of tower.technologies) {
    const raster = new Int8Array(cells).fill(NO_SIGNAL);
    for (let at = 0; at < cells; at += 1) {
      if (!inRange[at]) continue;
      raster[at] = toInt8(
        receivedSignal({
          technology: entry.technology,
          eirpDbm: entry.eirpDbm,
          bandMhz: entry.bandMhz,
          antennaHeightM: antenna,
          distanceM: distance[at],
          bearingDeg: bearing[at],
          sectors: tower.sectors,
          obstructions: blocked[at],
          settings,
        }),
      );
    }
    result.set(entry.technology, raster);
  }
  return result;
}

/**
 * The best server per cell for each operator and technology, over the given towers (ACTIVE, of a counted operator and
 * not switched off).
 */
export function aggregate(
  grid: Grid,
  towers: TowerInput[],
  perTower: Map<string, Map<Technology, Int8Array>>,
  operators: readonly Operator[],
  off: ReadonlySet<string> = new Set(),
) {
  const cells = grid.columns * grid.rows,
    rasters = new Map<RasterKey, Int8Array>();
  for (const operator of operators) for (const technology of TECHNOLOGIES) rasters.set(rasterKey(operator, technology), new Int8Array(cells).fill(NO_SIGNAL));
  for (const tower of towers) {
    if (tower.status !== 'ACTIVE' || off.has(tower.id)) continue;
    for (const [technology, raster] of perTower.get(tower.id) ?? []) {
      const target = rasters.get(rasterKey(tower.operatorId, technology));
      if (!target) continue;
      for (let at = 0; at < cells; at += 1) if (raster[at] > target[at]) target[at] = raster[at];
    }
  }
  return rasters;
}

/* ---------------- levels and counts ---------------- */

/** An operator id, or "ALL": the strongest operator per cell. */
export type OperatorChoice = Operator | 'ALL';
export type TechnologyChoice = Technology | 'BEST';
export const ALL_OPERATORS = 'ALL';
export const TECHNOLOGY_CHOICES: TechnologyChoice[] = [...TECHNOLOGIES, 'BEST'];
/** The choices for a set of operators: each one, then "ALL". */
export const operatorChoices = (operators: readonly Operator[]): OperatorChoice[] => [...operators, ALL_OPERATORS];

/**
 * The level of one cell for a choice: "ALL" is the strongest operator, "BEST" the best level over the technologies.
 * (Signals are compared as levels across technologies, because each technology has its own thresholds.) An operator
 * without rasters (inactive, or unknown) has no coverage.
 */
export function levelAt(
  rasters: Map<RasterKey, Int8Array>,
  settings: CoverageSettings,
  cell: number,
  operator: OperatorChoice,
  technology: TechnologyChoice,
  operators: readonly Operator[],
): Level {
  if (cell < 0) return 0;
  const chosen: readonly Operator[] = operator === ALL_OPERATORS ? operators : [operator];
  const technologies: Technology[] = technology === 'BEST' ? [...TECHNOLOGIES] : [technology];
  let best: Level = 0;
  for (const tech of technologies) {
    let signal = NO_SIGNAL;
    for (const op of chosen) {
      const raster = rasters.get(rasterKey(op, tech));
      if (raster && raster[cell] > signal) signal = raster[cell];
    }
    if (signal > NO_SIGNAL) {
      const level = levelOf(signal, settings.technologies[tech].thresholds);
      if (level > best) best = level;
    }
  }
  return best;
}

export type LevelCounts = { excellent: number; good: number; weak: number; none: number };
/** Keyed by operator id and "ALL". */
export type CountTable = Record<OperatorChoice, Record<TechnologyChoice, LevelCounts>>;
const emptyCounts = (): LevelCounts => ({ excellent: 0, good: 0, weak: 0, none: 0 });
const NAMES = ['none', 'weak', 'good', 'excellent'] as const;

/** Buildings per level for every operator × technology choice; `include` limits the buildings (area scoping). */
export function countBuildings(
  state: Pick<CoverageState, 'rasters' | 'settings' | 'buildings' | 'operators'>,
  rasters: Map<RasterKey, Int8Array>,
  include: (index: number) => boolean,
): CountTable {
  const choices = operatorChoices(state.operators);
  const table = Object.fromEntries(
    choices.map((operator) => [operator, Object.fromEntries(TECHNOLOGY_CHOICES.map((technology) => [technology, emptyCounts()]))]),
  ) as CountTable;
  const { cell } = state.buildings;
  for (let index = 0; index < cell.length; index += 1) {
    if (!include(index)) continue;
    for (const operator of choices)
      for (const technology of TECHNOLOGY_CHOICES)
        table[operator][technology][NAMES[levelAt(rasters, state.settings, cell[index], operator, technology, state.operators)]] += 1;
  }
  return table;
}

/** Buildings whose level falls (from → to rasters), per operator × technology choice. */
export function countDrops(
  state: Pick<CoverageState, 'settings' | 'buildings' | 'operators'>,
  before: Map<RasterKey, Int8Array>,
  after: Map<RasterKey, Int8Array>,
  include: (index: number) => boolean,
) {
  const choices = operatorChoices(state.operators);
  const table = Object.fromEntries(
    choices.map((operator) => [operator, Object.fromEntries(TECHNOLOGY_CHOICES.map((technology) => [technology, { dropped: 0, lostCoverage: 0 }]))]),
  ) as Record<OperatorChoice, Record<TechnologyChoice, { dropped: number; lostCoverage: number }>>;
  const { cell } = state.buildings;
  for (let index = 0; index < cell.length; index += 1) {
    if (!include(index) || cell[index] < 0) continue;
    for (const operator of choices)
      for (const technology of TECHNOLOGY_CHOICES) {
        const was = levelAt(before, state.settings, cell[index], operator, technology, state.operators),
          now = levelAt(after, state.settings, cell[index], operator, technology, state.operators);
        if (now < was) {
          table[operator][technology].dropped += 1;
          if (now === 0) table[operator][technology].lostCoverage += 1;
        }
      }
  }
  return table;
}

/* ---------------- the store: load, reuse, compute, persist ---------------- */

const TOWER_PREFIX = 'tower:';
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What decides whether a computed state is still current: tower and operator rows, the coverage setting and the buildings. */
export async function coverageVersion(prisma: PrismaClient) {
  const [row] = await prisma.$queryRawUnsafe<{ towers: string; operators: string; settings: string; buildings: string }[]>(`
    SELECT (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "telecom_towers") AS towers,
           (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "telecom_operators") AS operators,
           (SELECT coalesce(max("updatedAt")::text, '') FROM "settings" WHERE key = '${SETTING_KEY}') AS settings,
           (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "Building") AS buildings`);
  return { all: `${row.towers}|${row.operators}|${row.settings}|${row.buildings}`, buildings: row.buildings };
}

/** The buildings as the coverage needs them, kept between runs while no building changes. */
type BuildingData = {
  version: string;
  ids: string[];
  districts: (string | null)[];
  centroids: ([number, number] | null)[];
  shapes: { geometry: unknown; height: number }[];
  hash: string;
  extent: { west: number; south: number; east: number; north: number } | null;
};
type InternalState = CoverageState & { towerVersions: Map<string, string>; buildingData: BuildingData };

async function loadBuildings(prisma: PrismaClient, version: string): Promise<BuildingData> {
  const [rows, extentRows] = await Promise.all([
    prisma.building.findMany({
      where: { deletedAt: null },
      select: { id: true, district: true, geometry: true, heightMeters: true, levels: true, properties: true },
      orderBy: { id: 'asc' },
    }),
    prisma.$queryRawUnsafe<{ west: number | null; east: number | null; south: number | null; north: number | null }[]>(`
      WITH c AS (SELECT ("minLongitude" + "maxLongitude") / 2 AS lon, ("minLatitude" + "maxLatitude") / 2 AS lat FROM "Building" WHERE "deletedAt" IS NULL)
      SELECT percentile_cont(0.002) WITHIN GROUP (ORDER BY lon)::float8 AS west, percentile_cont(0.998) WITHIN GROUP (ORDER BY lon)::float8 AS east,
             percentile_cont(0.002) WITHIN GROUP (ORDER BY lat)::float8 AS south, percentile_cont(0.998) WITHIN GROUP (ORDER BY lat)::float8 AS north FROM c`),
  ]);
  const shapes = rows.map((row) => ({ geometry: row.geometry, height: buildingHeight(row) }));
  const centroids = rows.map((row) => centroidOf(row.geometry));
  const e = extentRows[0];
  return {
    version,
    ids: rows.map((row) => row.id),
    districts: rows.map((row) => row.district),
    centroids,
    shapes,
    // Only what changes the propagation (heights and where the buildings are), so a damage edit does not recompute it.
    hash: hash(rows.map((row, index) => [row.id, shapes[index].height, centroids[index]])),
    extent:
      e?.west != null && e.east != null && e.south != null && e.north != null && e.east > e.west
        ? { west: e.west, east: e.east, south: e.south, north: e.north }
        : null,
  };
}

/**
 * Loads the inputs and builds the state, reusing every tower raster whose inputs did not change (from the previous
 * state in memory, or from the coverage_cache table), computing the others and writing them back. Yields to the event
 * loop between towers so the API keeps answering while it runs.
 */
export async function buildCoverage(prisma: PrismaClient, previous: CoverageState | null = null): Promise<CoverageState> {
  const started = performance.now();
  const old = previous as InternalState | null;
  const version = await coverageVersion(prisma);
  const [settingRow, towerRows, operatorRows, buildingData] = await Promise.all([
    prisma.setting.findUnique({ where: { key: SETTING_KEY } }),
    prisma.telecomTower.findMany({ where: { deletedAt: null }, orderBy: { id: 'asc' } }),
    prisma.telecomOperator.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }], select: { id: true } }),
    old?.buildingData.version === version.buildings ? old.buildingData : loadBuildings(prisma, version.buildings),
  ]);
  const settings = normaliseSettings(settingRow?.value);
  const operators = operatorRows.map((row) => row.id),
    counted = new Set(operators);
  const towers = towerRows.map(towerFromRow);
  const extent =
    buildingData.extent ??
    (towers.length
      ? {
          west: Math.min(...towers.map((t) => t.longitude)) - 0.01,
          east: Math.max(...towers.map((t) => t.longitude)) + 0.01,
          south: Math.min(...towers.map((t) => t.latitude)) - 0.01,
          north: Math.max(...towers.map((t) => t.latitude)) + 0.01,
        }
      : { west: 37.146, east: 37.175, south: 36.19, north: 36.206 });
  const grid = makeGrid(extent, settings.gridSizeM);
  // The propagation settings (thresholds only change levels, so they are not part of it).
  const { technologies, ...propagationSettings } = settings;
  const propagationKey = {
    ...propagationSettings,
    offsets: Object.fromEntries(Object.entries(technologies).map(([key, value]) => [key, [value.model, value.referenceOffsetDb]])),
    grid,
    buildings: buildingData.hash,
  };
  const towerVersion = (tower: TowerInput) =>
    hash({ ...propagationKey, tower: [tower.longitude, tower.latitude, tower.groundElevationM, tower.antennaHeightM, tower.technologies, tower.sectors] });

  const active = towers.filter((tower) => tower.status === 'ACTIVE' && counted.has(tower.operatorId));
  const perTower = new Map<string, Map<Technology, Int8Array>>();
  const wanted = new Map(active.map((tower) => [tower.id, towerVersion(tower)]));
  // 1. From memory.
  for (const tower of active) {
    const kept = old?.perTower.get(tower.id);
    if (kept && old!.towerVersions.get(tower.id) === wanted.get(tower.id)) perTower.set(tower.id, kept);
  }
  // 2. From the table.
  const missing = active.filter((tower) => !perTower.has(tower.id));
  if (missing.length) {
    const rows = await prisma.coverageCache.findMany({
      where: { key: { in: missing.flatMap((tower) => tower.technologies.map((entry) => `${TOWER_PREFIX}${tower.id}:${entry.technology}`)) } },
    });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    for (const tower of missing) {
      const map = new Map<Technology, Int8Array>();
      for (const entry of tower.technologies) {
        const row = byKey.get(`${TOWER_PREFIX}${tower.id}:${entry.technology}`);
        if (row && row.version === wanted.get(tower.id) && row.data.length === grid.columns * grid.rows)
          map.set(entry.technology, new Int8Array(row.data.buffer, row.data.byteOffset, row.data.length).slice());
      }
      if (map.size === tower.technologies.length) perTower.set(tower.id, map);
    }
  }
  // 3. Compute the rest (the height raster only when something needs it) and store it.
  const reused = perTower.size;
  const toCompute = active.filter((tower) => !perTower.has(tower.id));
  if (toCompute.length) {
    const heights = heightRaster(grid, buildingData.shapes);
    for (const tower of toCompute) {
      await yieldToLoop();
      const map = propagate(grid, heights, tower, settings);
      perTower.set(tower.id, map);
      const towerKey = wanted.get(tower.id)!;
      for (const [technology, raster] of map) {
        const key = `${TOWER_PREFIX}${tower.id}:${technology}`,
          data = new Uint8Array(raster.byteLength);
        data.set(new Uint8Array(raster.buffer, raster.byteOffset, raster.byteLength));
        await prisma.coverageCache.upsert({
          where: { key },
          create: { key, version: towerKey, data },
          update: { version: towerKey, data, computedAt: new Date() },
        });
      }
    }
  }
  // Rows of towers that are gone, no longer ACTIVE or lost a technology are dropped (they would be recomputed anyway);
  // those of an inactive operator's towers are kept, so reactivating it is quick.
  const keep = towers
    .filter((tower) => tower.status === 'ACTIVE')
    .flatMap((tower) => tower.technologies.map((entry) => `${TOWER_PREFIX}${tower.id}:${entry.technology}`));
  await prisma.coverageCache.deleteMany({ where: { key: { startsWith: TOWER_PREFIX, notIn: keep } } });

  const cell = new Int32Array(buildingData.ids.length);
  buildingData.centroids.forEach((centre, index) => {
    cell[index] = centre ? cellAt(grid, centre[0], centre[1]) : -1;
  });
  const state: InternalState = {
    version: version.all,
    settings,
    grid,
    towers,
    operators,
    perTower,
    rasters: aggregate(grid, towers, perTower, operators),
    buildings: { id: buildingData.ids, index: new Map(buildingData.ids.map((id, index) => [id, index])), district: buildingData.districts, cell },
    computedAt: new Date(),
    tookMs: Math.round(performance.now() - started),
    propagated: toCompute.length,
    reused,
    towerVersions: wanted,
    buildingData,
  };
  return state;
}

/** A raster as base64 (Int8 dBm per cell, rows from south to north). */
export const encodeRaster = (raster: Int8Array) => Buffer.from(raster.buffer, raster.byteOffset, raster.byteLength).toString('base64');
