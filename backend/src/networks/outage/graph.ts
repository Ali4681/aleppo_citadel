/**
 * Network outage analysis on an undirected graph (nodes = facilities and junctions, edges = pipes and cables), with
 * no database or framework: built once per network type and reused for every analysis (17k edges run in a few ms).
 *
 *  - reach():    multi-source BFS from the source nodes over edges and nodes that are in service. A node is cut off
 *                when a source reaches it in the intact network (`covered`) but not with the breaks. Nodes no source
 *                reaches even when nothing is broken are a gap in the data (an island without a source), not an
 *                outage. Without any source node, each connected part of the intact network is assumed to be fed
 *                through its largest surviving piece ("assumedLargest"), so damage still shows what it separates.
 *  - bridges():  Tarjan's bridge-finding (iterative), with what each bridge alone would cut off: the side without a
 *                source (or the smaller side, without sources), its node count and the buildings linked to it.
 *  - causes():   for each cut-off piece, the broken edges and nodes on its boundary (why it lost service).
 */
export type Graph = {
  n: number;
  m: number;
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  /** CSR adjacency: neighbours of v are adjNode[adjStart[v] .. adjStart[v + 1]), through adjEdge. */
  adjStart: Int32Array;
  adjNode: Int32Array;
  adjEdge: Int32Array;
};

export function buildGraph(n: number, edges: readonly (readonly [number, number])[]): Graph {
  const m = edges.length;
  const edgeFrom = new Int32Array(m),
    edgeTo = new Int32Array(m),
    degree = new Int32Array(n + 1);
  edges.forEach(([a, b], index) => {
    edgeFrom[index] = a;
    edgeTo[index] = b;
    degree[a] += 1;
    if (b !== a) degree[b] += 1;
  });
  const adjStart = new Int32Array(n + 1);
  for (let v = 0; v < n; v += 1) adjStart[v + 1] = adjStart[v] + degree[v];
  const fill = adjStart.slice(0, n),
    adjNode = new Int32Array(adjStart[n]),
    adjEdge = new Int32Array(adjStart[n]);
  edges.forEach(([a, b], index) => {
    adjNode[fill[a]] = b;
    adjEdge[fill[a]++] = index;
    if (b !== a) {
      adjNode[fill[b]] = a;
      adjEdge[fill[b]++] = index;
    }
  });
  return { n, m, edgeFrom, edgeTo, adjStart, adjNode, adjEdge };
}

export type Broken = { edges: Uint8Array; nodes: Uint8Array };
export const noBreaks = (graph: Graph): Broken => ({ edges: new Uint8Array(graph.m), nodes: new Uint8Array(graph.n) });

/** Connected components over the edges and nodes that are not broken (broken nodes get -1). */
export function components(graph: Graph, broken: Broken): { id: Int32Array; size: number[] } {
  const id = new Int32Array(graph.n).fill(-1),
    size: number[] = [],
    queue = new Int32Array(graph.n);
  for (let start = 0; start < graph.n; start += 1) {
    if (id[start] !== -1 || broken.nodes[start]) continue;
    const component = size.length;
    let head = 0,
      tail = 0,
      count = 0;
    id[start] = component;
    queue[tail++] = start;
    while (head < tail) {
      const v = queue[head++];
      count += 1;
      for (let i = graph.adjStart[v]; i < graph.adjStart[v + 1]; i += 1) {
        const w = graph.adjNode[i];
        if (broken.edges[graph.adjEdge[i]] || broken.nodes[w] || id[w] !== -1) continue;
        id[w] = component;
        queue[tail++] = w;
      }
    }
    size.push(count);
  }
  return { id, size };
}

export type Reach = {
  served: Uint8Array;
  /** BFS hops from the nearest source (-1 when cut off): flow runs from lower to higher (reversed for sewers). */
  depth: Int32Array;
  /** Reached from a source when nothing is broken (all 1 in assumedLargest mode). Only these can be cut off. */
  covered: Uint8Array;
  mode: 'sources' | 'assumedLargest';
};

