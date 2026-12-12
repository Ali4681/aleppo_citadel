import { describe, expect, it } from 'vitest';
import type { NetworkEdge, NetworkNode, Point2 } from './network-generator.js';
import { chooseTies } from './seed-networks.js';

const node = (id: string, point: Point2): NetworkNode => ({ id, kind: 'water', point, depth: 1, height: 0, connections: 1, nodeType: 'junction', simulated: true });
const edge = (from: NetworkNode, to: NetworkNode): NetworkEdge => ({
  id: `${from.id}-${to.id}`, kind: 'water', from: from.point, to: to.point, fromHeight: 0, toHeight: 0, depth: 1, height: 0,
  diameterMm: 100, length: 10, road: '', status: 'normal', attributes: {}, simulated: true,
});

describe('chooseTies', () => {
  // Fed part: a–b. Island c–d sits 30 m from b; island e sits 20 m from d (and 50 m from b).
  const a = node('a', [0, 0]), b = node('b', [10, 0]), c = node('c', [40, 0]), d = node('d', [50, 0]), e = node('e', [70, 0]);
  const nodes = [a, b, c, d, e], edges = [edge(a, b), edge(c, d)];

  it('joins every part without a source to the rest, by the shortest way out', () => {
    const ties = chooseTies(nodes, edges, [a], () => true).map(([x, y]) => [x.id, y.id].sort().join('-')).sort();
    expect(ties).toEqual(['b-c', 'd-e']);
  });

  it('adds nothing when every part already reaches a source', () => {
    expect(chooseTies([a, b, c, d], [...edges, edge(b, c)], [a], () => true)).toEqual([]);
  });

  it('prefers a tie that clears buildings to a slightly shorter one that does not', () => {
    const f = node('f', [40, 5]); // 30.4 m from b, as an alternative to c (30 m)
    const ties = chooseTies([a, b, c, d, f], [...edges, edge(c, f)], [a], (from, to) => !(to[0] === 40 && to[1] === 0) && !(from[0] === 40 && from[1] === 0));
    expect(ties.map(([x, y]) => [x.id, y.id].sort().join('-'))).toEqual(['b-f']);
  });
});
