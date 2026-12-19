/**
 * Default settings: the telecom coverage estimate (grid size, propagation model parameters, level thresholds per
 * technology), editable in Settings → Telecom coverage. Add-only: a stored setting is never overwritten, and a
 * marker in seed_markers keeps a setting someone removed from coming back.
 *
 *   npm run db:seed-settings
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client.js';
import { DEFAULT_COVERAGE_SETTINGS } from '../src/telecom/coverage.math.js';
import { SETTING_KEY } from '../src/telecom/coverage.engine.js';

const SEED = 'settings';
const DEFAULTS: Record<string, unknown> = { [SETTING_KEY]: DEFAULT_COVERAGE_SETTINGS };

export async function seedSettings(prisma: PrismaClient) {
  const marked = new Set((await prisma.seedMarker.findMany({ where: { seed: SEED }, select: { recordId: true } })).map((row) => row.recordId));
  const added: string[] = [];
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (marked.has(key)) continue;
    const exists = await prisma.setting.findUnique({ where: { key }, select: { key: true } });
    if (!exists) {
      await prisma.setting.create({ data: { key, value: value as Prisma.InputJsonValue } });
      added.push(key);
    }
    await prisma.seedMarker.create({ data: { seed: SEED, recordId: key } });
  }
  return { added, total: Object.keys(DEFAULTS).length };
}

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  try {
    const result = await seedSettings(prisma);
    console.log(`settings: ${result.added.length} added${result.added.length ? ` (${result.added.join(', ')})` : ', already present'}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
