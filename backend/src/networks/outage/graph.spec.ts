import { bridges, buildGraph, causes, components, noBreaks, reach, type Broken } from './graph.js';
import { computeLinks, toFootprint } from './links.js';

const sources = (n: number, ...ids: number[]) => {
  const value = new Uint8Array(n);
  for (const id of ids) value[id] = 1;
  return value;
};
const breaking = (n: number, m: number, edges: number[] = [], nodes: number[] = []): Broken => {
  const broken = { edges: new Uint8Array(m), nodes: new Uint8Array(n) };
  for (const e of edges) broken.edges[e] = 1;
  for (const v of nodes) broken.nodes[v] = 1;
  return broken;
};
const list = (values: Uint8Array) => [...values].flatMap((value, index) => (value ? [index] : []));

describe('outage reachability', () => {
  // 0 (source) — 1 — 2 — 3
  const chain = buildGraph(4, [
    [0, 1],
    [1, 2],
    [2, 3],
  ]);

  it('chain: breaking a segment cuts off everything beyond it, with that segment as the cause', () => {
    expect(list(reach(chain, sources(4, 0), noBreaks(chain)).served)).toEqual([0, 1, 2, 3]);
    const broken = breaking(4, 3, [1]);
    const result = reach(chain, sources(4, 0), broken);
    expect(list(result.served)).toEqual([0, 1]);
    expect([...result.depth]).toEqual([0, 1, -1, -1]);
    const why = causes(chain, result.served, broken);
    expect(why.get(2)).toEqual({ edges: [1], nodes: [] });
    expect(why.get(3)).toEqual({ edges: [1], nodes: [] });
  });

  it('chain: a broken node cuts off what is behind it and is its own cause', () => {
    const broken = breaking(4, 3, [], [2]);
    const result = reach(chain, sources(4, 0), broken);
    expect(list(result.served)).toEqual([0, 1]);
    expect(causes(chain, result.served, broken).get(3)).toEqual({ edges: [], nodes: [2] });
  });

  it('an island no source reaches even intact is a data gap, not cut off, and has no cause', () => {
    // 0 (source) — 1 — 2      3 — 4 (no source)
    const graph = buildGraph(5, [
      [0, 1],
      [1, 2],
      [3, 4],
    ]);
    const intact = reach(graph, sources(5, 0), noBreaks(graph));
    expect(list(intact.covered)).toEqual([0, 1, 2]);
    expect(list(intact.served)).toEqual([0, 1, 2]);
    const broken = breaking(5, 3, [1]);
    const result = reach(graph, sources(5, 0), broken);
    expect(list(result.covered)).toEqual([0, 1, 2]);
    // Cut off = covered but not served: only 2. 3 and 4 were never fed.
    expect(list(result.covered).filter((v) => !result.served[v])).toEqual([2]);
    const why = causes(graph, result.served, broken, 5, result.covered);
    expect(why.get(2)).toEqual({ edges: [1], nodes: [] });
    expect(why.has(3)).toBe(false);
    // No bridge in the island counts: it is not served to begin with.
    expect(bridges(graph, sources(5, 0), noBreaks(graph), [0, 0, 5, 7, 7]).map((bridge) => bridge.edge)).toEqual([0, 1]);
  });

  it('without sources every node is covered (assumedLargest)', () => {
    expect(list(reach(chain, sources(4), breaking(4, 3, [1])).covered)).toEqual([0, 1, 2, 3]);
  });

  it('loop with an alternative path: one break causes no outage', () => {
    // 0 (source) — 1 — 2 — 3 — 0 (a ring) and 2 — 4
    const ring = buildGraph(5, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
      [2, 4],
    ]);
    for (const edge of [0, 1, 2, 3]) expect(list(reach(ring, sources(5, 0), breaking(5, 5, [edge])).served)).toEqual([0, 1, 2, 3, 4]);
    // Two breaks on both sides of 2 do cut it (and 4) off.
    expect(list(reach(ring, sources(5, 0), breaking(5, 5, [1, 2])).served)).toEqual([0, 1, 3]);
  });

  it('multiple sources: a node stays served while any source reaches it', () => {
    // 0 (source) — 1 — 2 — 3 — 4 (source)
    const line = buildGraph(5, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(list(reach(line, sources(5, 0, 4), breaking(5, 4, [1])).served)).toEqual([0, 1, 2, 3, 4]);
    expect(list(reach(line, sources(5, 0, 4), breaking(5, 4, [1, 2])).served)).toEqual([0, 1, 3, 4]);
    // A broken source feeds nothing.
    expect(list(reach(line, sources(5, 0, 4), breaking(5, 4, [1], [4])).served)).toEqual([0, 1]);
  });

  it('without sources, each intact part is fed through its largest surviving piece', () => {
    // Part A: 0 — 1 — 2 — 3 — 4; part B: 5 — 6 (separate from the start)
    const graph = buildGraph(7, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [5, 6],
    ]);
    const intact = reach(graph, new Uint8Array(7), noBreaks(graph));
    expect(intact.mode).toBe('assumedLargest');
    expect(list(intact.served)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(list(reach(graph, new Uint8Array(7), breaking(7, 5, [3])).served)).toEqual([0, 1, 2, 3, 5, 6]);
    expect(components(graph, noBreaks(graph)).size).toEqual([5, 2]);
  });
});

