/**
 * Permissions and system roles from src/access/catalog.ts: the twelve system roles (eight staff roles and the four
 * utility companies with fixed ids) and their permissions, plus the one-time grants (each applied once, recorded in
 * seed_markers). The API runs the same sync when it starts; this script makes a fresh database complete before.
 *
 *   npm run db:seed-access
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { syncAccessCatalog } from '../src/access/sync.js';

export async function seedAccess(prisma: PrismaClient) {
  return syncAccessCatalog(prisma);
}

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  try {
    const result = await seedAccess(prisma);
    console.log(
      `access: ${result.permissionsAdded} permissions added, ${result.rolesAdded.length} roles added${result.rolesAdded.length ? ` (${result.rolesAdded.join(', ')})` : ''}, ${result.grantsApplied.length} grants applied${result.grantsApplied.length ? ` (${result.grantsApplied.join('; ')})` : ''}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
