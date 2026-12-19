/**
 * One test account per system role (twelve: the eight staff roles and the four utility companies), for checking
 * access by signing in as each of them. The password comes from TEST_USERS_PASSWORD (it must meet the password
 * policy); nothing is written when it is missing.
 *
 *   TEST_USERS_PASSWORD='…' npm run db:seed-test-users            add the missing accounts only (default)
 *   TEST_USERS_PASSWORD='…' npm run db:seed-test-users -- --reset reset every test account's password, role and areas
 *   npm run db:seed-test-users -- --remove                         remove the accounts
 *
 * Add-only by default: an existing account is never changed (its password, roles and areas stay as they are, and
 * no one is signed out), and a marker in seed_markers keeps an account someone deleted from coming back. The field
 * engineer gets one neighbourhood (TEST_FIELD_NEIGHBORHOOD, default القلعة) and no "all neighbourhoods" flag, so
 * area scoping can be seen; the utility company accounts see every neighbourhood.
 */
import 'dotenv/config';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { SYSTEM_ROLES } from '../src/access/catalog.js';
import { passwordProblem } from '../src/auth/password-policy.js';

const scrypt = promisify(scryptCallback);
export const TEST_DOMAIN = 'test.aleppo.local';
const SEED = 'test-users';
const hash = async (password: string) => {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${((await scrypt(password, salt, 64)) as Buffer).toString('hex')}`;
};
export const testEmail = (roleKey: string) => `${roleKey.replace(/_/g, '.')}@${TEST_DOMAIN}`;

export type TestUsersResult = { added: string[]; reset: string[]; alreadyPresent: number; skipped?: string };

export async function seedTestUsers(
  prisma: PrismaClient,
  options: { password?: string; reset?: boolean; neighborhood?: string } = {},
): Promise<TestUsersResult> {
  const password = options.password ?? '';
  const marked = new Set((await prisma.seedMarker.findMany({ where: { seed: SEED }, select: { recordId: true } })).map((row) => row.recordId));
  const wanted = SYSTEM_ROLES.filter((definition) => options.reset || !marked.has(testEmail(definition.key)));
  if (!wanted.length) return { added: [], reset: [], alreadyPresent: SYSTEM_ROLES.length };
  // Accounts that exist already only need their marker (an add-only run never changes them).
  const existing = new Set(
    (await prisma.user.findMany({ where: { email: { in: wanted.map((definition) => testEmail(definition.key)) } }, select: { email: true } })).map(
      (row) => row.email,
    ),
  );
  const toCreate = options.reset ? wanted : wanted.filter((definition) => !existing.has(testEmail(definition.key)));
  if (toCreate.length) {
    const problem = passwordProblem(password);
    if (problem) {
      for (const definition of wanted)
        if (existing.has(testEmail(definition.key)) && !marked.has(testEmail(definition.key)))
          await prisma.seedMarker.create({ data: { seed: SEED, recordId: testEmail(definition.key) } });
      return {
        added: [],
        reset: [],
        alreadyPresent: SYSTEM_ROLES.length - toCreate.length,
        skipped: password ? `TEST_USERS_PASSWORD: ${problem}` : 'TEST_USERS_PASSWORD is not set',
      };
    }
  }
  const neighborhoodName = options.neighborhood ?? 'القلعة';
  const passwordHash = toCreate.length ? await hash(password) : '';
  const added: string[] = [],
    reset: string[] = [];
  for (const definition of wanted) {
    const email = testEmail(definition.key);
    const field = definition.key === 'field_engineer';
    if (toCreate.includes(definition)) {
      const role = await prisma.role.findUniqueOrThrow({ where: { key: definition.key } });
      const neighborhood = field
        ? await prisma.neighborhood.upsert({ where: { name: neighborhoodName }, create: { name: neighborhoodName }, update: {} })
        : null;
      const user = await prisma.user.upsert({
        where: { email },
        create: { email, name: `${definition.nameAr} (تجريبي)`, passwordHash, allAreas: !field },
        update: {
          passwordHash,
          isActive: true,
          mustChangePassword: false,
          failedLoginCount: 0,
          lockedUntil: null,
          allAreas: !field,
          tokenVersion: { increment: 1 },
        },
      });
      await prisma.userRoleAssignment.deleteMany({ where: { userId: user.id } });
      await prisma.userRoleAssignment.create({ data: { userId: user.id, roleId: role.id } });
      await prisma.userArea.deleteMany({ where: { userId: user.id } });
      if (neighborhood) await prisma.userArea.create({ data: { userId: user.id, neighborhoodId: neighborhood.id } });
      (existing.has(email) ? reset : added).push(email);
    }
    if (!marked.has(email)) await prisma.seedMarker.create({ data: { seed: SEED, recordId: email } });
  }
  return { added, reset, alreadyPresent: SYSTEM_ROLES.length - added.length - reset.length };
}

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  try {
    if (process.argv.includes('--remove')) {
      const { count } = await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` }, assessments: { none: {} } } });
      await prisma.seedMarker.deleteMany({ where: { seed: SEED } });
      console.log(`Removed ${count} test accounts (accounts that authored assessments are kept; suspend them instead).`);
      return;
    }
    const result = await seedTestUsers(prisma, {
      password: process.env.TEST_USERS_PASSWORD,
      reset: process.argv.includes('--reset'),
      neighborhood: process.env.TEST_FIELD_NEIGHBORHOOD,
    });
    if (result.skipped) throw new Error(result.skipped);
    for (const email of result.added) console.log(`added  ${email}`);
    for (const email of result.reset) console.log(`reset  ${email}`);
    console.log(`test-users: ${result.added.length} added, ${result.reset.length} reset, ${result.alreadyPresent} already present`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
