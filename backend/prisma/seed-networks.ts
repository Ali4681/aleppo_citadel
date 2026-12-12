/**
 * Writes the sample utility networks (electricity, wastewater, telecommunications, water) to PostgreSQL: the same
 * networks, nodes and segments the map used to generate in the browser, from the same inputs (the map's roads and
 * building footprints in frontend/public/old, and the citadel mound's elevation). Every record has
 * source = "simulated" and is shown with a "Sample data" badge.
 *
 *   npm run db:seed-networks              add what is missing (idempotent; edits made in the console are kept)
 *   npm run db:seed-networks -- --reset   restore every sample record to its generated state
 *   npm run db:seed-networks -- --check   compare the database with the generator, change nothing
 *   npm run db:seed-networks -- --sources-only
 *                                         add only the missing source nodes and their links (refuses when any other
 *                                         sample record is missing, so nothing else is re-created or changed)
 *
 * Each network also gets 2–4 source nodes (water tank/pump, wastewater outfall, electricity substation, telephone
 * exchange), joined to the network by a short segment, so the outage analysis runs from real sources (see
 * chooseSources below). Their ids derive from the node they are joined to, so they are the same on every run.
 * Parts of a network that no source would reach are joined to the rest by short tie segments (chooseTies), so
 * every built part is served and a break anywhere shows what it cuts off. A plain run adds them to an existing database.
 *
 * Ids are UUIDv5-style hashes of the generator's element ids, and the generator is deterministic (seededValue), so
 * every run produces identical rows.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../src/generated/prisma/client.js';
import { generateNetworks, groundElevation, placementTest, NETWORKS, NETWORK_KINDS, type FeatureCollection, type MapMeta, type NetworkEdge, type NetworkKind, type NetworkNode, type NodeType, type Point2 } from './network-generator.js';

export const SAMPLE_SOURCE = 'simulated';
const SOURCE_DIRECTORY = resolve(import.meta.dirname, '../../frontend/public/old');
const DISCLAIMER = 'Sample data generated from the map roads. Not a field survey and not verified infrastructure.';
const BATCH = 1000;

export function stableUuid(value: string) {
  const bytes = createHash('sha256').update(`aleppo-simulation:${value}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UTILITY: Record<NetworkKind, 'ELECTRICITY' | 'WASTEWATER' | 'TELECOMMUNICATIONS' | 'WATER'> = { electricity: 'ELECTRICITY', sewer: 'WASTEWATER', telephone: 'TELECOMMUNICATIONS', water: 'WATER' };
const NODE_KIND: Record<NodeType, 'POLE' | 'TRANSFORMER' | 'MANHOLE' | 'VALVE' | 'JUNCTION'> = { pole: 'POLE', transformer: 'TRANSFORMER', manhole: 'MANHOLE', valve: 'VALVE', junction: 'JUNCTION' };
const NAMES: Record<NetworkKind, [string, string]> = {
  electricity: ['Electricity network (sample data)', 'شبكة الكهرباء (بيانات تجريبية)'],
  sewer: ['Wastewater network (sample data)', 'شبكة الصرف الصحي (بيانات تجريبية)'],
  telephone: ['Telecommunications network (sample data)', 'شبكة الاتصالات (بيانات تجريبية)'],
  water: ['Water network (sample data)', 'شبكة المياه (بيانات تجريبية)'],
};
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Source node kinds per network: the first for the main source, the second for the others. */
const SOURCE_KIND: Record<NetworkKind, ['TANK' | 'OUTFALL' | 'SUBSTATION' | 'EXCHANGE', 'PUMP' | 'OUTFALL' | 'SUBSTATION' | 'EXCHANGE']> = {
  water: ['TANK', 'PUMP'], sewer: ['OUTFALL', 'OUTFALL'], electricity: ['SUBSTATION', 'SUBSTATION'], telephone: ['EXCHANGE', 'EXCHANGE'],
};
/** The main lines (trunks) of each network in the generated data; electricity has no such marker. */
const TRUNK: Record<NetworkKind, (edge: NetworkEdge) => boolean> = {
  water: (edge) => edge.diameterMm >= 250, sewer: (edge) => edge.diameterMm >= 500, telephone: (edge) => Number(edge.attributes.fibreCount) >= 96, electricity: () => false,
};
const MAX_SOURCES = 4;
/** Besides the largest part (which gets two sources), a connected part gets a source when it holds this share of the network's nodes. */
const SOURCE_PART_SHARE = 0.01, SOURCE_PART_MIN_NODES = 30;
const SOURCE_OFFSET_M = [8, 6, 4];
export const SOURCE_PREFIX = 'SIM-SOURCE:', SOURCE_LINK_PREFIX = 'SIM-SOURCE-LINK:';

