/**
 * Generator check: the committed generated files must match what their generators produce from the current source.
 *
 *   src/metadata.ts       Swagger plugin metadata  (npm run openapi:metadata)
 *   openapi/openapi.json  the exported API spec    (npm run openapi:export; boots the app on the test database)
 *   src/generated/prisma  the Prisma client        (npx prisma generate; gitignored, so only "it generates" is checked)
 *
 * It runs every generator, then compares each committed file with the fresh output. A difference fails the check and
 * leaves the regenerated file in place, ready to commit.
 *
 *   npm run check:generated            all three
 *   npm run check:generated -- --fast  skip the OpenAPI export (no database needed)
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '..');
const fast = process.argv.includes('--fast');
const hash = (path) => {
  const file = resolve(BACKEND, path);
  return existsSync(file) ? createHash('sha256').update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex') : 'missing';
};

const steps = [
  { name: 'Prisma client', command: 'npx prisma generate', files: [] },
  { name: 'Swagger metadata', command: 'npm run openapi:metadata', files: ['src/metadata.ts'] },
  ...(fast ? [] : [{ name: 'OpenAPI spec', command: 'npm run openapi:export', files: ['openapi/openapi.json'] }]),
];

const problems = [];
for (const step of steps) {
  const before = Object.fromEntries(step.files.map((file) => [file, hash(file)]));
  const result = spawnSync(step.command, { cwd: BACKEND, shell: true, encoding: 'utf8' });
  if (result.status !== 0) {
    problems.push(`${step.name}: "${step.command}" failed\n${(result.stdout + result.stderr).slice(-2000)}`);
    continue;
  }
  for (const file of step.files) {
    if (before[file] === 'missing') problems.push(`${file}: was missing; now generated — commit it`);
    else if (before[file] !== hash(file)) problems.push(`${file}: out of date; regenerated — review and commit it`);
  }
  console.log(`check-generated: ${step.name} ✓`);
}
if (problems.length) {
  console.error(`check-generated: ${problems.length} problem(s):\n${problems.map((line) => `  ${line}`).join('\n')}`);
  process.exit(1);
}
console.log(`check-generated: OK — generated files are current${fast ? ' (OpenAPI export skipped)' : ''}.`);
