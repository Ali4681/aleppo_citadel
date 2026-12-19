/**
 * The environment every database-backed test runs in (e2e, db, flows, the Playwright backend). It never points at the
 * development database:
 *
 *   1. backend/.env.test is read first (gitignored; copy backend/.env.test.example), then the real environment wins.
 *   2. TEST_DATABASE_URL names the test database. When it is missing, the name is derived from DATABASE_URL in
 *      backend/.env by adding "_test" (aleppo_map -> aleppo_map_test), on the same server with the same account.
 *   3. The database name must end in "_test" and differ from DATABASE_URL's, or everything stops with an error.
 *
 * applyTestEnv() then copies the test URL into DATABASE_URL, so every `import 'dotenv/config'` that runs later keeps
 * it (dotenv never overrides a variable that is already set).
 */
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'dotenv';

export const BACKEND = resolve(import.meta.dirname, '..', '..');

/** Test-only fallback for the seeded role accounts when TEST_USERS_PASSWORD is not set. Used on the throwaway test database only. */
export const FALLBACK_TEST_USERS_PASSWORD = 'test-only-Citadel-2026-pw';

const readEnvFile = (name: string): Record<string, string> => {
  const file = resolve(BACKEND, name);
  return existsSync(file) ? parse(readFileSync(file)) : {};
};

const databaseName = (url: string) => decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));

export function resolveTestDatabaseUrl(): { testUrl: string; devUrl: string | undefined; derived: boolean } {
  const dotenv = readEnvFile('.env'),
    dotenvTest = readEnvFile('.env.test');
  // The development database: backend/.env, else a DATABASE_URL that is not already the test URL (a child process of a test run).
  const devUrl =
    process.env.DEV_DATABASE_URL ?? dotenv.DATABASE_URL ?? (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ? process.env.DATABASE_URL : undefined);
  let testUrl = process.env.TEST_DATABASE_URL ?? dotenvTest.TEST_DATABASE_URL;
  let derived = false;
  if (!testUrl) {
    const base = devUrl ?? process.env.DATABASE_URL;
    if (!base)
      throw new Error('No test database: set TEST_DATABASE_URL (backend/.env.test) or DATABASE_URL (backend/.env), from which "<name>_test" is derived.');
    const url = new URL(base);
    url.pathname = `/${databaseName(base)}_test`;
    testUrl = url.toString();
    derived = true;
  }
  const name = databaseName(testUrl);
  if (!name.endsWith('_test')) throw new Error(`Refusing to run tests: the test database "${name}" does not end in "_test".`);
  if (devUrl && databaseName(devUrl) === name && new URL(devUrl).host === new URL(testUrl).host)
    throw new Error(`Refusing to run tests: the test database "${name}" is the development database.`);
  return { testUrl, devUrl, derived };
}

let applied = false;
/** Points this process (and the children it starts) at the test database and test-only settings. Safe to call twice. */
export function applyTestEnv() {
  if (applied) return process.env.DATABASE_URL!;
  const dotenvTest = readEnvFile('.env.test');
  for (const [key, value] of Object.entries(dotenvTest)) if (process.env[key] === undefined) process.env[key] = value;
  const { testUrl } = resolveTestDatabaseUrl();
  process.env.TEST_DATABASE_URL = testUrl;
  process.env.DATABASE_URL = testUrl;
  // A secret for this test run only (signs tokens and photo links on the test server).
  if (!process.env.TEST_JWT_SECRET) process.env.TEST_JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = process.env.TEST_JWT_SECRET;
  process.env.TEST_USERS_PASSWORD ||= FALLBACK_TEST_USERS_PASSWORD;
  // No bootstrap admin from backend/.env: the seeded role accounts are the test users.
  process.env.ADMIN_EMAIL = '';
  process.env.ADMIN_PASSWORD = '';
  process.env.SKIP_COVERAGE_WARMUP = '1';
  // Photos and heatmaps go to a temporary folder, never backend/uploads.
  if (!process.env.TEST_UPLOAD_DIR) {
    process.env.TEST_UPLOAD_DIR = resolve(tmpdir(), `aleppo-test-uploads-${process.pid}`);
    mkdirSync(process.env.TEST_UPLOAD_DIR, { recursive: true });
  }
  process.env.UPLOAD_DIR = process.env.TEST_UPLOAD_DIR;
  applied = true;
  return testUrl;
}
