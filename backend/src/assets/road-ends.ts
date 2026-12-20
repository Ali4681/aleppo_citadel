import { BadRequestException } from '@nestjs/common';

/**
 * Road ends and dead ends. A road's start is the first point of its first part and its end the last point of its last
 * part. An end "connects" when another road passes within CONNECT_METRES of it (an intersection, or a road that goes
 * on from there); such an end cannot be a dead end. An end that touches no other road is suggested as a likely dead
 * end (never applied by itself).
 */
export const CONNECT_METRES = 1.5;
export const DEAD_END_VALUES = ['NONE', 'START', 'END', 'BOTH'] as const;
export type DeadEnd = (typeof DEAD_END_VALUES)[number];
export type Position = [number, number];
export type RoadEnd = 'start' | 'end';

const EARTH = 6_371_008.8,
  RAD = Math.PI / 180;

export function linesOf(geometry: unknown): Position[][] {
  const shape = geometry as { type?: string; coordinates?: unknown } | null;
  if (!shape) return [];
  const toLine = (line: unknown) => (Array.isArray(line) ? line.map((p) => [Number((p as number[])[0]), Number((p as number[])[1])] as Position) : []);
  if (shape.type === 'LineString') return [toLine(shape.coordinates)];
  if (shape.type === 'MultiLineString' && Array.isArray(shape.coordinates)) return shape.coordinates.map(toLine);
  return [];
}

/** The road's start and end points, or null for a shape without points. */
export function endsOf(geometry: unknown): Record<RoadEnd, Position> | null {
  const lines = linesOf(geometry).filter((line) => line.length >= 2);
  if (!lines.length) return null;
  return { start: lines[0][0], end: lines[lines.length - 1][lines[lines.length - 1].length - 1] };
}

/** The ends a dead-end value marks. */
export const endsMarked = (value: string | null | undefined): RoadEnd[] =>
  value === 'BOTH' ? ['start', 'end'] : value === 'START' ? ['start'] : value === 'END' ? ['end'] : [];

/** Distance in metres from a point to a polyline (local equirectangular projection around the point). */
export function distanceToLine(point: Position, line: Position[]) {
  const kx = EARTH * RAD * Math.cos(point[1] * RAD),
    ky = EARTH * RAD;
  const xy = line.map(([lon, lat]) => [(lon - point[0]) * kx, (lat - point[1]) * ky]);
  if (xy.length === 1) return Math.hypot(xy[0][0], xy[0][1]);
  let best = Infinity;
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1],
      [bx, by] = xy[i];
    const dx = bx - ax,
      dy = by - ay,
      length = dx * dx + dy * dy;
    const f = length ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / length)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * f, ay + dy * f));
  }
  return best;
}

/** Whether an end point touches one of the other roads' lines. */
export const connects = (point: Position, others: unknown[]) =>
  others.some((geometry) => linesOf(geometry).some((line) => line.length && distanceToLine(point, line) <= CONNECT_METRES));

/** A box around a point, in degrees, wide enough to find the roads within CONNECT_METRES of it. */
export function around([lon, lat]: Position) {
  const dLat = (CONNECT_METRES * 4) / (EARTH * RAD),
    dLon = dLat / Math.max(0.2, Math.cos(lat * RAD));
  return { minLongitude: { lte: lon + dLon }, maxLongitude: { gte: lon - dLon }, minLatitude: { lte: lat + dLat }, maxLatitude: { gte: lat - dLat } };
}

/** 400 when a marked end connects to another road (the message is translated in the console from its code). */
export function assertDeadEnds(value: string, ends: Record<RoadEnd, boolean> | null) {
  const marked = endsMarked(value);
  if (marked.length && !ends) throw new BadRequestException({ message: 'This road has no end points to mark.', code: 'DEAD_END_NO_LINE' });
  const connected = marked.filter((end) => ends?.[end]);
  if (connected.length)
    throw new BadRequestException({
      message: `This end connects to another road, so it cannot be a dead end (${connected.join(', ')}).`,
      code: 'DEAD_END_CONNECTED',
      ends: connected,
    });
}

/** How far (metres) a dead-end end may move with a change to the road's line before the mark is flagged for review. */
export const END_MOVE_METRES = 10;
const gap = (a: Position, b: Position) => distanceToLine(a, [b]);
const REVERSED: Record<string, DeadEnd> = { NONE: 'NONE', START: 'END', END: 'START', BOTH: 'BOTH' };

/**
 * A road's dead end carried onto its new line. When the line was reversed (its new start sits where the old end was)
 * START and END swap, so the mark stays on the same place. `moved` lists the marked ends that moved more than
 * END_MOVE_METRES; whether an end now connects to another road is checked by the caller.
 */
export function reprojectDeadEnd(value: string, before: unknown, after: unknown): { value: DeadEnd; reversed: boolean; moved: RoadEnd[] } {
  const marked = endsMarked(value);
  const old = endsOf(before),
    next = endsOf(after);
  if (!marked.length) return { value: 'NONE', reversed: false, moved: [] };
  if (!old || !next) return { value: value as DeadEnd, reversed: false, moved: marked };
  const reversed = gap(next.start, old.end) + gap(next.end, old.start) < gap(next.start, old.start) + gap(next.end, old.end);
  const carried = reversed ? REVERSED[value] : (value as DeadEnd);
  const from = (end: RoadEnd): RoadEnd => (reversed ? (end === 'start' ? 'end' : 'start') : end);
  return { value: carried, reversed, moved: endsMarked(carried).filter((end) => gap(next[end], old[from(end)]) > END_MOVE_METRES) };
}
