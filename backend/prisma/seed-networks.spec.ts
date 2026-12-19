import { describe, expect, it } from 'vitest';
import type { NetworkEdge, NetworkNode, Point2 } from './network-generator.js';
import { chooseTies, openGroundRouter, type Router } from './seed-networks.js';

const node = (id: string, point: Point2): NetworkNode => ({
  id,
  kind: 'water',
  point,
  depth: 1,
  height: 0,
  connections: 1,
  nodeType: 'junction',
  simulated: true,
});
const edge = (from: NetworkNode, to: NetworkNode): NetworkEdge => ({
  id: `${from.id}-${to.id}`,
  kind: 'water',
  from: from.point,
  to: to.point,
  fromHeight: 0,
  toHeight: 0,
  depth: 1,
  height: 0,
  diameterMm: 100,
  length: 10,
  road: '',
  status: 'normal',
  attributes: {},
  simulated: true,
});
const straight: Router = (from, to) => [from, to];
const pair = (tie: { from: NetworkNode; to: NetworkNode }) => [tie.from.id, tie.to.id].sort().join('-');

describe('chooseTies', () => {
  // Fed part: a–b. Island c–d sits 30 m from b; island e sits 20 m from d (and 60 m from b).
  const a = node('a', [0, 0]),
    b = node('b', [10, 0]),
    c = node('c', [40, 0]),
    d = node('d', [50, 0]),
    e = node('e', [70, 0]);
  const nodes = [a, b, c, d, e],
    edges = [edge(a, b), edge(c, d)];

  it('joins every part without a source to the rest, by the shortest way out', () => {
    expect(chooseTies(nodes, edges, [a], straight).map(pair).sort()).toEqual(['b-c', 'd-e']);
  });

  it('adds nothing when every part already reaches a source', () => {
    expect(chooseTies([a, b, c, d], [...edges, edge(b, c)], [a], straight)).toEqual([]);
  });

  it('ranks ends by the length of the way, not the straight distance', () => {
    const f = node('f', [40, 8]); // 31 m from b straight, against 30 m for c, but c can only be reached the long way round
    const route: Router = (from, to) => ((to[0] === 40 && to[1] === 0) || (from[0] === 40 && from[1] === 0) ? [from, [25, 30], to] : [from, to]);
    const ties = chooseTies([a, b, c, d, f], [...edges, edge(c, f)], [a], route);
    expect(ties.map(pair)).toEqual(['b-f']);
    expect(ties[0].length).toBeCloseTo(Math.hypot(30, 8));
  });

  it('runs straight when no way is found', () => {
    const ties = chooseTies([a, b, c, d], edges, [a], () => null);
    expect(ties.map((tie) => tie.path)).toEqual([[c.point, b.point]]); // from the part without a source toward the rest
  });
});

describe('openGroundRouter', () => {
  // A 10 m × 10 m building from (10,10) to (20,20) on a 40 m × 40 m map.
  const open = (p: Point2) => !(p[0] > 10 && p[0] < 20 && p[1] > 10 && p[1] < 20);
  const route = openGroundRouter(open, { width: 40, height: 40 }, 10);
  const crosses = (path: Point2[]) =>
    path.some(
      (p, i) =>
        i > 0 &&
        Array.from(
          { length: 100 },
          (_, s) => [path[i - 1][0] + ((p[0] - path[i - 1][0]) * s) / 100, path[i - 1][1] + ((p[1] - path[i - 1][1]) * s) / 100] as Point2,
        ).some((q) => !open(q)),
    );

  it('goes straight when nothing is in the way', () => {
    expect(route([2, 2], [30, 5])).toEqual([
      [2, 2],
      [30, 5],
    ]);
  });

  it('goes round a building instead of over it, with few bends', () => {
    const path = route([5, 15], [25, 15])!;
    expect(path[0]).toEqual([5, 15]);
    expect(path.at(-1)).toEqual([25, 15]);
    expect(crosses(path)).toBe(false);
    expect(path.length).toBeLessThanOrEqual(5);
  });
});
