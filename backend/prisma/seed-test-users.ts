/**
 * One test account per system role, for checking access by signing in as each of them. Idempotent: rerunning
 * resets each test account's password, roles and neighbourhoods. The password comes from TEST_USERS_PASSWORD
 * (it must meet the password policy); nothing is written when it is missing.
 *
 *   TEST_USERS_PASSWORD='…' npm run db:seed-test-users
 *
 * The field engineer gets one neighbourhood (TEST_FIELD_NEIGHBORHOOD, default القلعة) and no "all neighbourhoods"
 * flag, so area scoping can be seen. Remove the accounts with --remove.
 */
import 'dotenv/config';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { SYSTEM_ROLES } from '../src/access/catalog.js';
import { passwordProblem } from '../src/auth/password-policy.js';

const scrypt = promisify(scryptCallback);
const DOMAIN = 'test.aleppo.local';
const hash = async (password: string) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${((await scrypt(password, salt, 64)) as Buffer).toString('hex')}`; };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
try {
  if (process.argv.includes('--remove')) {
    const { count } = await prisma.user.deleteMany({ where: { email: { endsWith: `@${DOMAIN}` }, assessments: { none: {} } } });
    console.log(`Removed ${count} test accounts (accounts that authored assessments are kept; suspend them instead).`);
  } else {
    const password = process.env.TEST_USERS_PASSWORD ?? '';
    const problem = passwordProblem(password);
    if (problem) throw new Error(`TEST_USERS_PASSWORD: ${problem}`);
    const neighborhoodName = process.env.TEST_FIELD_NEIGHBORHOOD ?? 'القلعة';
    const neighborhood = await prisma.neighborhood.upsert({ where: { name: neighborhoodName }, create: { name: neighborhoodName }, update: {} });
    const passwordHash = await hash(password);
    for (const definition of SYSTEM_ROLES) {
      const role = await prisma.role.findUniqueOrThrow({ where: { key: definition.key } });
      const email = `${definition.key.replace(/_/g, '.')}@${DOMAIN}`;
      const field = definition.key === 'field_engineer';
      const user = await prisma.user.upsert({
        where: { email },
        create: { email, name: `${definition.nameAr} (تجريبي)`, passwordHash, allAreas: false },
        update: { passwordHash, isActive: true, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, allAreas: false, tokenVersion: { increment: 1 } },
      });
      await prisma.userRoleAssignment.deleteMany({ where: { userId: user.id } });
      await prisma.userRoleAssignment.create({ data: { userId: user.id, roleId: role.id } });
      await prisma.userArea.deleteMany({ where: { userId: user.id } });
      if (field) await prisma.userArea.create({ data: { userId: user.id, neighborhoodId: neighborhood.id } });
      console.log(`${definition.key.padEnd(20)} ${email}${field ? `  (neighbourhood: ${neighborhoodName})` : ''}`);
    }
  }
} finally {
  await prisma.$disconnect();
}
