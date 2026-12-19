/**
 * Runs before `npm run dev` (the predev script), once per start (not on watch-mode restarts), and adds only what is
 * missing, in order:
 *
 *   1. migrations     prisma migrate deploy, only when a migration folder is not applied yet
 *   2. access         permissions, the twelve system roles and the one-time grants (prisma/seed-access.ts)
 *   3. settings       default settings: telecom coverage grid, model parameters, thresholds (prisma/seed-settings.ts)
 *   4. map            the buildings and roads of the existing map (scripts/import-existing-map.ts), once
 *   5. networks       the sample utility networks with their sources (prisma/seed-networks.ts), when missing
 *   6. operators      the sample telecom operators, MTN and Syriatel (prisma/seed-operators.ts)
 *   7. towers         the sample towers of those operators, then the coverage cache (prisma/seed-towers.ts)
 *   8. test-users     one test account per role, add-only, when TEST_USERS_PASSWORD is set (prisma/seed-test-users.ts)
 *
 * Each step prints one line and never stops the server: a failing step is logged and the next one runs. The script
 * always exits 0. Every step is also runnable alone (see backend/README.md).
 */
import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const ROOT = resolve(import.meta.dirname, '..');
// A hung step must not keep the server from starting.
setTimeout(() => {
  console.log('[setup] setup: still running after 120 s; starting the server anyway');
  process.exit(0);
}, 120_000).unref();
const started = performance.now();
const log = (step: string, message: string) => console.log(`[setup] ${step}: ${message}`);
const seconds = (from: number) => `${((performance.now() - from) / 1000).toFixed(1)} s`;

/** Runs a command in the backend folder; its output is shown only when it fails. */
function run(command: string) {
  const result = spawnSync(command, { cwd: ROOT, shell: true, encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error(`${command} failed:\n${(result.stdout ?? '') + (result.stderr ?? '')}`.trim());
  return result.stdout ?? '';
}

async function step(name: string, action: () => Promise<string>) {
  const from = performance.now();
  try {
    log(name, `${await action()} (${seconds(from)})`);
  } catch (error) {
    log(name, `FAILED, continuing: ${(error as Error).message.split('\n').slice(0, 6).join(' | ')}`);
  }
}

async function main() {
  if (!process.env.DATABASE_URL) {
    log('setup', 'DATABASE_URL is missing; skipped (configure backend/.env)');
    return;
  }
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await step('migrations', async () => {
      const folders = readdirSync(resolve(ROOT, 'prisma/migrations'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
      let applied = new Set<string>();
      try {
        applied = new Set(
          (
            await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
              `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
            )
          ).map((row) => row.migration_name),
        );
      } catch {
        /* no table yet: a fresh database */
      }
      const missing = folders.filter((name) => !applied.has(name));
      if (!missing.length) return '0 applied, up to date';
      run('npx prisma migrate deploy');
      return `${missing.length} applied (${missing.join(', ')})`;
    });

    await step('access', async () => {
      const { seedAccess } = await import('../prisma/seed-access.js');
      const result = await seedAccess(prisma);
      const added = result.permissionsAdded + result.rolesAdded.length + result.grantsApplied.length;
      return added
        ? `${result.permissionsAdded} permissions, ${result.rolesAdded.length} roles${result.rolesAdded.length ? ` (${result.rolesAdded.join(', ')})` : ''}, ${result.grantsApplied.length} grants added`
        : '0 added, already present';
    });

    await step('settings', async () => {
      const { seedSettings } = await import('../prisma/seed-settings.js');
      const result = await seedSettings(prisma);
      return result.added.length ? `${result.added.length} added (${result.added.join(', ')})` : '0 added, already present';
    });

    await step('map', async () => {
      if (await prisma.auditEvent.findFirst({ where: { entityType: 'initial_map_import' }, select: { id: true } })) return '0 added, already imported';
      run('npx tsx scripts/import-existing-map.ts');
      return `imported (${await prisma.building.count()} buildings, ${await prisma.road.count()} roads)`;
    });

    await step('networks', async () => {
      const { NETWORK_KINDS } = await import('../prisma/network-generator.js');
      const SAMPLE = 'simulated';
      const [networks, sources, ties] = await Promise.all([
        prisma.utilityNetwork.count({ where: { source: SAMPLE } }),
        prisma.networkNode.count({ where: { source: SAMPLE, externalId: { startsWith: 'SIM-SOURCE:' } } }),
        prisma.networkSegment.count({ where: { source: SAMPLE, externalId: { startsWith: 'SIM-TIE:' } } }),
      ]);
      if (networks >= NETWORK_KINDS.length && sources > 0 && ties > 0) return '0 added, already present';
      const before = (await prisma.networkSegment.count({ where: { source: SAMPLE } })) + (await prisma.networkNode.count({ where: { source: SAMPLE } }));
      run('npx tsx prisma/seed-networks.ts');
      const after = (await prisma.networkSegment.count({ where: { source: SAMPLE } })) + (await prisma.networkNode.count({ where: { source: SAMPLE } }));
      return `${after - before} nodes and segments added`;
    });

    await step('operators', async () => {
      const { seedOperators } = await import('../prisma/seed-operators.js');
      const result = await seedOperators(prisma);
      const extra = [
        result.adopted.length ? `${result.adopted.length} adopted (${result.adopted.join(', ')})` : '',
        result.skipped.length ? `${result.skipped.length} skipped, code in use (${result.skipped.join(', ')})` : '',
      ]
        .filter(Boolean)
        .join(', ');
      if (!result.added.length) return `0 added, already present${extra ? ` (${extra})` : ''}`;
      return `${result.added.length} added (${result.added.join(', ')})${extra ? `, ${extra}` : ''}`;
    });

    await step('towers', async () => {
      const { seedTowers } = await import('../prisma/seed-towers.js');
      const result = await seedTowers(prisma);
      if (!result.added) return `0 added, already present${result.adopted ? ` (${result.adopted} adopted)` : ''}`;
      return `${result.added} added${result.coverage ? `, coverage cache computed in ${result.coverage.tookMs} ms` : ''}`;
    });

    await step('test-users', async () => {
      const { seedTestUsers } = await import('../prisma/seed-test-users.js');
      const result = await seedTestUsers(prisma, { password: process.env.TEST_USERS_PASSWORD, neighborhood: process.env.TEST_FIELD_NEIGHBORHOOD });
      if (result.skipped) return `${result.skipped}; ${SYSTEM_ACCOUNTS(result)}`;
      return result.added.length ? `${result.added.length} added (${result.added.join(', ')})` : '0 added, already present';
    });
  } finally {
    await prisma.$disconnect();
    log('setup', `done in ${seconds(started)}`);
  }
}

const SYSTEM_ACCOUNTS = (result: { alreadyPresent: number }) => `${result.alreadyPresent} present, the missing ones were not added`;

try {
  await main();
} catch (error) {
  log('setup', `FAILED, starting anyway: ${(error as Error).message}`);
}
process.exit(0);
