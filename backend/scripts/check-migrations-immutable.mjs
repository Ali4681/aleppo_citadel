/**
 * Migration immutability check. A migration that reached the base branch may already have run on a real database,
 * so it must never change: Prisma records its checksum and refuses (or silently diverges) when the file differs.
 *
 * Against the base branch (default origin/main; --base <ref> or MIGRATIONS_BASE_REF), it fails when
 *   - a migration folder from the base is missing or renamed,
 *   - a migration.sql from the base has different content (line endings ignored, as git may convert them),
 *   - a new migration sorts before the newest base migration (it would run out of order on existing databases).
 *
 *   npm run check:migrations:immutable
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '..');
const DIR = 'prisma/migrations';
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const ref = arg('--base') ?? process.env.MIGRATIONS_BASE_REF ?? 'origin/main';
const git = (...args) => execFileSync('git', args, { cwd: BACKEND, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const checksum = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

try {
  git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
} catch {
  console.error(`check-migrations-immutable: base "${ref}" is not available (in CI, fetch it: git fetch origin main --depth=1).`);
  process.exit(1);
}

let listing = '';
try {
  listing = git('ls-tree', '-r', '--full-tree', '--name-only', ref, '--', `backend/${DIR}`);
} catch {
  listing = '';
}
const base = new Map();
for (const path of listing.split('\n').filter((line) => line.endsWith('/migration.sql'))) {
  const name = path.split('/').at(-2);
  base.set(name, checksum(git('show', `${ref}:${path}`)));
}
if (base.size === 0) {
  console.log(`check-migrations-immutable: ${ref} has no migrations yet; nothing to compare.`);
  process.exit(0);
}

const local = readdirSync(resolve(BACKEND, DIR), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const problems = [];
for (const [name, sum] of base) {
  const file = resolve(BACKEND, DIR, name, 'migration.sql');
  if (!existsSync(file)) problems.push(`${name}: removed or renamed (it is on ${ref})`);
  else if (checksum(readFileSync(file, 'utf8')) !== sum) problems.push(`${name}: migration.sql changed since ${ref} — add a new migration instead`);
}
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const newestBase = [...base.keys()].sort(byName).at(-1);
for (const name of local.filter((name) => !base.has(name)))
  if (name < newestBase) problems.push(`${name}: new migration sorts before ${newestBase} from ${ref} — give it a later timestamp`);

if (problems.length) {
  console.error(`check-migrations-immutable: ${problems.length} problem(s):\n${problems.map((line) => `  ${line}`).join('\n')}`);
  process.exit(1);
}
console.log(`check-migrations-immutable: OK — ${base.size} migration(s) from ${ref} unchanged, ${local.length - base.size} new.`);
