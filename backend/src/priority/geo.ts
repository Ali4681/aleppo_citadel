/**
 * Distance between a building footprint and a road, in metres, without PostGIS. Coordinates are projected to a local
 * equirectangular plane around the shapes' latitude (error well under 1% over a city), then the shortest distance
 * between footprint edges and road segments is taken. A road that crosses or lies inside the footprint is at 0 m.
 */

type Position = number[];
export type Shape = { type: string; coordinates: unknown };
type Point = [number, number];
type Segment = [Point, Point];

const EARTH_RADIUS = 6_371_008.8;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Degrees of latitude that cover `meters` (for widening bounding boxes before the exact test). */
export const metersToDegrees = (meters: number) => (meters / EARTH_RADIUS) * (180 / Math.PI);

function rings(shape: Shape): Position[][] {
  if (shape.type === 'Polygon') return shape.coordinates as Position[][];
  if (shape.type === 'MultiPolygon') return (shape.coordinates as Position[][][]).flat();
  return [];
}

function lines(shape: Shape): Position[][] {
  if (shape.type === 'LineString') return [shape.coordinates as Position[]];
  if (shape.type === 'MultiLineString') return shape.coordinates as Position[][];
  return [];
}

function projector(latitude: number) {
  const scaleX = EARTH_RADIUS * Math.cos(toRadians(latitude)) * (Math.PI / 180);
  const scaleY = EARTH_RADIUS * (Math.PI / 180);
  return ([longitude, latitude]: Position): Point => [longitude * scaleX, latitude * scaleY];
}

function segments(paths: Position[][], project: (position: Position) => Point): Segment[] {
  return paths.flatMap((path) => path.slice(1).map((position, i) => [project(path[i]), project(position)] as Segment));
}

function pointToSegment([px, py]: Point, [[ax, ay], [bx, by]]: Segment) {
  const dx = bx - ax, dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function intersects([a, b]: Segment, [c, d]: Segment) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function segmentDistance(first: Segment, second: Segment) {
  if (intersects(first, second)) return 0;
  return Math.min(pointToSegment(first[0], second), pointToSegment(first[1], second), pointToSegment(second[0], first), pointToSegment(second[1], first));
}

/** Even-odd rule over every ring (holes included). */
function insidePolygon([x, y]: Point, polygonRings: Point[][]) {
  let inside = false;
  for (const ring of polygonRings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Shortest distance in metres between a footprint (Polygon/MultiPolygon) and a road (LineString/MultiLineString). */
export function footprintToRoadMeters(footprint: Shape, road: Shape): number {
  const footprintRings = rings(footprint);
  const roadLines = lines(road);
  const first = footprintRings[0]?.[0];
  if (!first || !roadLines.length) return Infinity;
  const project = projector(first[1]);
  const projectedRings = footprintRings.map((ring) => ring.map(project));
  const roadPoints = roadLines.flat().map(project);
  if (roadPoints.some((point) => insidePolygon(point, projectedRings))) return 0;
  const edges = segments(footprintRings, project);
  const roadSegments = segments(roadLines, project);
  let best = Infinity;
  for (const edge of edges) for (const piece of roadSegments) {
    best = Math.min(best, segmentDistance(edge, piece));
    if (best === 0) return 0;
  }
  return best;
}

export type Bounds = { minLongitude: number; minLatitude: number; maxLongitude: number; maxLatitude: number };
export type RoadShape = Bounds & { geometry: Shape };

/** True when any road lies within `meters` of the footprint (bounding boxes first, then the exact distance). */
export function nearAnyRoad(footprint: Shape, bounds: Bounds, roads: readonly RoadShape[], meters: number) {
  const latMargin = metersToDegrees(meters) * 1.2;
  const lonMargin = latMargin / Math.max(0.1, Math.cos(toRadians((bounds.minLatitude + bounds.maxLatitude) / 2)));
  return roads.some((road) =>
    road.maxLongitude >= bounds.minLongitude - lonMargin && road.minLongitude <= bounds.maxLongitude + lonMargin
    && road.maxLatitude >= bounds.minLatitude - latMargin && road.minLatitude <= bounds.maxLatitude + latMargin
    && footprintToRoadMeters(footprint, road.geometry) <= meters);
}
