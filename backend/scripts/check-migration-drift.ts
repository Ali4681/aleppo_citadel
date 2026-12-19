/**
 * Migration drift check: do the committed migrations produce exactly the database that prisma/schema.prisma describes?
 *
 * It creates a throwaway database next to the test database ("<name>_drift_test"), applies every migration with
 * `prisma migrate deploy`, then asks `prisma migrate diff` for the difference between that database and the schema.
 * Any difference means someone changed schema.prisma without a migration (or edited SQL by hand): it prints the
 * SQL a new migration would need and exits 1. The throwaway database is dropped afterwards.
 *
 * Never touches the development database: the URL comes from the test settings (TEST_DATABASE_URL or "<dev>_test").
 *
 *   npm run check:migrations:drift
 */
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { BACKEND, resolveTestDatabaseUrl } from '../test/support/env.js';

const { testUrl, devUrl } = resolveTestDatabaseUrl();
const base = new URL(testUrl);
const driftName = `${decodeURIComponent(base.pathname.slice(1)).replace(/_test$/, '')}_drift_test`;
const driftUrl = new URL(testUrl);
driftUrl.pathname = `/${driftName}`;
if (devUrl && new URL(devUrl).pathname === driftUrl.pathname && new URL(devUrl).host === driftUrl.host)
  throw new Error('Refusing: drift database is the development database.');

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
async function admin(sql: string) {
  const url = new URL(testUrl);
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

function prisma(args: string) {
  return spawnSync(`npx prisma ${args}`, {
    cwd: BACKEND,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: driftUrl.toString() },
  });
}

await admin(`DROP DATABASE IF EXISTS ${ident(driftName)} WITH (FORCE)`);
await admin(`CREATE DATABASE ${ident(driftName)}`);
let status = 0;
try {
  const deploy = prisma('migrate deploy');
  if (deploy.status !== 0) {
    console.error(`check-migration-drift: the migrations do not apply to an empty database:\n${deploy.stdout}${deploy.stderr}`);
    status = 1;
  } else {
    const diff = prisma(`migrate diff --from-config-datasource --to-schema "${process.env.DRIFT_SCHEMA ?? 'prisma/schema.prisma'}" --script --exit-code`);
    if (diff.status === 0) console.log('check-migration-drift: OK — the migrations match prisma/schema.prisma.');
    else if (diff.status === 2) {
      console.error('check-migration-drift: schema.prisma and the migrations differ. A new migration would need:\n');
      console.error(diff.stdout.trim());
      console.error('\nFix: npx prisma migrate dev --name <change> (against your development database), then commit the new migration.');
      status = 1;
    } else {
      console.error(`check-migration-drift: prisma migrate diff failed:\n${diff.stdout}${diff.stderr}`);
      status = 1;
    }
  }
} finally {
  // An autovacuum worker may hold the new database for a moment, and FORCE cannot end a process this role does not own.
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await admin(`DROP DATABASE IF EXISTS ${ident(driftName)}`);
      break;
    } catch (error) {
      if (attempt === 10) console.warn(`check-migration-drift: could not drop ${driftName}; drop it by hand. ${String(error)}`);
      else await new Promise((done) => setTimeout(done, 1000));
    }
  }
}
process.exit(status);
