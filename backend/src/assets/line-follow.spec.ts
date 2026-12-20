import { cutGeometry, lengthOf, reprojectClosures, splitAt } from './closures.js';
import { reprojectDeadEnd } from './road-ends.js';

// About 111 m, north to south along one meridian (1e-5 degrees of latitude is about 1.11 m).
const line = (from: number, to: number, lon = 37.16) => ({
  type: 'LineString',
  coordinates: [
    [lon, from],
    [lon, to],
  ],
});
const road = line(36.199, 36.2);
// A part from about 22 m to 44 m along the road.
const part = { id: 'a', whole: false, fromMeters: 22.24, toMeters: 44.48, geometry: cutGeometry(road, 22.24, 44.48) };
const near = (value: number, expected: number, within = 0.2) => expect(Math.abs(value - expected)).toBeLessThan(within);

describe('closures follow a change to the road line', () => {
  it('keeps a part in place when the road is extended at its start', () => {
    // 20 m more before the old start: the part is now 20 m further along the line, at the same place on the ground.
    const [moved] = reprojectClosures(line(36.19882, 36.2), [part]);
    near(moved.fromMeters, 22.24 + 20.02);
    near(moved.toMeters, 44.48 + 20.02);
    expect(moved.needsReview).toBeNull();
    expect(lengthOf(moved.geometry)).toBeCloseTo(22.24, 0);
  });

  it('keeps a part in place when the road is reversed', () => {
    const total = lengthOf(road);
    const [moved] = reprojectClosures(line(36.2, 36.199), [part]);
    near(moved.fromMeters, total - 44.48);
    near(moved.toMeters, total - 22.24);
    expect(moved.needsReview).toBeNull();
  });

  it('a whole-road closure stays whole at the new length', () => {
    const [moved] = reprojectClosures(line(36.199, 36.2005), [{ ...part, whole: true, fromMeters: 0, toMeters: 111.19 }]);
    expect(moved.fromMeters).toBe(0);
    near(moved.toMeters, lengthOf(line(36.199, 36.2005)), 0.01);
    expect(moved.needsReview).toBeNull();
  });

  it('flags a part the new line no longer passes (MOVED) and re-cuts it as well as it can', () => {
    // The road moved about 30 m east: the old part is far off the new line.
    const [moved] = reprojectClosures(line(36.199, 36.2, 37.16034), [part]);
    expect(moved.needsReview).toBe('MOVED');
    expect(moved.geometry).not.toEqual(part.geometry);
  });

  it('flags a part cut short by a shortened road (TOO_SHORT)', () => {
    // A 2 m part near the end (100 m to 102 m); the road now ends at about 95 m, so both ends fall on its new end.
    const short = { id: 'c', whole: false, fromMeters: 100, toMeters: 102, geometry: cutGeometry(road, 100, 102) };
    const [moved] = reprojectClosures(line(36.199, 36.199854), [short]);
    expect(moved.needsReview).toBe('TOO_SHORT');
  });

  it('flags the later of two parts that land on the same stretch (OVERLAP), and the OSM split writes no part twice', () => {
    // Sub-lines that overlap on the ground (22-44 m and 40-60 m): projected onto the new line, the second is flagged.
    const other = { id: 'b', whole: false, fromMeters: 46, toMeters: 60, geometry: cutGeometry(road, 40, 60) };
    const longer = line(36.199, 36.2002);
    const moved = reprojectClosures(longer, [part, other]);
    expect(moved.map((closure) => closure.needsReview)).toEqual([null, 'OVERLAP']);
    const pieces = splitAt(
      longer,
      moved.map((closure, tag) => ({ from: closure.fromMeters, to: closure.toMeters, tag })),
    );
    const covered = pieces.reduce((sum, piece) => sum + piece.lines.reduce((s, l) => s + lengthOf({ type: 'LineString', coordinates: l }), 0), 0);
    near(covered, lengthOf(longer), 0.05);
  });

  it('keeps the old geometry and flags a closure when the new line has no length (NO_LINE)', () => {
    const [moved] = reprojectClosures(
      {
        type: 'LineString',
        coordinates: [
          [37.16, 36.199],
          [37.16, 36.199],
        ],
      },
      [part],
    );
    expect(moved.needsReview).toBe('NO_LINE');
    expect(moved.geometry).toEqual(part.geometry);
  });

  it('keeps an earlier flag until the closure is saved again', () => {
    const [moved] = reprojectClosures(road, [{ ...part, needsReview: 'MOVED' }]);
    expect(moved.needsReview).toBe('MOVED');
  });
});

describe('dead ends follow a change to the road line', () => {
  it('swaps START and END when the line is reversed', () => {
    expect(reprojectDeadEnd('START', road, line(36.2, 36.199))).toEqual({ value: 'END', reversed: true, moved: [] });
    expect(reprojectDeadEnd('BOTH', road, line(36.2, 36.199)).value).toBe('BOTH');
  });

  it('keeps the mark when its end stayed put, and lists a marked end that moved', () => {
    // The end moves about 20 m: the start (the dead end) did not.
    expect(reprojectDeadEnd('START', road, line(36.199, 36.20018)).moved).toEqual([]);
    expect(reprojectDeadEnd('END', road, line(36.199, 36.20018)).moved).toEqual(['end']);
  });

  it('nothing to carry for a road without a dead end', () => {
    expect(reprojectDeadEnd('NONE', road, line(36.2, 36.199))).toEqual({ value: 'NONE', reversed: false, moved: [] });
  });
});
