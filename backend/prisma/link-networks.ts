/**
 * Rebuilds building_network_links: each building is linked to the nearest node of each network type within the
 * maximum distance of its footprint (src/networks/outage/links.ts). Nodes that are not built yet (PLANNED) are skipped.
 * The only writer of that table; it replaces every
 * link in one transaction and changes nothing else.
 *
 *   npm run db:link-networks                    (default distance: NETWORK_LINK_MAX_DISTANCE_M or 50 m)
 *   npm run db:link-networks -- --max-distance 80
 *   tsx prisma/link-networks.ts --if-stale      (npm run dev: only when the table is empty, e.g. a fresh clone,
 *                                                or a building or node changed after the links were computed)
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { computeLinks } from '../src/networks/outage/links.js';
import { LINK_MAX_DISTANCE_M, NOT_BUILT_STATUSES } from '../src/networks/outage/outage.config.js';

const flag = process.argv.indexOf('--max-distance');
const maxDistance = flag > 0 ? Number(process.argv[flag + 1]) : LINK_MAX_DISTANCE_M;
if (!Number.isFinite(maxDistance) || maxDistance <= 0 || maxDistance > 1000) throw new Error('--max-distance must be a number of metres between 0 and 1000.');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
try {
  if (process.argv.includes('--if-stale')) {
    const [row] = await prisma.$queryRawUnsafe<{ stale: boolean }[]>(`
      SELECT NOT EXISTS (SELECT 1 FROM "building_network_links")
          OR EXISTS (SELECT 1 FROM "Building" WHERE "updatedAt" > (SELECT max("computedAt") FROM "building_network_links"))
          OR EXISTS (SELECT 1 FROM "NetworkNode" WHERE "updatedAt" > (SELECT max("computedAt") FROM "building_network_links")) AS stale`);
    if (!row?.stale) { console.log('Building network links are up to date.'); process.exit(0); }
  }
  const started = Date.now();
  const [buildings, nodes] = await Promise.all([
    prisma.building.findMany({ where: { deletedAt: null }, select: { id: true, geometry: true } }),
    prisma.networkNode.findMany({ where: { deletedAt: null, network: { deletedAt: null }, status: { notIn: [...NOT_BUILT_STATUSES] } }, select: { id: true, geometry: true, network: { select: { utilityType: true } } } }),
  ]);
  const points = nodes.flatMap((node) => {
    const geometry = node.geometry as { type?: string; coordinates?: number[] } | null;
    return geometry?.type === 'Point' && geometry.coordinates ? [{ id: node.id, type: node.network.utilityType, lon: geometry.coordinates[0], lat: geometry.coordinates[1] }] : [];
  });
  const links = computeLinks(buildings.map((building) => ({ id: building.id, geometry: building.geometry as never })), points, maxDistance);
  const computedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.buildingNetworkLink.deleteMany({});
    for (let index = 0; index < links.length; index += 5000) {
      await tx.buildingNetworkLink.createMany({ data: links.slice(index, index + 5000).map((link) => ({ ...link, utilityType: link.utilityType as never, computedAt })) });
    }
  }, { timeout: 120_000 });
  const byType = new Map<string, { count: number; total: number }>();
  for (const link of links) { const entry = byType.get(link.utilityType) ?? { count: 0, total: 0 }; entry.count += 1; entry.total += link.distanceM; byType.set(link.utilityType, entry); }
  console.log(`Linked ${buildings.length} buildings to ${points.length} network nodes (within ${maxDistance} m) in ${Date.now() - started} ms:`);
  for (const [type, { count, total }] of [...byType].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${type.padEnd(20)} ${String(count).padStart(6)} buildings linked, mean distance ${(total / count).toFixed(1)} m`);
} finally { await prisma.$disconnect(); }
