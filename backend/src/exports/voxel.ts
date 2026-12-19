/**
 * Voxel buildings as the 3D map draws them (frontend/processing, "raster_policy" in the city model manifests):
 * a cell of `size` metres belongs to a building when its centre falls inside the footprint (holes and courtyards
 * stay open) and every column of a building is ceil(height / size) voxels high. A footprint too small to cover any
 * cell centre gets no cells, as on the map (the manifests list these as subvoxel_buildings); the export keeps such a
 * building as an empty named node. Heights: the measured height, else 3 m per floor, else 6 m.
 *
 * The surface keeps only faces that show: the roof and the walls on the building's outline. Neighbouring cells merge
 * into one rectangle per roof run and one per straight wall, so a file stays small while looking the same.
 */
import { MeshData } from './mesh.js';

export const FLOOR_HEIGHT = 3;
export const FALLBACK_HEIGHT = 6;

/** The height the map gives a building (m). */
export function buildingHeight(heightMeters: number | null | undefined, levels: number | null | undefined): number {
  if (heightMeters != null && Number.isFinite(heightMeters) && heightMeters > 0) return heightMeters;
  if (levels != null && Number.isFinite(levels) && levels > 0) return levels * FLOOR_HEIGHT;
  return FALLBACK_HEIGHT;
}

export type Footprint = [number, number][][][]; // polygons → rings → [east, north] metres from the model origin

export type VoxelBuilding = { cells: [number, number][]; layers: number; size: number };

const key = (ix: number, iy: number) => `${ix},${iy}`;

function inside(rings: [number, number][][], x: number, y: number) {
  let result = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i],
        [bx, by] = ring[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) result = !result;
    }
  return result;
}

/** The cells (cell-centre rule) and the number of voxel layers of one building. */
export function voxelize(footprint: Footprint, height: number, size: number): VoxelBuilding {
  const cells = new Map<string, [number, number]>();
  for (const rings of footprint) {
    const outer = rings[0];
    if (!outer?.length) continue;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [x, y] of outer) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    for (let iy = Math.floor(y0 / size); iy <= Math.floor(y1 / size); iy++)
      for (let ix = Math.floor(x0 / size); ix <= Math.floor(x1 / size); ix++)
        if (inside(rings, (ix + 0.5) * size, (iy + 0.5) * size)) cells.set(key(ix, iy), [ix, iy]);
  }
  return { cells: [...cells.values()], layers: Math.max(1, Math.ceil(height / size - 1e-9)), size };
}

/** Roof and outline walls of a voxel building, merged into rectangles. */
export function surface(building: VoxelBuilding): MeshData {
  const { cells, layers, size } = building;
  const mesh = new MeshData();
  if (!cells.length) return mesh;
  const top = layers * size;
  const filled = new Set(cells.map(([ix, iy]) => key(ix, iy)));
  const has = (ix: number, iy: number) => filled.has(key(ix, iy));
  // Scene corners: x = east, z = −north.
  const X = (ix: number) => ix * size,
    Z = (iy: number) => -iy * size;

  // Roof: greedy rectangles (runs along x, then grown along y while the run repeats).
  const used = new Set<string>();
  const sorted = [...cells].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  for (const [ix, iy] of sorted) {
    if (used.has(key(ix, iy))) continue;
    let ex = ix;
    while (has(ex + 1, iy) && !used.has(key(ex + 1, iy))) ex++;
    let ey = iy;
    const rowFree = (y: number) => {
      for (let x = ix; x <= ex; x++) if (!has(x, y) || used.has(key(x, y))) return false;
      return true;
    };
    while (rowFree(ey + 1)) ey++;
    for (let y = iy; y <= ey; y++) for (let x = ix; x <= ex; x++) used.add(key(x, y));
    mesh.quad([X(ix), top, Z(iy)], [X(ex + 1), top, Z(iy)], [X(ex + 1), top, Z(ey + 1)], [X(ix), top, Z(ey + 1)], [0, 1, 0]);
  }

  // Walls: on each side, consecutive outline cells along the same grid line form one wall.
  const walls = (
    dx: number,
    dy: number,
    line: (c: [number, number]) => number,
    along: (c: [number, number]) => number,
    emit: (lineValue: number, from: number, to: number) => void,
  ) => {
    const edges = cells.filter(([ix, iy]) => !has(ix + dx, iy + dy));
    edges.sort((a, b) => line(a) - line(b) || along(a) - along(b));
    let start = 0;
    for (let i = 1; i <= edges.length; i++) {
      const previous = edges[i - 1];
      if (i < edges.length && line(edges[i]) === line(previous) && along(edges[i]) === along(previous) + 1) continue;
      emit(line(edges[start]), along(edges[start]), along(previous) + 1);
      start = i;
    }
  };
  // East (+x) walls at x = (ix + 1) · size.
  walls(
    1,
    0,
    (c) => c[0],
    (c) => c[1],
    (ix, a, b) => mesh.quad([X(ix + 1), 0, Z(a)], [X(ix + 1), 0, Z(b)], [X(ix + 1), top, Z(b)], [X(ix + 1), top, Z(a)], [1, 0, 0]),
  );
  // West (−x) walls at x = ix · size.
  walls(
    -1,
    0,
    (c) => c[0],
    (c) => c[1],
    (ix, a, b) => mesh.quad([X(ix), 0, Z(a)], [X(ix), 0, Z(b)], [X(ix), top, Z(b)], [X(ix), top, Z(a)], [-1, 0, 0]),
  );
  // North (+y, scene −z) walls at z = −(iy + 1) · size.
  walls(
    0,
    1,
    (c) => c[1],
    (c) => c[0],
    (iy, a, b) => mesh.quad([X(a), 0, Z(iy + 1)], [X(b), 0, Z(iy + 1)], [X(b), top, Z(iy + 1)], [X(a), top, Z(iy + 1)], [0, 0, -1]),
  );
  // South (−y, scene +z) walls at z = −iy · size.
  walls(
    0,
    -1,
    (c) => c[1],
    (c) => c[0],
    (iy, a, b) => mesh.quad([X(a), 0, Z(iy)], [X(b), 0, Z(iy)], [X(b), top, Z(iy)], [X(a), top, Z(iy)], [0, 0, 1]),
  );
  return mesh;
}
