/**
 * Writes the sample utility networks (electricity, wastewater, telecommunications, water) to PostgreSQL: the same
 * networks, nodes and segments the map used to generate in the browser, from the same inputs (the map's roads and
 * building footprints in frontend/public/old, and the citadel mound's elevation). Every record has
 * source = "simulated" and is shown with a "Sample data" badge.
 *
 *   npm run db:seed-networks              add what is missing (idempotent; edits made in the console are kept)
 *   npm run db:seed-networks -- --reset   restore every sample record to its generated state
 *   npm run db:seed-networks -- --check   compare the database with the generator, change nothing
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
import { generateNetworks, groundElevation, NETWORKS, NETWORK_KINDS, type FeatureCollection, type MapMeta, type NetworkKind, type NodeType, type Point2 } from './network-generator.js';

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

type Rows = { networks: Prisma.UtilityNetworkCreateManyInput[]; nodes: Prisma.NetworkNodeCreateManyInput[]; segments: Prisma.NetworkSegmentCreateManyInput[] };

/** The rows to write, computed from the map files. Pure: the same files always give the same rows. */
export function buildRows(roads: FeatureCollection, details: FeatureCollection, meta: MapMeta): Rows {
  const generated = generateNetworks(roads, meta, groundElevation(details, meta), details);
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
  const reset = process.argv.includes('--reset'), check = process.argv.includes('--check');
  try {
    const rows = await loadRows();
    const expected = { nodes: digest(rows.nodes as { id: string; geometry: unknown }[]), segments: digest(rows.segments as { id: string; geometry: unknown }[]) };
    if (!check) {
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
    console.log(JSON.stringify({ mode: check ? 'check' : reset ? 'reset' : 'seed', generated: { nodes: rows.nodes.length, segments: rows.segments.length }, inDatabase: { nodes: nodes.length, segments: segments.length }, matchesGenerator: actual.nodes === expected.nodes && actual.segments === expected.segments, digest: actual, summary }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
