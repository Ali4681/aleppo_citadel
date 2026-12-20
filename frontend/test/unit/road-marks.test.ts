/**
 * Road markings on the map: dead-end values and the "⊥" marker, and closures measured along the road the same way as
 * the API (backend src/assets/closures.ts), with points snapped to the line.
 */
import { describe, expect, it } from 'vitest';
import { beyond, endsOfValue, markerPath, roadEnds, valueOfEnds } from '@/lib/map/dead-ends';
import { fitMenu, fitTip } from '@/lib/map/map-tip';
import { cutLines, lengthOf, pointAt, snapToLine } from '@/lib/map/closure-geometry';
import { cutLines as apiCut, lengthOf as apiLength } from '../../../backend/src/assets/closures';

const road = {
  type: 'LineString',
  coordinates: [
    [37.16, 36.199],
    [37.16, 36.1995],
    [37.16, 36.2],
  ],
};

describe('dead ends', () => {
  it('turns ends into values and back', () => {
    expect(endsOfValue('BOTH')).toEqual(['start', 'end']);
    expect(endsOfValue('NONE')).toEqual([]);
    expect(valueOfEnds(['end'])).toBe('END');
    expect(valueOfEnds(['start', 'end'])).toBe('BOTH');
    expect(valueOfEnds([])).toBe('NONE');
  });

  it('finds each end with the point before it, and draws a stem along the road and a bar across it', () => {
    const ends = roadEnds(road as never)!;
    expect(ends.start).toEqual({ position: [37.16, 36.199], previous: [37.16, 36.1995] });
    expect(ends.end).toEqual({ position: [37.16, 36.2], previous: [37.16, 36.1995] });
    // A road going right ends at (100, 50): the stem is horizontal, the bar vertical through the end.
    expect(markerPath({ x: 100, y: 50 }, { x: 0, y: 50 }, 10)).toBe('M88.0,50.0L100.0,50.0M100.0,60.0L100.0,40.0');
  });
});

describe('closures along the road', () => {
  it('measures and cuts exactly like the API', () => {
    expect(lengthOf(road)).toBeCloseTo(apiLength(road), 6);
    expect(cutLines(road, 30, 80)).toEqual(apiCut(road, 30, 80));
  });

  it('snaps a clicked point to the line and finds the point at a distance', () => {
    const middle = pointAt(road, lengthOf(road) / 2)!;
    expect(middle[1]).toBeCloseTo(36.1995, 6);
    // 5 m east of the road, at the middle: snapped onto it.
    const { along, distance } = snapToLine(road, [37.16 + 5 / 89_900, 36.1995]);
    expect(along).toBeCloseTo(lengthOf(road) / 2, 0);
    expect(distance).toBeCloseTo(5, 0);
  });
});

describe('map tooltip placement', () => {
  // The window is 1000 px wide; the top bar ends at 64 px.
  it('stays above the point when there is room', () => {
    expect(fitTip({ top: 200, left: 400, right: 600 }, 64, 1000)).toEqual({ below: false, shift: 0 });
  });
  it('flips under the point when it would go over the top bar', () => {
    expect(fitTip({ top: 30, left: 400, right: 600 }, 64, 1000).below).toBe(true);
  });
  it('moves back inside the window at either side (the same in both reading directions: physical pixels)', () => {
    expect(fitTip({ top: 200, left: -40, right: 160 }, 64, 1000).shift).toBe(48);
    expect(fitTip({ top: 200, left: 900, right: 1100 }, 64, 1000).shift).toBe(-108);
  });
});

describe('dead-end handle', () => {
  it('sits past the end of the road, along its direction', () => {
    expect(beyond({ x: 100, y: 100 }, { x: 100, y: 50 }, 18)).toEqual({ x: 100, y: 118 });
    expect(beyond({ x: 100, y: 100 }, { x: 100, y: 100 }, 18)).toEqual({ x: 100, y: 100 });
  });
});

describe('map menu placement', () => {
  // The free map area runs from 64 px to 828 px; the menu is 300 px tall, opened 16 px from a point.
  const box = (y: number) => ({ top: y + 16, bottom: y + 316, height: 300, left: 400, right: 680 });
  it('opens below the point when it fits', () => {
    expect(fitMenu(box(300), { x: 540, y: 300 }, 16, 64, 828, 1000)).toEqual({ above: false, top: null, shift: 0 });
  });
  it('opens above the point when below it would run under the legend', () => {
    expect(fitMenu(box(600), { x: 540, y: 600 }, 16, 64, 828, 1000).above).toBe(true);
  });
  it('is pinned inside the map when it fits neither way', () => {
    const tall = { top: 216, bottom: 916, height: 700, left: 400, right: 680 };
    expect(fitMenu(tall, { x: 540, y: 200 }, 16, 64, 828, 1000)).toEqual({ above: false, top: 128, shift: 0 });
  });
});