function bfs(graph: Graph, seeds: Iterable<number>, broken: Broken) {
  const depth = new Int32Array(graph.n).fill(-1),
    queue = new Int32Array(graph.n),
    served = new Uint8Array(graph.n);
  let head = 0,
    tail = 0;
  for (const v of seeds)
    if (depth[v] === -1) {
      depth[v] = 0;
      queue[tail++] = v;
    }
  while (head < tail) {
    const v = queue[head++];
    served[v] = 1;
    for (let i = graph.adjStart[v]; i < graph.adjStart[v + 1]; i += 1) {
      const w = graph.adjNode[i];
      if (broken.edges[graph.adjEdge[i]] || broken.nodes[w] || depth[w] !== -1) continue;
      depth[w] = depth[v] + 1;
      queue[tail++] = w;
    }
  }
  return { served, depth };
}

/**
 * Which nodes are served. With source nodes: reached from a working source. Without any: in each part of the intact
 * network, the largest piece that survives the breaks (ties: the piece with the lowest node index).
 */
export function reach(graph: Graph, isSource: Uint8Array, broken: Broken): Reach {
  const seeds: number[] = [];
  const hasSources = isSource.some((value) => value === 1);
  if (hasSources) {
    for (let v = 0; v < graph.n; v += 1) if (isSource[v] && !broken.nodes[v]) seeds.push(v);
    const covered = bfs(
      graph,
      Array.from({ length: graph.n }, (_, v) => v).filter((v) => isSource[v]),
      noBreaks(graph),
    ).served;
    return { ...bfs(graph, seeds, broken), covered, mode: 'sources' };
  }
  const intact = components(graph, noBreaks(graph)),
    now = components(graph, broken);
  // The largest surviving piece of each intact part, seeded with one of its nodes.
  const best = new Map<number, { piece: number; size: number; node: number }>();
  for (let v = 0; v < graph.n; v += 1) {
    const piece = now.id[v];
    if (piece < 0) continue;
    const current = best.get(intact.id[v]);
    if (!current || now.size[piece] > current.size) best.set(intact.id[v], { piece, size: now.size[piece], node: v });
  }
  for (const { node } of best.values()) seeds.push(node);
  return { ...bfs(graph, seeds, broken), covered: new Uint8Array(graph.n).fill(1), mode: 'assumedLargest' };
}

export type Bridge = { edge: number; cutNodes: number; cutWeight: number; cutSide: number[] | null };

/**
 * Bridges of the graph without its broken parts (iterative Tarjan: an edge (p, c) of the DFS tree is a bridge when
 * low[c] > disc[p]). For each, the side it would cut off among the nodes served now: the side without a source, or
 * the smaller side when the network has no source nodes. `weight` is the number of buildings linked to each node.
 * Bridges that would cut nothing off (both sides fed, or the part is already cut off) are left out.
 */