describe('critical segments (bridges)', () => {
  it('finds the bridge between two loops and counts what it cuts off, with the buildings linked there', () => {
    // Loop A: 0 (source) 1 2 · bridge 2 — 3 · loop B: 3 4 5 · a spur 5 — 6
    const graph = buildGraph(7, [
      [0, 1],
      [1, 2],
      [2, 0],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 3],
      [5, 6],
    ]);
    const weight = [0, 0, 0, 1, 2, 0, 4];
    const found = bridges(graph, sources(7, 0), noBreaks(graph), weight, { keepSides: true });
    expect(found.map((bridge) => bridge.edge)).toEqual([3, 7]);
    expect(found[0]).toMatchObject({ edge: 3, cutNodes: 4, cutWeight: 7 });
    expect(found[0].cutSide!.sort((a, b) => a - b)).toEqual([3, 4, 5, 6]);
    expect(found[1]).toMatchObject({ edge: 7, cutNodes: 1, cutWeight: 4 });
    // The bridge's own what-if agrees with its count.
    expect(list(reach(graph, sources(7, 0), breaking(7, 8, [3])).served)).toEqual([0, 1, 2]);
  });

  it('a bridge with a source on both sides cuts nothing; parallel segments are not bridges', () => {
    const line = buildGraph(3, [
      [0, 1],
      [1, 2],
    ]);
    expect(bridges(line, sources(3, 0, 2), noBreaks(line), [1, 1, 1])).toEqual([]);
    const doubled = buildGraph(3, [
      [0, 1],
      [0, 1],
      [1, 2],
    ]);
    expect(bridges(doubled, sources(3, 0), noBreaks(doubled), [0, 0, 5]).map((bridge) => bridge.edge)).toEqual([2]);
  });

  it('ignores parts already cut off, and uses the smaller side without sources', () => {
    const line = buildGraph(5, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    // Segment 0 is broken now: 1..4 are already cut off, so nothing there is critical any more.
    expect(bridges(line, sources(5, 0), breaking(5, 4, [0]), [1, 1, 1, 1, 1])).toEqual([]);
    const noSource = bridges(line, new Uint8Array(5), noBreaks(line), [1, 1, 1, 1, 1]);
    expect(noSource.map((bridge) => [bridge.edge, bridge.cutNodes])).toEqual([
      [1, 2],
      [2, 2],
      [0, 1],
      [3, 1],
    ]);
  });

  it('handles a long chain without recursion limits', () => {
    const n = 50_000;
    const graph = buildGraph(
      n,
      Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as const),
    );
    const found = bridges(graph, sources(n, 0), noBreaks(graph), new Float64Array(n).fill(1));
    expect(found).toHaveLength(n - 1);
    expect(found[0]).toMatchObject({ edge: 0, cutNodes: n - 1 });
  });
});

describe('building links', () => {
  const lon0 = 37.16,
    lat0 = 36.2,
    m = 1 / 111_195; // ~1 m of latitude in degrees
  const square = {
    type: 'Polygon',
    coordinates: [
      [
        [lon0, lat0],
        [lon0 + (10 * m) / Math.cos((lat0 * Math.PI) / 180), lat0],
        [lon0 + (10 * m) / Math.cos((lat0 * Math.PI) / 180), lat0 + 10 * m],
        [lon0, lat0 + 10 * m],
        [lon0, lat0],
      ],
    ],
  };

  it('links each building to the nearest node of each type within the distance', () => {
    const links = computeLinks(
      [{ id: 'b1', geometry: square }],
      [
        { id: 'near', type: 'WATER', lon: lon0, lat: lat0 - 20 * m },
        { id: 'nearer', type: 'WATER', lon: lon0, lat: lat0 - 5 * m },
        { id: 'inside', type: 'ELECTRICITY', lon: lon0 + 3 * m, lat: lat0 + 5 * m },
        { id: 'far', type: 'TELECOMMUNICATIONS', lon: lon0, lat: lat0 - 80 * m },
      ],
      50,
    );
    const byType = Object.fromEntries(links.map((link) => [link.utilityType, link]));
    expect(byType.WATER.nodeId).toBe('nearer');
    expect(byType.WATER.distanceM).toBeCloseTo(5, 0);
    expect(byType.ELECTRICITY).toMatchObject({ nodeId: 'inside', distanceM: 0 });
    expect(byType.TELECOMMUNICATIONS).toBeUndefined();
  });

  it('measures to the nearest footprint edge, 0 inside', () => {
    const shape: [number, number][][] = [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ];
    expect(toFootprint(5, 5, shape)).toBe(0);
    expect(toFootprint(13, 14, shape)).toBe(5);
    expect(toFootprint(5, -2, shape)).toBe(2);
  });
});