/**
 * Where each network is fed. The largest connected part gets two sources far apart (one in each half, split between
 * its two most distant nodes), so no single short link can cut the whole network off; each other part holding at
 * least 1 % of the nodes gets one, up to four in all. Within a half or part the source is
 *  - for wastewater, the lowest node of the trunk (the outfall: sewers run downhill toward it);
 *  - otherwise, the trunk node nearest the edge of the map, where the main line enters the Old City;
 *  - without a trunk (electricity), the node nearest the centre of the half or part.
 * Ties are broken by node id, so the choice is deterministic.
 */
export function chooseSources(kind: NetworkKind, nodes: NetworkNode[], edges: NetworkEdge[], size: { width: number; height: number }): { node: NetworkNode; main: boolean; centre: Point2 }[] {
  const key = (point: Point2) => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
  const index = new Map(nodes.map((node, i) => [key(node.point), i]));
  const parent = nodes.map((_, i) => i), trunk = new Uint8Array(nodes.length);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (const edge of edges) {
    const a = index.get(key(edge.from)), b = index.get(key(edge.to)); if (a === undefined || b === undefined) continue;
    parent[find(a)] = find(b);
    if (TRUNK[kind](edge)) { trunk[a] = 1; trunk[b] = 1; }
  }
  const parts = new Map<number, number[]>();
  nodes.forEach((_, i) => { const root = find(i); const list = parts.get(root) ?? []; list.push(i); parts.set(root, list); });
  const byId = (a: number, b: number) => (nodes[a].id < nodes[b].id ? -1 : 1);
  const ranked = [...parts.values()].map((list) => list.sort(byId)).sort((a, b) => b.length - a.length || byId(a[0], b[0]));
  const centreOf = (list: number[]): Point2 => [list.reduce((sum, i) => sum + nodes[i].point[0], 0) / list.length, list.reduce((sum, i) => sum + nodes[i].point[1], 0) / list.length];
  const distance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const edgeDistance = (p: Point2) => Math.min(p[0], p[1], size.width - p[0], size.height - p[1]);
  const best = (list: number[], score: (i: number) => number) => list.reduce((chosen, i) => (score(i) < score(chosen) - 1e-9 ? i : chosen), list[0]);
  const pick = (list: number[]) => {
    const trunkNodes = list.filter((i) => trunk[i]), centre = centreOf(list);
    if (kind === 'sewer') return best(trunkNodes.length ? trunkNodes : list, (i) => -nodes[i].depth);
    if (trunkNodes.length) return best(trunkNodes, (i) => edgeDistance(nodes[i].point));
    return best(list, (i) => distance(nodes[i].point, centre));
  };
  const chosen: { node: NetworkNode; main: boolean; centre: Point2 }[] = [];
  const [largest, ...others] = ranked;
  if (!largest) return chosen;
  const centre = centreOf(largest);
  const a = best(largest, (i) => -distance(nodes[i].point, centre)), b = best(largest, (i) => -distance(nodes[i].point, nodes[a].point));
  const halves = [largest.filter((i) => distance(nodes[i].point, nodes[a].point) <= distance(nodes[i].point, nodes[b].point)), largest.filter((i) => distance(nodes[i].point, nodes[a].point) > distance(nodes[i].point, nodes[b].point))];
  for (const half of halves) if (half.length) chosen.push({ node: nodes[pick(half)], main: chosen.length === 0, centre: centreOf(largest) });
  const minimum = Math.max(SOURCE_PART_MIN_NODES, Math.ceil(nodes.length * SOURCE_PART_SHARE));
  for (const part of others) {
    if (chosen.length >= MAX_SOURCES || part.length < minimum) break;
    chosen.push({ node: nodes[pick(part)], main: false, centre: centreOf(part) });
  }
  return chosen;
}

