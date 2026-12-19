/**
 * Every seed the dev setup runs is idempotent on the test database: a second run adds and changes nothing, and a
 * seeded record someone deleted (or a permission an administrator removed) is not put back.
 */
import { spawnSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { BACKEND } from '../support/env.js';
import { seedAccess } from '../../prisma/seed-access.js';
import { seedSettings } from '../../prisma/seed-settings.js';
import { seedOperators } from '../../prisma/seed-operators.js';
import { seedTowers } from '../../prisma/seed-towers.js';
import { seedTestUsers, testEmail } from '../../prisma/seed-test-users.js';

let prisma: PrismaClient;

async function counts() {
  const [users, roles, grants, permissions, settings, operators, towers, networks, nodes, segments, buildings, roads] = await Promise.all([
    prisma.user.count(),
    prisma.role.count(),
    prisma.rolePermission.count(),
    prisma.permission.count(),
    prisma.setting.count(),
    prisma.telecomOperator.count(),
    prisma.telecomTower.count(),
    prisma.utilityNetwork.count(),
    prisma.networkNode.count(),
    prisma.networkSegment.count(),
    prisma.building.count(),
    prisma.road.count(),
  ]);
  return { users, roles, grants, permissions, settings, operators, towers, networks, nodes, segments, buildings, roads };
}

const seedAll = async () => {
  await seedAccess(prisma);
  await seedSettings(prisma);
  await seedOperators(prisma);
  await seedTowers(prisma, { computeCoverage: false });
  await seedTestUsers(prisma, { password: process.env.TEST_USERS_PASSWORD });
};

const script = (command: string) => {
  const result = spawnSync(command, { cwd: BACKEND, shell: true, encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error(`${command}: ${(result.stdout ?? '') + (result.stderr ?? '')}`.slice(-2000));
  return result.stdout;
};

describe('seeds are idempotent', () => {
  beforeAll(() => {
    if (!process.env.DATABASE_URL?.includes('_test')) throw new Error('not on the test database');
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  });
  afterAll(async () => prisma?.$disconnect());

  it('a second run of every seed changes nothing', async () => {
    const before = await counts();
    const access = await seedAccess(prisma);
    expect(access.permissionsAdded + access.rolesAdded.length + access.grantsApplied.length).toBe(0);
    expect((await seedSettings(prisma)).added).toEqual([]);
    expect((await seedOperators(prisma)).added).toEqual([]);
    expect((await seedTowers(prisma, { computeCoverage: false })).added).toBe(0);
    expect((await seedTestUsers(prisma, { password: process.env.TEST_USERS_PASSWORD })).added).toEqual([]);
    expect(await counts()).toEqual(before);
  });

  it('the sample networks seed adds nothing on a second run and its check finds no difference', async () => {
    const before = await counts();
    script('npx tsx prisma/seed-networks.ts');
    expect(await counts()).toEqual(before);
    const report = script('npx tsx prisma/seed-networks.ts --check');
    expect(report).toMatch(/"mode": "check"/);
    expect(report).toMatch(/"matchesGenerator": true/);
  }, 180_000);

  it('does not recreate a deleted seeded tower, test account or setting', async () => {
    const tower = await prisma.telecomTower.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } });
    await prisma.coverageCache.deleteMany({});
    await prisma.telecomTower.delete({ where: { id: tower.id } });
    const official = await prisma.user.findUniqueOrThrow({ where: { email: testEmail('read_only_official') } });
    await prisma.user.delete({ where: { id: official.id } });
    await prisma.setting.delete({ where: { key: 'costEstimate' } });
    await seedAll();
    expect(await prisma.telecomTower.count({ where: { id: tower.id } })).toBe(0);
    expect(await prisma.user.count({ where: { email: official.email } })).toBe(0);
    expect(await prisma.setting.count({ where: { key: 'costEstimate' } })).toBe(0);
  });

  it('does not give back a permission an administrator removed from a role', async () => {
    const reviewer = await prisma.role.findUniqueOrThrow({ where: { key: 'reviewer' } });
    await prisma.rolePermission.delete({ where: { roleId_permissionKey: { roleId: reviewer.id, permissionKey: 'notes.view' } } });
    await seedAccess(prisma);
    expect(await prisma.rolePermission.count({ where: { roleId: reviewer.id, permissionKey: 'notes.view' } })).toBe(0);
    // system_admin always holds every permission: one removed from it comes back.
    const admin = await prisma.role.findUniqueOrThrow({ where: { key: 'system_admin' } });
    await prisma.rolePermission.delete({ where: { roleId_permissionKey: { roleId: admin.id, permissionKey: 'export' } } });
    await seedAccess(prisma);
    expect(await prisma.rolePermission.count({ where: { roleId: admin.id, permissionKey: 'export' } })).toBe(1);
  });
});
