import { BadRequestException } from '@nestjs/common';

/**
 * Shapes proposed in a data edit: checked on the server (the map editor checks the same rules as you draw) and
 * measured on approval, so the stored footprint area and road length always match the stored geometry.
 * Distances use a local equirectangular projection around the shape, which is exact to well under 0.1 % at the
 * size of a building or a street.
 */
export const MIN_FOOTPRINT_SQM = 4;
export const MIN_ROAD_METRES = 1;

type Position = number[];
type Ring = Position[];
type Shape = { type: string; coordinates: unknown };

const EARTH = 6_371_008.8;
const RAD = Math.PI / 180;

function project(points: Position[], latitude: number) {
  const kx = EARTH * RAD * Math.cos(latitude * RAD),
    ky = EARTH * RAD;
  return points.map(([lon, lat]) => [lon * kx, lat * ky] as [number, number]);
}

function polygons(shape: Shape): Ring[][] {
  if (shape.type === 'Polygon') return [shape.coordinates as Ring[]];
  if (shape.type === 'MultiPolygon') return shape.coordinates as Ring[][];
  return [];
}

function lines(shape: Shape): Position[][] {
  if (shape.type === 'LineString') return [shape.coordinates as Position[]];
  if (shape.type === 'MultiLineString') return shape.coordinates as Position[][];
  return [];
}

const midLatitude = (points: Position[]) => points.reduce((sum, p) => sum + p[1], 0) / Math.max(1, points.length);

/** Signed area of a closed ring in square metres (shoelace). */
function ringArea(ring: Ring, latitude: number) {
  const xy = project(ring, latitude);
  let sum = 0;
  for (let i = 0; i < xy.length - 1; i++) sum += xy[i][0] * xy[i + 1][1] - xy[i + 1][0] * xy[i][1];
  return sum / 2;
}

/** Footprint area in m² (outer rings minus holes). */
export function areaSqm(shape: Shape): number {
  let total = 0;
  for (const polygon of polygons(shape)) {
    const latitude = midLatitude(polygon[0] ?? []);
    polygon.forEach((ring, index) => (total += (index === 0 ? 1 : -1) * Math.abs(ringArea(ring, latitude))));
  }
  return Math.max(0, total);
}

/** Line length in metres. */
export function lengthMetres(shape: Shape): number {
  let total = 0;
  for (const line of lines(shape)) {
    const xy = project(line, midLatitude(line));
    for (let i = 1; i < xy.length; i++) total += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  }
  return total;
}

const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Proper or touching intersection of segments ab and cd. */
function segmentsCross(a: number[], b: number[], c: number[], d: number[]) {
  const d1 = cross(c, d, a),
    d2 = cross(c, d, b),
    d3 = cross(a, b, c),
    d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: number[], q: number[], r: number[]) =>
    Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  return (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d));
}

/** True when a closed ring crosses or touches itself (edges that are not neighbours meet). */
export function selfIntersects(ring: Ring): boolean {
  const xy = project(ring, midLatitude(ring));
  const edges = xy.length - 1;
  for (let i = 0; i < edges; i++)
    for (let j = i + 1; j < edges; j++) {
      if (j === i + 1 || (i === 0 && j === edges - 1)) continue;
      if (segmentsCross(xy[i], xy[i + 1], xy[j], xy[j + 1])) return true;
    }
  return false;
}

const invalid = (reason: string, message: string) => new BadRequestException({ message, code: 'SHAPE_INVALID', reason });

/**
 * A proposed building footprint must be a valid polygon (closed rings already checked by geometry()), with at least
 * three distinct corners, no ring crossing itself and an area of at least MIN_FOOTPRINT_SQM; a road line needs two
 * distinct points and at least MIN_ROAD_METRES.
 */
export function assertValidShape(kind: 'building' | 'road', shape: Shape) {
  if (kind === 'building') {
    for (const polygon of polygons(shape))
      for (const ring of polygon) {
        const corners = new Set(ring.slice(0, -1).map((p) => `${p[0]},${p[1]}`));
        if (corners.size < 3) throw invalid('corners', 'A footprint needs at least three distinct corners.');
        if (selfIntersects(ring)) throw invalid('self-intersection', 'The footprint crosses itself.');
      }
    if (areaSqm(shape) < MIN_FOOTPRINT_SQM) throw invalid('area', `A footprint must cover at least ${MIN_FOOTPRINT_SQM} m².`);
    return;
  }
  for (const line of lines(shape)) {
    if (new Set(line.map((p) => `${p[0]},${p[1]}`)).size < 2) throw invalid('points', 'A road line needs at least two distinct points.');
  }
  if (lengthMetres(shape) < MIN_ROAD_METRES) throw invalid('length', `A road line must be at least ${MIN_ROAD_METRES} m long.`);
}