export const TIE_PREFIX = 'SIM-TIE:';
const TIE_CELL_M = 25;

/**
 * The generator follows the roads, and some road pieces never meet the rest (overhead lines skip lanes under 3 m in
 * the Old City), so parts of each network would have no source at all: breaking anything there would change
 * nothing, because nothing there was ever served. Each such part is joined to the nearest node of another part by
 * one short tie segment (Borůvka over the parts: every round, each part without a source takes its shortest way
 * out), until every part reaches a source. A tie that clears buildings is preferred to a slightly shorter one that
 * crosses them. Deterministic: candidates are ranked by length, then node id.
 */
export function chooseTies(nodes: NetworkNode[], edges: NetworkEdge[], sources: NetworkNode[], clear: (from: Point2, to: Point2) => boolean): [NetworkNode, NetworkNode][] {
  const key = (point: Point2) => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
  const order = nodes.map((_, i) => i).sort((a, b) => (nodes[a].id < nodes[b].id ? -1 : 1));
  const index = new Map(nodes.map((node, i) => [key(node.point), i]));
  const parent = nodes.map((_, i) => i), fed = new Uint8Array(nodes.length);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra === rb) return false; parent[ra] = rb; fed[rb] = fed[ra] | fed[rb]; return true; };
  for (const edge of edges) { const a = index.get(key(edge.from)), b = index.get(key(edge.to)); if (a !== undefined && b !== undefined) union(a, b); }
  for (const source of sources) { const i = index.get(key(source.point)); if (i !== undefined) fed[find(i)] = 1; }
  if (!fed.some(Boolean)) return [];
  const grid = new Map<string, number[]>(), cellOf = (p: Point2) => [Math.floor(p[0] / TIE_CELL_M), Math.floor(p[1] / TIE_CELL_M)];
  for (const i of order) { const [cx, cy] = cellOf(nodes[i].point); const list = grid.get(`${cx},${cy}`) ?? []; list.push(i); grid.set(`${cx},${cy}`, list); }
  const cells = [...grid.keys()].map((cell) => cell.split(',').map(Number));
  const span = Math.max(...cells.map(([x]) => x)) - Math.min(...cells.map(([x]) => x)) + Math.max(...cells.map(([, y]) => y)) - Math.min(...cells.map(([, y]) => y)) + 2;
  const distance = (a: number, b: number) => Math.hypot(nodes[a].point[0] - nodes[b].point[0], nodes[a].point[1] - nodes[b].point[1]);
  /** Nodes outside i's part within `slack` metres of the nearest one, nearest first. */
  const nearestOutside = (i: number, slack: number) => {
    const root = find(i), [cx, cy] = cellOf(nodes[i].point), found: [number, number][] = [];
    let best = Infinity;
    for (let ring = 0; ring <= span; ring += 1) {
      if ((ring - 1) * TIE_CELL_M > best + slack) break;
      for (let dx = -ring; dx <= ring; dx += 1) for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (find(j) !== root) { const d = distance(i, j); found.push([j, d]); best = Math.min(best, d); }
      }
    }
    return found.filter(([, d]) => d <= best + slack);
  };
  const ties: [NetworkNode, NetworkNode][] = [];
  for (;;) {
    const parts = new Map<number, number[]>();
    for (const i of order) { const root = find(i); if (!fed[root]) { const list = parts.get(root) ?? []; list.push(i); parts.set(root, list); } }
    if (!parts.size) return ties;
    const chosen: [number, number, number][] = [];
    for (const members of parts.values()) {
      const candidates = members.flatMap((i) => nearestOutside(i, 15).map(([j, d]) => [i, j, d] as [number, number, number]));
      candidates.sort((x, y) => x[2] - y[2] || (nodes[x[0]].id < nodes[y[0]].id ? -1 : nodes[x[0]].id > nodes[y[0]].id ? 1 : nodes[x[1]].id < nodes[y[1]].id ? -1 : 1));
      const shortest = candidates[0][2];
      chosen.push(candidates.find(([i, j, d]) => d <= shortest * 1.5 + 5 && clear(nodes[i].point, nodes[j].point)) ?? candidates[0]);
    }
    chosen.sort((x, y) => x[2] - y[2] || (nodes[x[0]].id < nodes[y[0]].id ? -1 : 1));
    for (const [i, j] of chosen) if (union(i, j)) ties.push([nodes[i], nodes[j]]);
  }
}