export function bridges(graph: Graph, isSource: Uint8Array, broken: Broken, weight: ArrayLike<number>, options: { keepSides?: boolean } = {}): Bridge[] {
  const { n } = graph;
  const now = reach(graph, isSource, broken);
  const disc = new Int32Array(n).fill(-1),
    low = new Int32Array(n),
    parentEdge = new Int32Array(n).fill(-1);
  const size = new Int32Array(n),
    sources = new Int32Array(n),
    heavy = new Float64Array(n);
  const order: number[] = [],
    result: Bridge[] = [];
  const stackNode = new Int32Array(n),
    stackNext = new Int32Array(n);
  let time = 0;
  for (let root = 0; root < n; root += 1) {
    if (disc[root] !== -1 || broken.nodes[root]) continue;
    const start = order.length;
    let top = 0;
    stackNode[0] = root;
    stackNext[0] = graph.adjStart[root];
    disc[root] = low[root] = time++;
    order.push(root);
    while (top >= 0) {
      const v = stackNode[top];
      if (stackNext[top] < graph.adjStart[v + 1]) {
        const i = stackNext[top]++,
          w = graph.adjNode[i],
          e = graph.adjEdge[i];
        if (broken.edges[e] || broken.nodes[w] || e === parentEdge[v]) continue;
        if (disc[w] === -1) {
          parentEdge[w] = e;
          disc[w] = low[w] = time++;
          order.push(w);
          top += 1;
          stackNode[top] = w;
          stackNext[top] = graph.adjStart[w];
        } else if (disc[w] < low[v]) low[v] = disc[w];
      } else {
        top -= 1;
        if (top >= 0) {
          const p = stackNode[top];
          if (low[v] < low[p]) low[p] = low[v];
        }
      }
    }
    // Subtree sums in reverse discovery order (children before parents).
    const members = order.slice(start);
    for (const v of members) {
      size[v] = 1;
      sources[v] = isSource[v] ? 1 : 0;
      heavy[v] = weight[v] ?? 0;
    }
    for (let k = members.length - 1; k > 0; k -= 1) {
      const v = members[k],
        e = parentEdge[v],
        p = graph.edgeFrom[e] === v ? graph.edgeTo[e] : graph.edgeFrom[e];
      size[p] += size[v];
      sources[p] += sources[v];
      heavy[p] += heavy[v];
    }
    if (!now.served[root]) continue; // the whole part is cut off already (or has no source at all): nothing new to cut
    const total = size[root],
      totalSources = sources[root],
      totalWeight = heavy[root];
    for (let k = 1; k < members.length; k += 1) {
      const c = members[k],
        e = parentEdge[c],
        p = graph.edgeFrom[e] === c ? graph.edgeTo[e] : graph.edgeFrom[e];
      if (low[c] <= disc[p]) continue;
      // true: the subtree under c is cut off; false: the rest of the part is.
      let subtree: boolean | null;
      if (now.mode === 'sources') subtree = sources[c] === 0 ? true : totalSources - sources[c] === 0 ? false : null;
      else subtree = size[c] <= total - size[c];
      if (subtree === null) continue;
      const cutNodes = subtree ? size[c] : total - size[c],
        cutWeight = subtree ? heavy[c] : totalWeight - heavy[c];
      let cutSide: number[] | null = null;
      if (options.keepSides) {
        const inSubtree = new Set<number>();
        const walk = [c];
        while (walk.length) {
          const v = walk.pop()!;
          inSubtree.add(v);
          for (let i = graph.adjStart[v]; i < graph.adjStart[v + 1]; i += 1) {
            const w = graph.adjNode[i];
            if (graph.adjEdge[i] !== e && !inSubtree.has(w) && parentEdge[w] === graph.adjEdge[i] && !broken.edges[graph.adjEdge[i]]) walk.push(w);
          }
        }
        cutSide = subtree ? [...inSubtree] : members.filter((v) => !inSubtree.has(v));
      }
      result.push({ edge: e, cutNodes, cutWeight, cutSide });
    }
  }
  return result.sort((a, b) => b.cutWeight - a.cutWeight || b.cutNodes - a.cutNodes || a.edge - b.edge);
}

/**
 * Why each cut-off node lost service: the broken edges and nodes on the boundary of its cut-off piece (at most
 * `limit` of each). Nodes outside `covered` (no source even when nothing is broken) have no cause and are left out.
 */
export function causes(graph: Graph, served: Uint8Array, broken: Broken, limit = 5, covered?: Uint8Array): Map<number, { edges: number[]; nodes: number[] }> {
  const piece = new Int32Array(graph.n).fill(-1),
    queue = new Int32Array(graph.n);
  const found: { edges: number[]; nodes: number[] }[] = [];
  for (let start = 0; start < graph.n; start += 1) {
    if (served[start] || broken.nodes[start] || piece[start] !== -1 || (covered && !covered[start])) continue;
    const id = found.length,
      edges = new Set<number>(),
      nodes = new Set<number>();
    let head = 0,
      tail = 0;
    piece[start] = id;
    queue[tail++] = start;
    while (head < tail) {
      const v = queue[head++];
      for (let i = graph.adjStart[v]; i < graph.adjStart[v + 1]; i += 1) {
        const w = graph.adjNode[i],
          e = graph.adjEdge[i];
        if (broken.edges[e]) {
          edges.add(e);
          continue;
        }
        if (broken.nodes[w]) {
          nodes.add(w);
          continue;
        }
        if (!served[w] && piece[w] === -1) {
          piece[w] = id;
          queue[tail++] = w;
        }
      }
    }
    found.push({ edges: [...edges].slice(0, limit), nodes: [...nodes].slice(0, limit) });
  }
  const result = new Map<number, { edges: number[]; nodes: number[] }>();
  for (let v = 0; v < graph.n; v += 1) {
    if (piece[v] >= 0) result.set(v, found[piece[v]]);
    else if (broken.nodes[v]) result.set(v, { edges: [], nodes: [v] });
  }
  return result;
}
