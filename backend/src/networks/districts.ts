/**
 * Network data → neighbourhood (the `district` column that area scoping uses), by a spatial join against the
 * neighbourhoods' boundaries: a node by its point, a segment by the midpoint of its length. Pure functions: the
 * command prisma/assign-districts.ts loads the rows and writes the result.
 */
type Position = number[];
type Shape = { type?: string; coordinates?: unknown } | null | undefined;
export type Boundary = { name: string; geometry: Shape };
type Prepared = { name: string; polygons: Position[][][]; box: [number, number, number, number] };

export function polygonsOf(shape: Shape): Position[][][] {
  if (shape?.type === 'Polygon') return [shape.coordinates as Position[][]];
  if (shape?.type === 'MultiPolygon') return shape.coordinates as Position[][][];
  return [];
}

function inRing([x, y]: Position, ring: Position[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring of one of the polygons and outside its holes. */
export function inPolygons(point: Position, polygons: Position[][][]) {
  return polygons.some(([outer, ...holes]) => outer && inRing(point, outer) && !holes.some((hole) => inRing(point, hole)));
}

/** The point halfway along a line (in degrees, with longitude scaled by the latitude: fine at neighbourhood scale). */
export function midpointOf(coordinates: Position[]): Position | null {
  if (!coordinates.length) return null;
  const scale = Math.cos((coordinates[0][1] * Math.PI) / 180);
  const piece = (a: Position, b: Position) => Math.hypot((b[0] - a[0]) * scale, b[1] - a[1]);
  let total = 0;
  for (let i = 1; i < coordinates.length; i += 1) total += piece(coordinates[i - 1], coordinates[i]);
  let walked = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const length = piece(coordinates[i - 1], coordinates[i]);
    if (length > 0 && walked + length >= total / 2) {
      const t = (total / 2 - walked) / length,
        [a, b] = [coordinates[i - 1], coordinates[i]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    walked += length;
  }
  return coordinates[0];
}

/** The point that stands for a node or segment geometry, or null when there is none. */
export function anchorOf(shape: Shape): Position | null {
  if (shape?.type === 'Point') return shape.coordinates as Position;
  if (shape?.type === 'LineString') return midpointOf(shape.coordinates as Position[]);
  if (shape?.type === 'MultiLineString') return midpointOf((shape.coordinates as Position[][]).flat());
  return null;
}

/**
 * A function from a point to the name of the neighbourhood that contains it (null outside all of them). Where
 * boundaries overlap, the smallest one wins (a sub-area drawn inside a larger one), then the name, so the result
 * never depends on the order of the rows.
 */
export function districtLocator(boundaries: readonly Boundary[]) {
  const area = (polygons: Position[][][]) =>
    polygons.reduce((sum, [outer]) => {
      let twice = 0;
      for (let i = 0, j = (outer?.length ?? 0) - 1; i < (outer?.length ?? 0); j = i++) twice += outer[j][0] * outer[i][1] - outer[i][0] * outer[j][1];
      return sum + Math.abs(twice) / 2;
    }, 0);
  const prepared: (Prepared & { area: number })[] = boundaries
    .flatMap((boundary) => {
      const polygons = polygonsOf(boundary.geometry).filter((polygon) => polygon[0]?.length >= 3);
      if (!polygons.length) return [];
      const points = polygons.flatMap((polygon) => polygon[0]);
      const box: [number, number, number, number] = [
        Math.min(...points.map((p) => p[0])),
        Math.min(...points.map((p) => p[1])),
        Math.max(...points.map((p) => p[0])),
        Math.max(...points.map((p) => p[1])),
      ];
      return [{ name: boundary.name, polygons, box, area: area(polygons) }];
    })
    .sort((a, b) => a.area - b.area || a.name.localeCompare(b.name));
  return (point: Position | null): string | null => {
    if (!point) return null;
    const found = prepared.find(
      ({ box, polygons }) => point[0] >= box[0] && point[0] <= box[2] && point[1] >= box[1] && point[1] <= box[3] && inPolygons(point, polygons),
    );
    return found?.name ?? null;
  };
}