type Rows = { networks: Prisma.UtilityNetworkCreateManyInput[]; nodes: Prisma.NetworkNodeCreateManyInput[]; segments: Prisma.NetworkSegmentCreateManyInput[] };

/** The rows to write, computed from the map files. Pure: the same files always give the same rows. */
export function buildRows(roads: FeatureCollection, details: FeatureCollection, meta: MapMeta): Rows {
  const elevation = groundElevation(details, meta);
  const generated = generateNetworks(roads, meta, elevation, details);
  const toLonLat = (point: Point2): [number, number] => [round(meta.lon0 + point[0] / meta.kx, 8), round(meta.lat0 + point[1] / meta.ky, 8)];
  const bounds = (points: [number, number][]) => ({
    minLongitude: Math.min(...points.map((p) => p[0])), minLatitude: Math.min(...points.map((p) => p[1])),
    maxLongitude: Math.max(...points.map((p) => p[0])), maxLatitude: Math.max(...points.map((p) => p[1])),
  });
  const networkId = (kind: NetworkKind) => stableUuid(`network:${kind}`);
  const nodeKey = (kind: string, point: Point2) => `${kind}:${point[0].toFixed(2)},${point[1].toFixed(2)}`;
  const nodeIds = new Map<string, string>();

  const nodes = generated.nodes.map((node): Prisma.NetworkNodeCreateManyInput => {
    const externalId = `SIM-NODE:${node.id}`, id = stableUuid(externalId), point = toLonLat(node.point);
    nodeIds.set(nodeKey(node.kind, node.point), id);
    return {
      id, networkId: networkId(node.kind), externalId, nodeKind: NODE_KIND[node.nodeType], source: SAMPLE_SOURCE, status: 'ACTIVE', condition: 'UNKNOWN',
      elevationM: round(NETWORKS[node.kind].overhead ? node.height : -node.depth, 3),
      geometry: { type: 'Point', coordinates: point }, ...bounds([point]),
      properties: { sampleData: true, disclaimer: DISCLAIMER, connections: node.connections, visualNodeType: node.nodeType, depthM: round(node.depth, 3), heightM: node.height },
    };
  });

  const segments = generated.edges.map((edge): Prisma.NetworkSegmentCreateManyInput => {
    const externalId = `SIM-SEGMENT:${edge.id}`, from = toLonLat(edge.from), to = toLonLat(edge.to);
    const numbers = edge.attributes as Record<string, string | number>;
    return {
      id: stableUuid(externalId), networkId: networkId(edge.kind), externalId, name: edge.road || null, source: SAMPLE_SOURCE,
      assetKind: NETWORKS[edge.kind].overhead ? 'OVERHEAD_LINE' : 'PIPE',
      status: edge.status === 'maintenance' ? 'UNDER_MAINTENANCE' : 'ACTIVE', condition: 'UNKNOWN',
      fromNodeId: nodeIds.get(nodeKey(edge.kind, edge.from)) ?? null, toNodeId: nodeIds.get(nodeKey(edge.kind, edge.to)) ?? null,
      material: String(numbers.material), diameterMm: edge.diameterMm, lengthMeters: edge.length, depthMeters: round(edge.depth, 2),
      ...(edge.kind === 'sewer' ? { slopePercent: Number(numbers.slopePercent) } : {}),
      ...(edge.kind === 'water' ? { pressureBar: Number(numbers.pressureBar) } : {}),
      ...(edge.kind === 'electricity' ? { voltageKv: Number(numbers.voltageV) / 1000, phases: 3 } : {}),
      ...(edge.kind === 'telephone' ? { fiberCount: Number(numbers.fibreCount) } : {}),
      geometry: { type: 'LineString', coordinates: [from, to] }, ...bounds([from, to]),
      properties: { sampleData: true, disclaimer: DISCLAIMER, fromLevelM: round(edge.fromHeight, 3), toLevelM: round(edge.toHeight, 3), heightM: edge.height, attributes: edge.attributes },
    };
  });

  // Source nodes, each joined to its chosen network node by a short segment, placed clear of buildings and the mound.
  const inside = placementTest(details, meta, elevation), size = { width: meta.W * meta.S, height: meta.H * meta.S };
  for (const kind of NETWORK_KINDS) {
    const kindNodes = generated.nodes.filter((node) => node.kind === kind), kindEdges = generated.edges.filter((edge) => edge.kind === kind);
    const trunkDiameter = Math.max(...kindEdges.map((edge) => edge.diameterMm));
    const sample = kindEdges.find((edge) => edge.diameterMm === trunkDiameter)!;
    const sources = chooseSources(kind, kindNodes, kindEdges, size);
    sources.forEach(({ node, main, centre }, order) => {
      const attachedExternalId = `SIM-NODE:${node.id}`, attachedId = stableUuid(attachedExternalId);
      const externalId = `${SOURCE_PREFIX}${kind}:${node.id}`, linkExternalId = `${SOURCE_LINK_PREFIX}${kind}:${node.id}`;
      // Outward: toward the nearest map edge for a trunk entry, else away from the centre of its part.
      const edgeGaps: [number, Point2][] = [[node.point[0], [-1, 0]], [size.width - node.point[0], [1, 0]], [node.point[1], [0, -1]], [size.height - node.point[1], [0, 1]]];
      const away: Point2 = [node.point[0] - centre[0], node.point[1] - centre[1]], awayLength = Math.hypot(...away);
      const nearEdge = edgeGaps.sort((x, y) => x[0] - y[0])[0];
      const direction: Point2 = nearEdge[0] < 60 || !awayLength ? nearEdge[1] : [away[0] / awayLength, away[1] / awayLength];
      const clear = (from: Point2, to: Point2) => { const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1])); for (let step = 1; step <= steps; step += 1) if (!inside([from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps])) return false; return true; };
      let point: Point2 | null = null;
      search: for (const metres of SOURCE_OFFSET_M) for (const degrees of [0, 45, -45, 90, -90, 135, -135, 180]) {
        const angle = degrees * Math.PI / 180, dx = direction[0] * Math.cos(angle) - direction[1] * Math.sin(angle), dy = direction[0] * Math.sin(angle) + direction[1] * Math.cos(angle);
        const candidate: Point2 = [node.point[0] + dx * metres, node.point[1] + dy * metres];
        if (clear(node.point, candidate)) { point = candidate; break search; }
      }
      point ??= [node.point[0] + direction[0] * 2, node.point[1] + direction[1] * 2];
      const overhead = NETWORKS[kind].overhead, sourceLevel = overhead ? node.height : -node.depth - (kind === 'sewer' ? 0.1 : 0), attachedLevel = overhead ? node.height : -node.depth;
      const at = toLonLat(point), attachedAt = toLonLat(node.point), length = round(Math.hypot(point[0] - node.point[0], point[1] - node.point[1]), 2);
      nodes.push({
        id: stableUuid(externalId), networkId: networkId(kind), externalId, nodeKind: SOURCE_KIND[kind][main ? 0 : 1], source: SAMPLE_SOURCE, status: 'ACTIVE', condition: 'UNKNOWN',
        elevationM: round(sourceLevel, 3), geometry: { type: 'Point', coordinates: at }, ...bounds([at]),
        properties: { sampleData: true, disclaimer: DISCLAIMER, serviceSource: true, sourceOrder: order + 1, attachedTo: attachedExternalId, connections: 1, visualNodeType: node.nodeType, depthM: round(overhead ? 0 : node.depth + (kind === 'sewer' ? 0.1 : 0), 3), heightM: node.height },
      });
      // Sewers drain toward the outfall; every other network flows out of its source.
      const [from, to, fromId, toId, fromLevel, toLevel] = kind === 'sewer'
        ? [attachedAt, at, attachedId, stableUuid(externalId), attachedLevel, sourceLevel] as const
        : [at, attachedAt, stableUuid(externalId), attachedId, sourceLevel, attachedLevel] as const;
      segments.push({
        id: stableUuid(linkExternalId), networkId: networkId(kind), externalId: linkExternalId, name: null, source: SAMPLE_SOURCE,
        assetKind: overhead ? 'OVERHEAD_LINE' : 'PIPE', status: 'ACTIVE', condition: 'UNKNOWN', fromNodeId: fromId, toNodeId: toId,
        material: String(sample.attributes.material), diameterMm: trunkDiameter, lengthMeters: length, depthMeters: round(overhead ? 0 : node.depth, 2),
        ...(kind === 'sewer' ? { slopePercent: round(((fromLevel - toLevel) / Math.max(length, 0.01)) * 100, 3) } : {}),
        ...(kind === 'water' ? { pressureBar: Number(sample.attributes.pressureBar) } : {}),
        ...(kind === 'electricity' ? { voltageKv: Number(sample.attributes.voltageV) / 1000, phases: 3 } : {}),
        ...(kind === 'telephone' ? { fiberCount: Number(sample.attributes.fibreCount) } : {}),
        geometry: { type: 'LineString', coordinates: [from, to] }, ...bounds([from, to]),
        properties: { sampleData: true, disclaimer: DISCLAIMER, serviceSourceLink: true, fromLevelM: round(fromLevel, 3), toLevelM: round(toLevel, 3), heightM: node.height, attributes: { ...sample.attributes } },
      });
    });

    // Tie segments: join every part of the network that no source reaches to the rest (see chooseTies).
    const overhead = NETWORKS[kind].overhead;
    const clearLine = (from: Point2, to: Point2) => { const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1])); for (let step = 1; step < steps; step += 1) if (!inside([from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps])) return false; return true; };
    const pointKey = (point: Point2) => `${point[0].toFixed(2)},${point[1].toFixed(2)}`;
    const incident = new Map<string, NetworkEdge>();
    for (const edge of kindEdges) for (const end of [edge.from, edge.to]) { const k = pointKey(end), seen = incident.get(k); if (!seen || edge.diameterMm < seen.diameterMm) incident.set(k, edge); }
    const smallest = kindEdges.reduce((min, edge) => (edge.diameterMm < min.diameterMm ? edge : min), kindEdges[0]);
    for (const [a, b] of chooseTies(kindNodes, kindEdges, sources.map(({ node }) => node), clearLine)) {
      const externalId = `${TIE_PREFIX}${kind}:${a.id}|${b.id}`, like = incident.get(pointKey(a.point)) ?? smallest;
      const length = round(Math.hypot(b.point[0] - a.point[0], b.point[1] - a.point[1]), 2);
      const fromLevel = overhead ? a.height : -a.depth, toLevel = overhead ? b.height : -b.depth;
      const from = toLonLat(a.point), to = toLonLat(b.point);
      segments.push({
        id: stableUuid(externalId), networkId: networkId(kind), externalId, name: null, source: SAMPLE_SOURCE,
        assetKind: overhead ? 'OVERHEAD_LINE' : 'PIPE', status: 'ACTIVE', condition: 'UNKNOWN',
        fromNodeId: stableUuid(`SIM-NODE:${a.id}`), toNodeId: stableUuid(`SIM-NODE:${b.id}`),
        material: String(like.attributes.material), diameterMm: like.diameterMm, lengthMeters: length, depthMeters: round(overhead ? 0 : (a.depth + b.depth) / 2, 2),
        ...(kind === 'sewer' ? { slopePercent: round(((fromLevel - toLevel) / Math.max(length, 0.01)) * 100, 3) } : {}),
        ...(kind === 'water' ? { pressureBar: Number(like.attributes.pressureBar) } : {}),
        ...(kind === 'electricity' ? { voltageKv: Number(like.attributes.voltageV) / 1000, phases: 3 } : {}),
        ...(kind === 'telephone' ? { fiberCount: Number(like.attributes.fibreCount) } : {}),
        geometry: { type: 'LineString', coordinates: [from, to] }, ...bounds([from, to]),
        properties: { sampleData: true, disclaimer: DISCLAIMER, tie: true, fromLevelM: round(fromLevel, 3), toLevelM: round(toLevel, 3), heightM: overhead ? Math.max(a.height, b.height) : 0, attributes: { ...like.attributes } },
      });
    }
  }

  const networks = NETWORK_KINDS.map((kind): Prisma.UtilityNetworkCreateManyInput => {
    const points = nodes.filter((node) => node.networkId === networkId(kind)).map((node) => (node.geometry as { coordinates: [number, number] }).coordinates);
    const box = points.length ? bounds(points) : null;
    const [name, nameAr] = NAMES[kind];
    return {
      id: networkId(kind), name, nameAr, utilityType: UTILITY[kind], operator: 'Sample data', description: DISCLAIMER, status: 'ACTIVE', source: SAMPLE_SOURCE,
      ...(box ? { geometry: { type: 'Point', coordinates: [round((box.minLongitude + box.maxLongitude) / 2, 8), round((box.minLatitude + box.maxLatitude) / 2, 8)] }, ...box } : {}),
    };
  });
  return { networks, nodes, segments };
}

