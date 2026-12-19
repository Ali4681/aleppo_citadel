/**
 * Creates the test database. A seeded template (<test name>_template) is built once: migrations, then the same seed
 * steps as `npm run dev` (access catalog, settings, the existing map, sample networks, operators, towers, one test
 * account per role). Each test run then gets a fresh copy (CREATE DATABASE … TEMPLATE …, about a second), so tests
 * start from identical data and never see a previous run's records. The template is rebuilt whenever a migration, a
 * seed, the access catalog or the map data changes (a fingerprint is stored in the template).
 *
 *   npx tsx test/support/test-db.ts             fresh test database (builds the template when needed)
 *   npx tsx test/support/test-db.ts --rebuild   rebuild the template first
 *   npx tsx test/support/test-db.ts --drop      drop the test database and its template
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { BACKEND, applyTestEnv } from './env.js';

const FRONTEND_MAP = resolve(BACKEND, '..', 'frontend', 'public', 'old');
const FINGERPRINT_INPUTS = [
  'prisma/migrations',
  'prisma',
  'scripts/import-existing-map.ts',
  'src/access/catalog.ts',
  'test/support/test-db.ts',
  'test/fixtures/neighbourhoods.geojson',
];

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const withDatabase = (url: string, name: string) => {
  const next = new URL(url);
  next.pathname = `/${name}`;
  return next.toString();
};
const nameOf = (url: string) => decodeURIComponent(new URL(url).pathname.slice(1));

function files(path: string): string[] {
  const full = resolve(BACKEND, path);
  if (statSync(full).isFile()) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? (path === 'prisma' ? [] : files(`${path}/${entry.name}`)) : [resolve(full, entry.name)],
  );
}

function fingerprint() {
  const hash = createHash('sha256');
  const list = [...new Set(FINGERPRINT_INPUTS.flatMap(files))].sort();
  for (const file of list) hash.update(relative(BACKEND, file)).update(readFileSync(file));
  for (const name of readdirSync(FRONTEND_MAP).sort()) hash.update(name).update(String(statSync(resolve(FRONTEND_MAP, name)).size));
  hash.update(process.env.TEST_USERS_PASSWORD ?? '');
  return hash.digest('hex').slice(0, 16);
}

async function admin<T>(url: string, action: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: withDatabase(url, 'postgres') });
  await client.connect();
  try {
    return await action(client);
  } finally {
    await client.end();
  }
}

const exists = (client: pg.Client, name: string) => client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]).then((r) => r.rowCount === 1);

function run(command: string, databaseUrl: string) {
  const result = spawnSync(command, {
    cwd: BACKEND,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl },
  });
  if (result.status !== 0) throw new Error(`${command} failed:\n${(result.stdout ?? '') + (result.stderr ?? '')}`.slice(-4000));
}

async function storedFingerprint(url: string): Promise<string | null> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const rows = await client.query('SELECT value FROM "_test_template" LIMIT 1');
    return (rows.rows[0]?.value as string) ?? null;
  } catch {
    return null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function buildTemplate(templateUrl: string, print: (line: string) => void) {
  const name = nameOf(templateUrl);
  await admin(templateUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${ident(name)}`);
  });
  const started = Date.now();
  run('npx prisma migrate deploy', templateUrl);
  print(`migrations applied (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  // The seed functions import the Prisma client, which reads DATABASE_URL: point it at the template for this step.
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = templateUrl;
  try {
    const { PrismaPg } = await import('@prisma/adapter-pg');
    const { PrismaClient } = await import('../../src/generated/prisma/client.js');
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: templateUrl }) });
    try {
      const { seedAccess } = await import('../../prisma/seed-access.js');
      await seedAccess(prisma);
      const { seedSettings } = await import('../../prisma/seed-settings.js');
      await seedSettings(prisma);
      run('npx tsx scripts/import-existing-map.ts', templateUrl);
      run('npx tsx prisma/seed-networks.ts', templateUrl);
      const { seedOperators } = await import('../../prisma/seed-operators.js');
      await seedOperators(prisma);
      const { seedTowers } = await import('../../prisma/seed-towers.js');
      await seedTowers(prisma);
      const { seedTestUsers } = await import('../../prisma/seed-test-users.js');
      const users = await seedTestUsers(prisma, { password: process.env.TEST_USERS_PASSWORD, neighborhood: process.env.TEST_FIELD_NEIGHBORHOOD });
      if (users.skipped) throw new Error(`test users not created: ${users.skipped}`);
      // Fixture neighbourhood boundaries (test/fixtures/neighbourhoods.geojson, PLACEHOLDER shapes): networks get their
      // district from the real script, buildings from the same locator, so area scoping has data on both sides.
      run('npx tsx prisma/import-neighbourhoods.ts --file test/fixtures/neighbourhoods.geojson', templateUrl);
      run('npx tsx prisma/assign-districts.ts', templateUrl);
      // Which node serves each building (the outage analysis needs it; npm run dev does not run this step).
      run('npx tsx prisma/link-networks.ts', templateUrl);
      const { anchorOf, districtLocator } = await import('../../src/networks/districts.js');
      const areas = (await prisma.neighborhood.findMany({ select: { name: true, boundary: true } })).filter((area) => area.boundary);
      const locate = districtLocator(areas.map((area) => ({ name: area.name, geometry: area.boundary as never })));
      const byDistrict = new Map<string, string[]>();
      for (const building of await prisma.building.findMany({ select: { id: true, geometry: true } })) {
        const ring = (building.geometry as { coordinates: number[][][][] }).coordinates[0][0];
        const district = locate(anchorOf({ type: 'Point', coordinates: ring[0] } as never));
        if (district) byDistrict.set(district, [...(byDistrict.get(district) ?? []), building.id]);
      }
      for (const [district, ids] of byDistrict) await prisma.building.updateMany({ where: { id: { in: ids } }, data: { district } });
      for (const road of await prisma.road.findMany({ select: { id: true, geometry: true } })) {
        const district = locate(anchorOf(road.geometry as never));
        if (district) await prisma.road.update({ where: { id: road.id }, data: { district } });
      }
      await prisma.$executeRawUnsafe('CREATE TABLE "_test_template" (value text NOT NULL)');
      await prisma.$executeRawUnsafe('INSERT INTO "_test_template" (value) VALUES ($1)', fingerprint());
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    process.env.DATABASE_URL = previous;
  }
  print(`template ${name} seeded (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}

export async function prepareTestDatabase(options: { rebuild?: boolean; quiet?: boolean } = {}) {
  const testUrl = applyTestEnv();
  const print = (line: string) => options.quiet || console.log(`[test-db] ${line}`);
  const testName = nameOf(testUrl),
    templateName = `${testName}_template`,
    templateUrl = withDatabase(testUrl, templateName);
  const haveTemplate = await admin(testUrl, (client) => exists(client, templateName));
  if (options.rebuild || !haveTemplate || (await storedFingerprint(templateUrl)) !== fingerprint()) {
    print(`building template ${templateName} (migrations + seeds; about a minute)`);
    await buildTemplate(templateUrl, print);
  }
  await admin(testUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${ident(testName)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${ident(testName)} TEMPLATE ${ident(templateName)}`);
  });
  print(`fresh ${testName} ready`);
  return testUrl;
}

export async function dropTestDatabases() {
  const testUrl = applyTestEnv();
  await admin(testUrl, async (client) => {
    for (const name of [nameOf(testUrl), `${nameOf(testUrl)}_template`]) await client.query(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv.includes('--drop')) await dropTestDatabases();
  else await prepareTestDatabase({ rebuild: process.argv.includes('--rebuild') });
}
