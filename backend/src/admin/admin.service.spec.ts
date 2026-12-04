import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthService } from '../auth/auth.service.js';
import type { SecurityLogService } from '../security/security-log.service.js';
import type { Actor } from '../access/access.js';
import { PERMISSION_KEYS } from '../access/catalog.js';
import { AdminService } from './admin.service.js';
import type { PriorityService } from '../priority/priority.service.js';

const ADMIN_ROLE = 'role-admin', DIRECTOR_ROLE = 'role-director';
type U = { id: string; email: string; name: string; isActive: boolean; roles: string[] };

/** The lock-out rules: one active system_admin always remains and nobody demotes or suspends themselves. */
function setup(users: U[]) {
  const role = (id: string) => ({ id, key: id === ADMIN_ROLE ? 'system_admin' : 'director', nameAr: '', nameEn: '' });
  const present = (user: U) => ({ ...user, allAreas: false, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, lastLoginAt: null, passwordChangedAt: null, createdAt: new Date(), updatedAt: new Date(), roles: user.roles.map((id) => ({ role: role(id) })), areas: [] });
  const tx = {
    role: {
      findUniqueOrThrow: async () => ({ id: ADMIN_ROLE }),
      count: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.length,
      findUnique: async ({ where }: { where: { id?: string } }) => (where.id ? { ...role(where.id), isSystem: true, permissions: PERMISSION_KEYS.map((permissionKey) => ({ permissionKey })), _count: { users: 1 } } : null),
      update: async () => ({}),
    },
    rolePermission: { deleteMany: async () => ({}), createMany: async () => ({}) },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => { const user = users.find((u) => u.id === where.id); return user ? present(user) : null; },
      count: async ({ where }: { where: { id: { not: string }; isActive: boolean } }) => users.filter((u) => u.id !== where.id.not && u.isActive && u.roles.includes(ADMIN_ROLE)).length,
      update: async ({ where, data }: { where: { id: string }; data: Partial<U> }) => { const user = users.find((u) => u.id === where.id)!; if (data.isActive !== undefined) user.isActive = data.isActive; return present(user); },
    },
    userRoleAssignment: { deleteMany: async () => ({}), createMany: async ({ data }: { data: { userId: string; roleId: string }[] }) => { const user = users.find((u) => u.id === data[0]?.userId); if (user) user.roles = data.map((d) => d.roleId); } },
    userArea: { deleteMany: async () => ({}), createMany: async () => ({}) },
    neighborhood: { count: async () => 0 },
    auditEvent: { create: async () => ({}) },
    setting: { findUnique: async () => ({ value: { defaultCurrency: 'USD' } }), upsert: async () => ({}) },
  };
  const prisma = { ...tx, $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) };
  const security = { record: vi.fn(async () => undefined) };
  const priority = { schedule: vi.fn(async () => undefined) };
  return { admin: new AdminService(prisma as unknown as PrismaService, {} as AuthService, security as unknown as SecurityLogService, priority as unknown as PriorityService), users, security, priority };
}
const me = (id: string): Actor => ({ id, email: `${id}@aleppo.local`, name: id, roles: [], permissions: PERMISSION_KEYS, allAreas: true, districts: [], mustChangePassword: false, landing: 'dashboard' });

describe('AdminService lock-out rules', () => {
  it('refuses to remove your own system administrator role', async () => {
    const { admin } = setup([{ id: 'a1', email: 'a1@x', name: 'A1', isActive: true, roles: [ADMIN_ROLE] }, { id: 'a2', email: 'a2@x', name: 'A2', isActive: true, roles: [ADMIN_ROLE] }]);
    await expect(admin.updateUser('a1', { roleIds: [DIRECTOR_ROLE] }, me('a1'), {})).rejects.toThrow('You cannot remove your own system administrator role.');
  });

  it('refuses to demote or suspend the last active system administrator', async () => {
    const { admin } = setup([{ id: 'a1', email: 'a1@x', name: 'A1', isActive: true, roles: [ADMIN_ROLE] }, { id: 'a2', email: 'a2@x', name: 'A2', isActive: false, roles: [ADMIN_ROLE] }, { id: 'boss', email: 'b@x', name: 'B', isActive: true, roles: [DIRECTOR_ROLE] }]);
    await expect(admin.updateUser('a1', { roleIds: [DIRECTOR_ROLE] }, me('boss'), {})).rejects.toThrow('Keep at least one active system administrator.');
    await expect(admin.setActive('a1', false, me('boss'), {})).rejects.toThrow('Keep at least one active system administrator.');
  });

  it('allows it while another active administrator remains, and logs it', async () => {
    const { admin, users, security } = setup([{ id: 'a1', email: 'a1@x', name: 'A1', isActive: true, roles: [ADMIN_ROLE] }, { id: 'a2', email: 'a2@x', name: 'A2', isActive: true, roles: [ADMIN_ROLE] }]);
    await admin.setActive('a2', false, me('a1'), {});
    expect(users[1].isActive).toBe(false);
    expect(security.record).toHaveBeenCalledWith('USER_SUSPENDED', expect.objectContaining({ email: 'a2@x' }), expect.anything());
  });

  it('refuses to suspend yourself, and to reduce the system administrator role\'s permissions', async () => {
    const { admin } = setup([{ id: 'a1', email: 'a1@x', name: 'A1', isActive: true, roles: [ADMIN_ROLE] }]);
    await expect(admin.setActive('a1', false, me('a1'), {})).rejects.toBeInstanceOf(ConflictException);
    await expect(admin.updateRole(ADMIN_ROLE, { permissions: ['dashboard.view'] }, me('a1'), {})).rejects.toThrow('always holds every permission');
  });
});

describe('AdminService settings', () => {
  it('recomputes every priority score when the default currency changes, and not otherwise', async () => {
    const { admin, priority } = setup([]);
    await admin.updateSettings({ reviewOverdueDays: 9 }, me('a1'), {});
    expect(priority.schedule).not.toHaveBeenCalled();
    await admin.updateSettings({ defaultCurrency: 'SYP' }, me('a1'), {});
    expect(priority.schedule).toHaveBeenCalledWith('currency');
  });
});
