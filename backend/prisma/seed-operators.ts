/**
 * The telecom operators the sample towers belong to (MTN and Syriatel), as rows of telecom_operators.
 *
 * Idempotent and add-only: every operator has a fixed id and a row in seed_markers ("operators", id). An operator
 * already marked is never touched again, so one someone edited or deleted stays as they left it. A row that exists
 * without a marker (the migration that replaced the operator enum creates them for existing towers) is adopted, not
 * changed. An operator whose code another operator already uses is not added (and is marked, so it is not retried).
 *
 *   npm run db:seed-operators
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

export const OPERATOR_SEED = 'operators';

/** Fixed ids: the migration 20261219120000_telecom_operators and the sample towers use the same ones. */
export const SAMPLE_OPERATORS = [
  { id: '5e1c0a00-7d2b-4f6e-9a10-000000000001', nameEn: 'MTN', nameAr: 'إم تي إن', code: 'MTN', color: 'blue', sortOrder: 1 },
  { id: '5e1c0a00-7d2b-4f6e-9a10-000000000002', nameEn: 'Syriatel', nameAr: 'سيريتل', code: 'SYR', color: 'orange', sortOrder: 2 },
] as const;
export type SampleOperatorId = (typeof SAMPLE_OPERATORS)[number]['id'];

export async function seedOperators(prisma: PrismaClient) {
  const marked = new Set((await prisma.seedMarker.findMany({ where: { seed: OPERATOR_SEED }, select: { recordId: true } })).map((row) => row.recordId));
  const pending = SAMPLE_OPERATORS.filter((operator) => !marked.has(operator.id));
  const added: string[] = [],
    adopted: string[] = [],
    skipped: string[] = [];
  for (const operator of pending) {
    const exists = await prisma.telecomOperator.findUnique({ where: { id: operator.id }, select: { id: true } });
    if (exists) adopted.push(operator.code);
    else if (await prisma.telecomOperator.findFirst({ where: { code: { equals: operator.code, mode: 'insensitive' }, deletedAt: null }, select: { id: true } }))
      skipped.push(operator.code);
    else {
      await prisma.telecomOperator.create({ data: { ...operator, createdBy: 'seed', updatedBy: 'seed' } });
      added.push(operator.code);
    }
    await prisma.seedMarker.create({ data: { seed: OPERATOR_SEED, recordId: operator.id } });
  }
  return { added, adopted, skipped, alreadyPresent: SAMPLE_OPERATORS.length - pending.length };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Configure backend/.env first.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const result = await seedOperators(prisma);
    console.log(
      `operators: ${result.added.length} added${result.added.length ? ` (${result.added.join(', ')})` : ''}${result.adopted.length ? `, ${result.adopted.length} already in the table (${result.adopted.join(', ')})` : ''}${result.skipped.length ? `, ${result.skipped.length} skipped, code in use (${result.skipped.join(', ')})` : ''}, ${result.alreadyPresent} already seeded`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
