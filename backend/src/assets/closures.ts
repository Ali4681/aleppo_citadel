/**
 * Road closures along a road's line. A closed part is a range of distances (metres) from the road's start, measured
 * along its parts in order (a MultiLineString's parts are walked one after another); the stored geometry is the
 * sub-line that range cuts out of the road. Distances use a local equirectangular projection (exact to well under
 * 0.1 % at street size), the same way the API measures road lengths.
 */
import { linesOf, type Position } from './road-ends.js';

export const MIN_CLOSURE_METRES = 1;
export const CLOSURE_REASONS = ['RUBBLE', 'BARRIER', 'MAINTENANCE', 'BUILDING_COLLAPSE', 'OTHER'] as const;
export type ClosureReasonKey = (typeof CLOSURE_REASONS)[number];

const EARTH = 6_371_008.8,
  RAD = Math.PI / 180;

function segmentMetres(a: Position, b: Position) {
  const lat = ((a[1] + b[1]) / 2) * RAD;
  return Math.hypot((b[0] - a[0]) * Math.cos(lat), b[1] - a[1]) * EARTH * RAD;
}
const lerp = (a: Position, b: Position, f: number): Position => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
const round = (value: number) => Math.round(value * 100) / 100;

/** The road's length in metres along all its parts. */
export function lengthOf(geometry: unknown) {
  let total = 0;
  for (const line of linesOf(geometry)) for (let i = 1; i < line.length; i++) total += segmentMetres(line[i - 1], line[i]);
  return total;
}

/** The parts of the line between two distances from its start (one sub-line per road part it crosses). */
export function cutLines(geometry: unknown, from: number, to: number): Position[][] {
  const result: Position[][] = [];
  let walked = 0;
  for (const line of linesOf(geometry)) {
    let current: Position[] = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        length = segmentMetres(a, b);
      const start = walked,
        end = walked + length;
      walked = end;
      if (end <= from || start >= to || !length) continue;
      const p = from > start ? lerp(a, b, (from - start) / length) : a;
      const q = to < end ? lerp(a, b, (to - start) / length) : b;
      if (!current.length) current.push(p);
      current.push(q);
    }
    if (current.length >= 2) result.push(current);
  }
  return result;
}

/** The closed part as GeoJSON (a LineString, or a MultiLineString when it crosses road parts). */
export function cutGeometry(geometry: unknown, from: number, to: number) {
  const lines = cutLines(geometry, from, to);
  return lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines };
}

/** Two ranges share more than a point. */
export const overlap = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 0.01;

/**
 * The road split at the closed ranges, in order, for the OSM export: open and closed pieces (each a list of lines).
 * Active closures do not overlap, but one flagged after a line change may: a range is clipped to the road and to the
 * end of the one before it, so no part of the road is written twice.
 */
export function splitAt(geometry: unknown, ranges: { from: number; to: number; tag: number }[]) {
  const total = lengthOf(geometry);
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  const pieces: { closed: number | null; lines: Position[][] }[] = [];
  let at = 0;
  for (const range of sorted) {
    const from = Math.max(range.from, at),
      to = Math.min(range.to, total);
    if (to - from <= 0.01) continue;
    if (from > at + 0.01) pieces.push({ closed: null, lines: cutLines(geometry, at, from) });
    pieces.push({ closed: range.tag, lines: cutLines(geometry, from, to) });
    at = to;
  }
  if (at < total - 0.01) pieces.push({ closed: null, lines: cutLines(geometry, at, total) });
  return pieces.filter((piece) => piece.lines.length);
}

/** A closure's range on a road of `total` metres, rounded to centimetres: the whole road, or the part asked for. */
export function rangeOf(total: number, whole: boolean, from?: number, to?: number): [number, number] {
  if (whole) return [0, round(total)];
  const a = Math.max(0, Math.min(total, Number(from))),
    b = Math.max(0, Math.min(total, Number(to)));
  return [round(Math.min(a, b)), round(Math.max(a, b))];
}

/** Today in Aleppo as YYYY-MM-DD (the default "closed since"). */
export const todayInAleppo = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/**
 * How far (metres) a closed part's end may sit from the road's new line, and how much the part's length may change,
 * before the re-projected closure is flagged for review.
 */
export const CLOSURE_FIT_METRES = 10;
export type ClosureReview = 'MOVED' | 'TOO_SHORT' | 'OVERLAP' | 'NO_LINE';

/** The nearest point of the line to a point: its distance along the line from the start, and how far off the line it is. */
export function locate(geometry: unknown, point: Position): { along: number; offset: number } | null {
  const kx = EARTH * RAD * Math.cos(point[1] * RAD),
    ky = EARTH * RAD;
  let walked = 0,
    best: { along: number; offset: number } | null = null;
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
      const offset = Math.hypot(ax + dx * f, ay + dy * f);
      if (!best || offset < best.offset) best = { along: walked + f * length, offset };
      walked += length;
    }
  return best;
}

type StoredClosure = { id: string; whole: boolean; fromMeters: number; toMeters: number; geometry: unknown; needsReview?: string | null };

/**
 * Active closures carried onto a road's new line. A whole-road closure stays whole. A part keeps its place on the
 * ground: both ends of its stored sub-line are projected onto the new line (so extending, shortening or reversing the
 * road keeps it where it was), and the sub-line is cut again from the new line. It is flagged instead of trusted when
 * an end is more than CLOSURE_FIT_METRES off the new line or its length changed by more than that and half of it
 * (MOVED), it became shorter than MIN_CLOSURE_METRES (TOO_SHORT), it now overlaps an earlier closure (OVERLAP), or the
 * new line has no length (NO_LINE, the old geometry is kept). A flag already set stays until the closure is saved again.
 */
export function reprojectClosures(geometry: unknown, closures: StoredClosure[]) {
  const total = lengthOf(geometry);
  const moved = closures.map((closure) => {
    const keep = { ...closure, review: 'NO_LINE' as ClosureReview | null };
    if (!total) return keep;
    if (closure.whole) return { ...closure, fromMeters: 0, toMeters: round(total), geometry: cutGeometry(geometry, 0, total), review: null };
    const lines = linesOf(closure.geometry).filter((line) => line.length >= 2);
    if (!lines.length) return keep;
    const last = lines[lines.length - 1];
    const a = locate(geometry, lines[0][0]),
      b = locate(geometry, last[last.length - 1]);
    if (!a || !b) return keep;
    const from = round(Math.min(a.along, b.along)),
      to = round(Math.max(a.along, b.along));
    const before = closure.toMeters - closure.fromMeters;
    const review: ClosureReview | null =
      Math.max(a.offset, b.offset) > CLOSURE_FIT_METRES || Math.abs(to - from - before) > Math.max(CLOSURE_FIT_METRES, before / 2)
        ? 'MOVED'
        : to - from < MIN_CLOSURE_METRES
          ? 'TOO_SHORT'
          : null;
    return { ...closure, fromMeters: from, toMeters: to, geometry: to - from >= 0.01 ? cutGeometry(geometry, from, to) : closure.geometry, review };
  });
  // Ends projected independently can bring two parts together: the later one is flagged.
  const sorted = [...moved].sort((x, y) => x.fromMeters - y.fromMeters);
  for (let i = 1; i < sorted.length; i++)
    if (!sorted[i].review && sorted.slice(0, i).some((other) => overlap([other.fromMeters, other.toMeters], [sorted[i].fromMeters, sorted[i].toMeters])))
      sorted[i].review = 'OVERLAP';
  return moved.map(({ review, ...closure }) => ({ ...closure, needsReview: review ?? closure.needsReview ?? null }));
}
