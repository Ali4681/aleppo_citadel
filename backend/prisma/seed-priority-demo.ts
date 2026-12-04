/**
 * Demo data for intervention priority: gives 80 existing buildings that have no damage value yet an approved damage
 * percentage, a use, a heritage flag and (for about two thirds) a repair cost in USD, then recomputes every score.
 * Half of them are chosen within 15 m of a primary, secondary or tertiary road so that collapse risk varies.
 * The choice is deterministic. The buildings' previous values are kept in the settings table (key
 * "priority.demo"), so the demo can be taken out again exactly.
 *
 *   npm run db:seed-priority-demo              seed (does nothing when already seeded)
 *   npm run db:seed-priority-demo -- --remove  restore every touched field and recompute
 *
 * The 8 buildings with real damage values are never touched. Writes go straight to the database (no assessments,
 * no change-log entries), like the other seeds.
 */
import 'dotenv/config';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PriorityService } from '../src/priority/priority.service.js';
import { MAJOR_ROAD_CLASSES, NEAR_ROAD_METERS, type BuildingUseKey } from '../src/priority/priority.math.js';
import { nearAnyRoad, type Shape } from '../src/priority/geo.js';

const KEY = 'priority.demo';
const COUNT = 80;
type Original = { damagePercent: number | null; use: string; heritageProtected: boolean; repairCost: string | null; costCurrency: string | null };

/** Small seeded generator (mulberry32) so the same buildings and values come out every time. */
function random(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const USES: [BuildingUseKey, number][] = [['RESIDENTIAL', 36], ['COMMERCIAL', 14], ['MIXED_USE', 8], ['EDUCATIONAL', 9], ['HEALTHCARE', 5], ['GOVERNMENT', 4], ['CULTURAL', 4], ['STORAGE', 8], ['INDUSTRIAL', 5], ['OTHER', 7]];

const prisma = new PrismaService();
try {
  const stored = await prisma.setting.findUnique({ where: { key: KEY } });
  if (process.argv.includes('--remove')) {
    if (!stored) { console.log('No priority demo data to remove.'); process.exit(0); }
    const originals = (stored.value as { buildings: Record<string, Original> }).buildings;
    await prisma.$transaction(async (tx) => {
      for (const [id, original] of Object.entries(originals)) {
        await tx.building.update({ where: { id }, data: { damagePercent: original.damagePercent, use: original.use as BuildingUseKey, heritageProtected: original.heritageProtected, repairCost: original.repairCost == null ? null : new Prisma.Decimal(original.repairCost), costCurrency: original.costCurrency } });
      }
      await tx.setting.delete({ where: { key: KEY } });
    });
    console.log(`Restored ${Object.keys(originals).length} buildings. Scored now: ${await new PriorityService(prisma).recomputeAll()}.`);
  } else if (stored) {
    console.log(`Priority demo data is already seeded (${Object.keys((stored.value as { buildings: object }).buildings).length} buildings). Use --remove first to reseed.`);
  } else {
    const next = random(20261204);
    const candidates = await prisma.building.findMany({
      where: { deletedAt: null, damagePercent: null }, orderBy: { id: 'asc' },
      select: { id: true, use: true, heritageProtected: true, repairCost: true, costCurrency: true, damagePercent: true, footprintAreaSqm: true, levels: true, geometry: true, minLongitude: true, minLatitude: true, maxLongitude: true, maxLatitude: true },
    });
    const roads = (await prisma.road.findMany({ where: { deletedAt: null, roadClass: { in: [...MAJOR_ROAD_CLASSES] } }, select: { geometry: true, minLongitude: true, minLatitude: true, maxLongitude: true, maxLatitude: true } }))
      .map((road) => ({ geometry: road.geometry as Shape, minLongitude: Number(road.minLongitude), minLatitude: Number(road.minLatitude), maxLongitude: Number(road.maxLongitude), maxLatitude: Number(road.maxLatitude) }));
    const shuffled = candidates.map((row) => ({ row, order: next() })).sort((a, b) => a.order - b.order).map(({ row }) => row);
    const near: typeof candidates = [], far: typeof candidates = [];
    for (const row of shuffled) {
      if (near.length >= COUNT / 2 && far.length >= COUNT / 2) break;
      const isNear = nearAnyRoad(row.geometry as Shape, { minLongitude: Number(row.minLongitude), minLatitude: Number(row.minLatitude), maxLongitude: Number(row.maxLongitude), maxLatitude: Number(row.maxLatitude) }, roads, NEAR_ROAD_METERS);
      const bucket = isNear ? near : far;
      if (bucket.length < COUNT / 2) bucket.push(row);
    }
    const chosen = [...near, ...far];
    const pickUse = () => { let roll = next() * USES.reduce((sum, [, weight]) => sum + weight, 0); for (const [use, weight] of USES) { roll -= weight; if (roll < 0) return use; } return 'OTHER' as const; };
    const originals: Record<string, Original> = {};
    await prisma.$transaction(async (tx) => {
      for (const row of chosen) {
        originals[row.id] = { damagePercent: row.damagePercent, use: row.use, heritageProtected: row.heritageProtected, repairCost: row.repairCost == null ? null : String(row.repairCost), costCurrency: row.costCurrency };
        const use = row.use !== 'OTHER' ? row.use : pickUse();
        const damagePercent = Math.min(100, 5 * Math.round((10 + next() * 92) / 5));
        const heritageProtected = row.heritageProtected || next() < (use === 'RELIGIOUS' || use === 'CULTURAL' ? 0.6 : 0.12);
        const area = Number(row.footprintAreaSqm ?? 120) * Math.max(1, row.levels ?? 2);
        const repairCost = next() < 0.65 ? Math.max(500, Math.round((area * 180 * damagePercent) / 100 / 100) * 100) : null;
        await tx.building.update({ where: { id: row.id }, data: { damagePercent, use, heritageProtected, ...(repairCost == null ? {} : { repairCost: new Prisma.Decimal(repairCost), costCurrency: 'USD' }) } });
      }
      await tx.setting.create({ data: { key: KEY, value: { seededAt: new Date().toISOString(), note: 'Demo values for intervention priority; npm run db:seed-priority-demo -- --remove restores them.', buildings: originals } } });
    });
    console.log(`Seeded ${chosen.length} buildings (${near.length} near a main road). Scored now: ${await new PriorityService(prisma).recomputeAll()}.`);
  }
} finally {
  await prisma.$disconnect();
}
