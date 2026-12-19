/**
 * Rebuilds the district (neighbourhood) of every network node and segment from the neighbourhood boundaries
 * (src/networks/districts.ts): a node by its point, a segment by the midpoint of its length. Area-limited users see
 * network data in their neighbourhoods only, so this is what puts the networks on their map. Writes only the
 * district column of nodes and segments whose district changes.
 *
 *   npm run db:assign-districts                   set the district of everything inside a boundary
 *   npm run db:assign-districts -- --clear-outside also clear the district of what lies outside every boundary
 *   npm run db:assign-districts -- --dry-run       count what would change, write nothing
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { anchorOf, districtLocator } from '../src/networks/districts.js';

const dryRun = process.argv.includes('--dry-run'),
  clearOutside = process.argv.includes('--clear-outside');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
try {
  const started = Date.now();
  const areas = (await prisma.neighborhood.findMany({ select: { name: true, boundary: true } })).filter((area) => area.boundary);
  if (!areas.length) {
    console.log(
      'No neighbourhood has a boundary yet, so nothing was assigned. Import them first: npm run db:import-neighbourhoods -- --file <boundaries.geojson>',
    );
  } else {
    const locate = districtLocator(areas.map((area) => ({ name: area.name, geometry: area.boundary as never })));
    const [nodes, segments] = await Promise.all([
      prisma.networkNode.findMany({ where: { deletedAt: null }, select: { id: true, district: true, geometry: true } }),
      prisma.networkSegment.findMany({ where: { deletedAt: null }, select: { id: true, district: true, geometry: true } }),
    ]);
    const plan = (rows: { id: string; district: string | null; geometry: unknown }[]) => {
      const changes = new Map<string | null, string[]>();
      const counts = new Map<string, number>();
      let outside = 0;
      for (const row of rows) {
        const district = locate(anchorOf(row.geometry as never));
        if (district) counts.set(district, (counts.get(district) ?? 0) + 1);
        else outside += 1;
        const next = district ?? (clearOutside ? null : row.district);
        if (next !== row.district) {
          const list = changes.get(next) ?? [];
          list.push(row.id);
          changes.set(next, list);
        }
      }
      return { changes, counts, outside, changed: [...changes.values()].reduce((sum, list) => sum + list.length, 0) };
    };
    const nodePlan = plan(nodes),
      segmentPlan = plan(segments);
    if (!dryRun) {
      await prisma.$transaction(
        async (tx) => {
          for (const [district, ids] of nodePlan.changes)
            for (let i = 0; i < ids.length; i += 5000) await tx.networkNode.updateMany({ where: { id: { in: ids.slice(i, i + 5000) } }, data: { district } });
          for (const [district, ids] of segmentPlan.changes)
            for (let i = 0; i < ids.length; i += 5000)
              await tx.networkSegment.updateMany({ where: { id: { in: ids.slice(i, i + 5000) } }, data: { district } });
        },
        { timeout: 120_000 },
      );
    }
    console.log(
      `${dryRun ? 'Would change' : 'Changed'} the district of ${nodePlan.changed} of ${nodes.length} nodes and ${segmentPlan.changed} of ${segments.length} segments (${areas.length} boundaries, ${Date.now() - started} ms).`,
    );
    for (const area of areas)
      console.log(
        `  ${area.name.padEnd(24)} ${String(nodePlan.counts.get(area.name) ?? 0).padStart(6)} nodes ${String(segmentPlan.counts.get(area.name) ?? 0).padStart(6)} segments`,
      );
    console.log(
      `  ${'outside every boundary'.padEnd(24)} ${String(nodePlan.outside).padStart(6)} nodes ${String(segmentPlan.outside).padStart(6)} segments${clearOutside ? ' (district cleared)' : ' (district kept)'}`,
    );
  }
} finally {
  await prisma.$disconnect();
}
