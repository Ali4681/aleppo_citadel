/**
 * Prints the network outage analysis for the whole city (read-only): sources per network, the current outage,
 * the top critical segments and the analysis time. `npm run db:outage-report [-- --top 5]`
 */
import 'dotenv/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { OutageService } from '../src/networks/outage/outage.service.js';
import { PERMISSION_KEYS } from '../src/access/catalog.js';
import type { Actor } from '../src/access/access.js';

const flag = process.argv.indexOf('--top');
const top = flag > 0 ? Number(process.argv[flag + 1]) || 5 : 5;
const prisma = new PrismaService();
const actor: Actor = {
  id: 'report',
  email: 'report@localhost',
  name: 'report',
  roles: [],
  permissions: PERMISSION_KEYS,
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  landing: 'dashboard',
};
try {
  const outage = new OutageService(prisma);
  let started = performance.now();
  const config = await outage.config(actor);
  console.log(
    `Graph load (first call, cached afterwards): ${Math.round(performance.now() - started)} ms. Links computed ${config.linksComputedAt?.toISOString() ?? 'never'}.`,
  );
  for (const network of config.networks) {
    console.log(
      `\n${network.utilityType}${network.sampleData ? ' (simulated data)' : ''}: ${network.nodes} nodes, ${network.segments} segments, ${network.buildingsLinked} buildings linked`,
    );
    console.log(
      `  sources: ${network.sources} (${network.markedSources} marked; configured kinds: ${network.sourceKinds.join(', ') || 'none'}) → mode ${network.sourceMode}`,
    );
    const sourceNodes = await prisma.networkNode.findMany({
      where: { id: { in: network.sourceNodeIds } },
      select: { externalId: true, nodeKind: true, geometry: true },
      orderBy: { externalId: 'asc' },
    });
    for (const node of sourceNodes)
      console.log(`    ${node.nodeKind.padEnd(10)} ${node.externalId}  ${JSON.stringify((node.geometry as { coordinates?: number[] }).coordinates)}`);
    started = performance.now();
    const now = await outage.analyse(network.utilityType, actor);
    const tookNow = Math.round(performance.now() - started);
    console.log(
      `  current: ${now.counts.brokenSegments} broken segments, ${now.counts.brokenNodes} broken nodes → ${now.counts.cutOffNodes} nodes and ${now.counts.cutOffSegments} segments cut off, ${now.counts.buildingsWithoutService} buildings without service, ${now.counts.kmWithoutService} of ${now.counts.kmTotal} km without service (${tookNow} ms)`,
    );
    console.log(
      `  not connected to any source in the data (islands, not counted as outage): ${now.counts.uncoveredNodes} nodes, ${now.counts.uncoveredSegments} segments, ${now.counts.buildingsNotCovered} buildings`,
    );
    started = performance.now();
    const critical = await outage.critical(network.utilityType, actor, top);
    console.log(`  critical segments: ${critical.total} bridges (${Math.round(performance.now() - started)} ms); top ${top}:`);
    for (const segment of critical.segments)
      console.log(
        `    ${segment.rank}. ${segment.externalId ?? segment.segmentId}  ${segment.lengthM} m → ${segment.buildingsCutOff} buildings, ${segment.cutOffNodes} nodes`,
      );
    if (critical.segments[0]) {
      started = performance.now();
      const whatIf = await outage.analyse(network.utilityType, actor, { segmentIds: [critical.segments[0].segmentId] });
      console.log(`  what-if (break #1): ${whatIf.counts.buildingsWithoutService} buildings without service (${Math.round(performance.now() - started)} ms)`);
    }
  }
  started = performance.now();
  const summary = await outage.summary(actor);
  console.log(
    `\nAll networks: ${summary.buildingsWithoutService} distinct buildings without some service now, ${summary.buildingsNotCovered} linked only to islands for some network (summary ${Math.round(performance.now() - started)} ms).`,
  );
} finally {
  await prisma.$disconnect();
}
