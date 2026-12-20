/**
 * A road's line as distances from its start, the same way the API measures closures (backend src/assets/closures.ts):
 * a MultiLineString's parts are walked one after another, in a local equirectangular projection.
 */
export type LonLat = [number, number];

const EARTH = 6_371_008.8,
  RAD = Math.PI / 180;

export function linesOf(geometry: { type?: string; coordinates?: unknown } | null | undefined): LonLat[][] {
  if (!geometry) return [];
  const line = (value: unknown) => (Array.isArray(value) ? value.map((p) => [Number((p as number[])[0]), Number((p as number[])[1])] as LonLat) : []);
  if (geometry.type === 'LineString') return [line(geometry.coordinates)];
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) return geometry.coordinates.map(line);
  return [];
}

export function segmentMetres(a: LonLat, b: LonLat) {
  const lat = ((a[1] + b[1]) / 2) * RAD;
  return Math.hypot((b[0] - a[0]) * Math.cos(lat), b[1] - a[1]) * EARTH * RAD;
}
const lerp = (a: LonLat, b: LonLat, f: number): LonLat => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

export function lengthOf(geometry: Parameters<typeof linesOf>[0]) {
  let total = 0;
  for (const line of linesOf(geometry)) for (let i = 1; i < line.length; i++) total += segmentMetres(line[i - 1], line[i]);
  return total;
}

/** The parts of the line between two distances from its start. */
export function cutLines(geometry: Parameters<typeof linesOf>[0], from: number, to: number): LonLat[][] {
  const result: LonLat[][] = [];
  let walked = 0;
  for (const line of linesOf(geometry)) {
    const current: LonLat[] = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        length = segmentMetres(a, b);
      const start = walked,
        end = walked + length;
      walked = end;
      if (end <= from || start >= to || !length) continue;
      if (!current.length) current.push(from > start ? lerp(a, b, (from - start) / length) : a);
      current.push(to < end ? lerp(a, b, (to - start) / length) : b);
    }
    if (current.length >= 2) result.push(current);
  }
  return result;
}

/** The point at a distance along the line. */
export function pointAt(geometry: Parameters<typeof linesOf>[0], distance: number): LonLat | null {
  let walked = 0,
    last: LonLat | null = null;
  for (const line of linesOf(geometry))
    for (let i = 1; i < line.length; i++) {
      const length = segmentMetres(line[i - 1], line[i]);
      if (walked + length >= distance && length) return lerp(line[i - 1], line[i], Math.max(0, (distance - walked) / length));
      walked += length;
      last = line[i];
    }
  return last;
}

/** The distance along the line of the point on it nearest to `point`, and how far that point is (metres). */
export function snapToLine(geometry: Parameters<typeof linesOf>[0], point: LonLat) {
  const kx = EARTH * RAD * Math.cos(point[1] * RAD),
    ky = EARTH * RAD;
  let walked = 0,
    best = { along: 0, distance: Infinity };
  for (const line of linesOf(geometry))
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        length = segmentMetres(a, b);
      const ax = (a[0] - point[0]) * kx,
        ay = (a[1] - point[1]) * ky,
        dx = (b[0] - a[0]) * kx,
        dy = (b[1] - a[1]) * ky,
        squared = dx * dx + dy * dy;
      const f = squared ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / squared)) : 0;
      const distance = Math.hypot(ax + dx * f, ay + dy * f);
      if (distance < best.distance) best = { along: walked + length * f, distance };
      walked += length;
    }
  return best;
}