export async function loadRows() {
  const [meta, roads, details] = await Promise.all(['meta.json', 'roads.geojson', 'details.geojson'].map((file) => readFile(resolve(SOURCE_DIRECTORY, file), 'utf8').then(JSON.parse)));
  return buildRows(roads as FeatureCollection, details as FeatureCollection, meta as MapMeta);
}

/** A digest of the rows (order-independent), to show that two runs or the database and the generator agree. */
export function digest(rows: { id: string; geometry: unknown }[]) {
  return createHash('sha256').update(rows.map((row) => `${row.id}:${JSON.stringify(row.geometry)}`).sort().join('\n')).digest('hex').slice(0, 16);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Configure backend/.env first.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  const reset = process.argv.includes('--reset'), check = process.argv.includes('--check'), sourcesOnly = process.argv.includes('--sources-only');
  try {
    const rows = await loadRows();
    const expected = { nodes: digest(rows.nodes as { id: string; geometry: unknown }[]), segments: digest(rows.segments as { id: string; geometry: unknown }[]) };
    if (sourcesOnly) {
      // Add only the missing source nodes and their links; refuse if anything else from the generator is missing.
      const isSourceRow = (row: { externalId?: string | null }) => Boolean(row.externalId?.startsWith(SOURCE_PREFIX) || row.externalId?.startsWith(SOURCE_LINK_PREFIX));
      const [nodeIds, segmentIds] = await Promise.all([
        prisma.networkNode.findMany({ where: { id: { in: rows.nodes.map((row) => row.id!) } }, select: { id: true } }).then((found) => new Set(found.map((row) => row.id))),
        prisma.networkSegment.findMany({ where: { id: { in: rows.segments.map((row) => row.id!) } }, select: { id: true } }).then((found) => new Set(found.map((row) => row.id))),
      ]);
      const missingNodes = rows.nodes.filter((row) => !nodeIds.has(row.id!)), missingSegments = rows.segments.filter((row) => !segmentIds.has(row.id!));
      const other = [...missingNodes, ...missingSegments].filter((row) => !isSourceRow(row));
      if (other.length) throw new Error(`${other.length} other sample records are missing (for example ${other.slice(0, 3).map((row) => row.externalId).join(', ')}). Run without --sources-only to restore them.`);
      if ((await prisma.utilityNetwork.count({ where: { id: { in: rows.networks.map((row) => row.id!) } } })) !== rows.networks.length) throw new Error('A sample network is missing. Run without --sources-only.');
      await prisma.$transaction(async (tx) => {
        if (missingNodes.length) await tx.networkNode.createMany({ data: missingNodes });
        if (missingSegments.length) await tx.networkSegment.createMany({ data: missingSegments });
      });
      console.log(JSON.stringify({ added: { nodes: missingNodes.map((row) => ({ externalId: row.externalId, kind: row.nodeKind, coordinates: (row.geometry as { coordinates: number[] }).coordinates })), segments: missingSegments.map((row) => ({ externalId: row.externalId, lengthMeters: row.lengthMeters })) } }, null, 2));
    } else if (!check) {
      if (reset) {
        // Hard delete and rewrite only the sample records; networks are upserted so their ids never change.
        await prisma.networkSegment.deleteMany({ where: { source: SAMPLE_SOURCE } });
        await prisma.networkNode.deleteMany({ where: { source: SAMPLE_SOURCE, fromSegments: { none: {} }, toSegments: { none: {} } } });
      }
      for (const network of rows.networks) {
        await prisma.utilityNetwork.upsert({ where: { id: network.id! }, create: network, update: reset ? { ...network, deletedAt: null } : { source: SAMPLE_SOURCE } });
      }
      for (let index = 0; index < rows.nodes.length; index += BATCH) await prisma.networkNode.createMany({ data: rows.nodes.slice(index, index + BATCH), skipDuplicates: true });
      for (let index = 0; index < rows.segments.length; index += BATCH) await prisma.networkSegment.createMany({ data: rows.segments.slice(index, index + BATCH), skipDuplicates: true });
    }
    const [nodes, segments] = await Promise.all([
      prisma.networkNode.findMany({ where: { source: SAMPLE_SOURCE, deletedAt: null }, select: { id: true, geometry: true } }),
      prisma.networkSegment.findMany({ where: { source: SAMPLE_SOURCE, deletedAt: null }, select: { id: true, geometry: true } }),
    ]);
    const actual = { nodes: digest(nodes), segments: digest(segments) };
    const summary = await prisma.$queryRaw<{ utilityType: string; nodes: number; segments: number }[]>`
      SELECT n."utilityType"::text AS "utilityType",
             (SELECT count(*) FROM "NetworkNode" o WHERE o."networkId" = n.id AND o.source = ${SAMPLE_SOURCE} AND o."deletedAt" IS NULL)::int AS nodes,
             (SELECT count(*) FROM "NetworkSegment" s WHERE s."networkId" = n.id AND s.source = ${SAMPLE_SOURCE} AND s."deletedAt" IS NULL)::int AS segments
      FROM "UtilityNetwork" n WHERE n.source = ${SAMPLE_SOURCE} ORDER BY 1`;
    console.log(JSON.stringify({ mode: check ? 'check' : sourcesOnly ? 'sourcesOnly' : reset ? 'reset' : 'seed', generated: { nodes: rows.nodes.length, segments: rows.segments.length }, inDatabase: { nodes: nodes.length, segments: segments.length }, matchesGenerator: actual.nodes === expected.nodes && actual.segments === expected.segments, digest: actual, summary }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
