import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { canAny, roleKeys, type Actor } from '../access/access.js';
import { PERMISSION_KEYS, SYSTEM_ADMIN } from '../access/catalog.js';
import { AuthService, LOCKOUT_MINUTES, MAX_FAILED_LOGINS, SESSION_SECONDS } from '../auth/auth.service.js';
import { PASSWORD_MIN_LENGTH, passwordProblem } from '../auth/password-policy.js';
import { SecurityLogService, type SecurityContext, type SecurityEventType } from '../security/security-log.service.js';
import { accessChange, permissionItems, pick, roleTarget, userTarget, type AccessChange, type ChangeItem } from '../security/access-changes.js';
import { CreateUserDto, NeighborhoodDto, ResetPasswordDto, RoleDto, SettingsDto, UpdateNeighborhoodDto, UpdateRoleDto, UpdateUserDto } from './admin.dto.js';

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  allAreas: true,
  mustChangePassword: true,
  failedLoginCount: true,
  lockedUntil: true,
  lastLoginAt: true,
  passwordChangedAt: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { role: { select: { id: true, key: true, nameAr: true, nameEn: true } } } },
  areas: { select: { neighborhood: { select: { id: true, name: true, nameEn: true } } } },
} satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;
/** A user's roles and neighbourhoods as access-change items (src/security/access-changes.ts). */
const roleItems = (user: UserRow): ChangeItem[] => user.roles.map(({ role }) => ({ id: role.id, key: role.key, nameAr: role.nameAr, nameEn: role.nameEn }));
const areaItems = (user: UserRow): ChangeItem[] =>
  user.areas.map(({ neighborhood }) => ({ id: neighborhood.id, name: neighborhood.name, nameEn: neighborhood.nameEn }));
const presentUser = ({ roles, areas, ...user }: UserRow) => ({
  ...user,
  locked: Boolean(user.lockedUntil && user.lockedUntil > new Date()),
  roles: roles.map(({ role }) => role),
  neighborhoods: areas.map(({ neighborhood }) => neighborhood),
});

/** A role's own fields, apart from its permissions. */
const ROLE_FIELDS = ['nameAr', 'nameEn', 'descriptionAr', 'descriptionEn', 'landing'] as const;

export const DEFAULT_SETTINGS = { defaultCurrency: 'USD', showSampleDataBadge: true, reviewOverdueDays: 7 };
const RECORD_TABLES = ['Building', 'Road', 'UtilityNetwork', 'NetworkNode', 'NetworkSegment', 'assessments'] as const;

/** A random temporary password that meets the policy: 16 characters from an alphabet without look-alikes. */
function temporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  for (;;) {
    const value = Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join('');
    if (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && !passwordProblem(value)) return value;
  }
}

/**
 * Users, roles, neighbourhoods and settings. Two rules protect against a lock-out: there is always at least one
 * active account holding system_admin (whose permissions cannot be reduced), and nobody can remove their own
 * administrator role or suspend themselves. Every change is written to the security log and the change log.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly security: SecurityLogService,
  ) {}

  private async log(
    type: SecurityEventType,
    actor: Actor,
    context: SecurityContext,
    entityType: string,
    entityId: string | null,
    before: unknown,
    after: unknown,
    tx: Prisma.TransactionClient,
    email?: string,
    change?: AccessChange | null,
  ) {
    await this.security.record(
      type,
      { ...context, actor, targetId: entityId, email, details: { before, after, ...(change ? { change } : {}) } as Record<string, unknown> },
      tx,
    );
    await this.audit(type, actor, context, entityType, entityId, before, after, tx);
  }

  /** The change-log half of log(), for a change whose security-log entry is written separately. */
  private async audit(
    type: SecurityEventType,
    actor: Actor,
    context: SecurityContext,
    entityType: string,
    entityId: string | null,
    before: unknown,
    after: unknown,
    tx: Prisma.TransactionClient,
  ) {
    const action = type.endsWith('CREATED') ? 'CREATE' : type.endsWith('DELETED') ? 'DELETE' : 'UPDATE';
    await tx.auditEvent.create({
      data: {
        action,
        entityType,
        entityId,
        actor: actor.email,
        actorId: actor.id,
        actorRole: roleKeys(actor),
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        before: (before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (after ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  /**
   * Writes who gained or lost which role or neighbourhood, or which permissions a role gained or lost, to the security
   * log, by whoever made the change (whatever role gave them users.manage or roles.manage). Nothing when unchanged.
   */
  private async logAccess(
    type: 'USER_ROLES_CHANGED' | 'USER_AREAS_CHANGED' | 'ROLE_PERMISSIONS_CHANGED',
    change: AccessChange | null,
    actor: Actor,
    context: SecurityContext,
    tx: Prisma.TransactionClient,
  ) {
    if (!change) return;
    const email = change.target.kind === 'user' ? change.target.email : undefined;
    await this.security.record(type, { ...context, actor, targetId: change.target.id, email, details: { change } as unknown as Record<string, unknown> }, tx);
  }

  /** The role-and-area changes between two states of a user. */
  private async logUserAccess(before: UserRow | null, after: UserRow, actor: Actor, context: SecurityContext, tx: Prisma.TransactionClient) {
    const target = userTarget(after);
    const cause = before ? undefined : ('USER_CREATED' as const);
    await this.logAccess('USER_ROLES_CHANGED', accessChange('roles', target, before ? roleItems(before) : [], roleItems(after), { cause }), actor, context, tx);
    await this.logAccess(
      'USER_AREAS_CHANGED',
      accessChange('areas', target, before ? areaItems(before) : [], areaItems(after), {
        allAreas: { before: before?.allAreas ?? false, after: after.allAreas },
        cause,
      }),
      actor,
      context,
      tx,
    );
  }

  /** A role's permissions as access-change items, before and after. */
  private async permissionChange(
    tx: Prisma.TransactionClient,
    role: { id: string; key: string; nameAr: string; nameEn: string },
    before: string[],
    after: string[],
    cause?: 'ROLE_CREATED' | 'ROLE_DELETED',
  ) {
    const items = await permissionItems(tx, [...before, ...after]);
    return accessChange('permissions', roleTarget(role), pick(items, before), pick(items, after), { cause });
  }

  private adminRoleId(tx: Prisma.TransactionClient = this.prisma) {
    return tx.role.findUniqueOrThrow({ where: { key: SYSTEM_ADMIN }, select: { id: true } }).then((role) => role.id);
  }

  /** Throws unless an active system administrator other than `userId` remains. */
  private async keepAnAdmin(tx: Prisma.TransactionClient, userId: string) {
    const roleId = await this.adminRoleId(tx);
    const others = await tx.user.count({ where: { id: { not: userId }, isActive: true, roles: { some: { roleId } } } });
    if (!others) throw new ConflictException({ message: 'Keep at least one active system administrator.', code: 'LAST_ADMIN' });
  }

  private async checkReferences(tx: Prisma.TransactionClient, roleIds?: string[], neighborhoodIds?: string[]) {
    if (roleIds) {
      if (!roleIds.length) throw new BadRequestException('Choose at least one role.');
      if ((await tx.role.count({ where: { id: { in: roleIds } } })) !== roleIds.length)
        throw new BadRequestException('One of the chosen roles does not exist.');
    }
    if (neighborhoodIds?.length && (await tx.neighborhood.count({ where: { id: { in: neighborhoodIds } } })) !== neighborhoodIds.length)
      throw new BadRequestException('One of the chosen neighbourhoods does not exist.');
  }

  private async findUser(id: string, tx: Prisma.TransactionClient = this.prisma) {
    const user = await tx.user.findUnique({ where: { id }, select: USER_SELECT });
    if (!user) throw new NotFoundException('User was not found.');
    return user;
  }

  // ---- Users ---------------------------------------------------------------------------------------------------

  async listUsers() {
    const users = await this.prisma.user.findMany({ select: USER_SELECT, orderBy: { createdAt: 'asc' } });
    return users.map(presentUser);
  }

  async createUser(dto: CreateUserDto, actor: Actor, context: SecurityContext) {
    const email = dto.email.toLowerCase();
    const problem = passwordProblem(dto.password, { email, name: dto.name });
    if (problem) throw new BadRequestException(problem);
    return this.prisma.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('This email is already registered.');
      await this.checkReferences(tx, dto.roleIds, dto.neighborhoodIds);
      const created = await tx.user.create({
        data: {
          email,
          name: dto.name.normalize('NFC'),
          passwordHash: await this.auth.hash(dto.password),
          allAreas: dto.allAreas ?? false,
          mustChangePassword: dto.mustChangePassword ?? true,
          roles: { create: dto.roleIds.map((roleId) => ({ roleId })) },
          areas: { create: (dto.neighborhoodIds ?? []).map((neighborhoodId) => ({ neighborhoodId })) },
        },
        select: USER_SELECT,
      });
      const after = presentUser(created);
      await this.log('USER_CREATED', actor, context, 'user', created.id, null, after, tx, email);
      await this.logUserAccess(null, created, actor, context, tx);
      return after;
    });
  }

  async updateUser(id: string, dto: UpdateUserDto, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.findUser(id, tx);
      await this.checkReferences(tx, dto.roleIds, dto.neighborhoodIds);
      const adminRole = await this.adminRoleId(tx);
      const wasAdmin = before.roles.some(({ role }) => role.id === adminRole);
      if (dto.roleIds && wasAdmin && !dto.roleIds.includes(adminRole)) {
        if (id === actor.id) throw new ConflictException({ message: 'You cannot remove your own system administrator role.', code: 'OWN_ADMIN_ROLE' });
        if (before.isActive) await this.keepAnAdmin(tx, id);
      }
      if (dto.roleIds) {
        await tx.userRoleAssignment.deleteMany({ where: { userId: id } });
        await tx.userRoleAssignment.createMany({ data: dto.roleIds.map((roleId) => ({ userId: id, roleId })) });
      }
      if (dto.neighborhoodIds) {
        await tx.userArea.deleteMany({ where: { userId: id } });
        await tx.userArea.createMany({ data: dto.neighborhoodIds.map((neighborhoodId) => ({ userId: id, neighborhoodId })) });
      }
      const updated = await tx.user.update({
        where: { id },
        data: { ...(dto.name ? { name: dto.name.normalize('NFC') } : {}), ...(dto.allAreas !== undefined ? { allAreas: dto.allAreas } : {}) },
        select: USER_SELECT,
      });
      const after = presentUser(updated);
      await this.log('USER_UPDATED', actor, context, 'user', id, presentUser(before), after, tx, before.email);
      await this.logUserAccess(before, updated, actor, context, tx);
      return after;
    });
  }

  async setActive(id: string, isActive: boolean, actor: Actor, context: SecurityContext) {
    if (id === actor.id && !isActive) throw new ConflictException({ message: 'You cannot suspend your own account.', code: 'OWN_ACCOUNT' });
    return this.prisma.$transaction(async (tx) => {
      const before = await this.findUser(id, tx);
      if (!isActive && before.isActive && before.roles.some(({ role }) => role.key === SYSTEM_ADMIN)) await this.keepAnAdmin(tx, id);
      const updated = await tx.user.update({ where: { id }, data: { isActive, tokenVersion: { increment: 1 } }, select: USER_SELECT });
      await this.log(
        isActive ? 'USER_REACTIVATED' : 'USER_SUSPENDED',
        actor,
        context,
        'user',
        id,
        { isActive: before.isActive },
        { isActive },
        tx,
        before.email,
      );
      return presentUser(updated);
    });
  }

  /** Sets a temporary password (given or generated), signs the user out everywhere, and asks for a new one at sign-in. */
  async resetPassword(id: string, dto: ResetPasswordDto, actor: Actor, context: SecurityContext) {
    if (id === actor.id) throw new ConflictException({ message: 'Change your own password from your profile.', code: 'OWN_ACCOUNT' });
    const user = await this.findUser(id);
    const password = dto.password ?? temporaryPassword();
    const problem = passwordProblem(password, user);
    if (problem) throw new BadRequestException(problem);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash: await this.auth.hash(password),
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
        },
      });
      await this.log('PASSWORD_RESET', actor, context, 'user', id, null, { mustChangePassword: true }, tx, user.email);
    });
    return { reset: true, temporaryPassword: password, mustChangePassword: true };
  }

  async unlock(id: string, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.findUser(id, tx);
      const updated = await tx.user.update({ where: { id }, data: { failedLoginCount: 0, lockedUntil: null }, select: USER_SELECT });
      await this.log('ACCOUNT_UNLOCKED', actor, context, 'user', id, { lockedUntil: before.lockedUntil }, { lockedUntil: null }, tx, before.email);
      return presentUser(updated);
    });
  }

  // ---- Roles ---------------------------------------------------------------------------------------------------

  async permissions() {
    return this.prisma.permission.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  async listRoles() {
    const roles = await this.prisma.role.findMany({
      include: { permissions: { select: { permissionKey: true } }, _count: { select: { users: true } } },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
    });
    return roles.map(({ permissions, _count, ...role }) => ({
      ...role,
      permissions: permissions.map((permission) => permission.permissionKey),
      userCount: _count.users,
    }));
  }

  private async role(id: string, tx: Prisma.TransactionClient = this.prisma) {
    const role = await tx.role.findUnique({
      where: { id },
      include: { permissions: { select: { permissionKey: true } }, _count: { select: { users: true } } },
    });
    if (!role) throw new NotFoundException('Role was not found.');
    const { permissions, _count, ...rest } = role;
    return { ...rest, permissions: permissions.map((permission) => permission.permissionKey), userCount: _count.users };
  }

  async createRole(dto: RoleDto, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.role.findUnique({ where: { key: dto.key }, select: { id: true } })) throw new ConflictException('A role with this key already exists.');
      const created = await tx.role.create({
        data: {
          key: dto.key,
          nameAr: dto.nameAr,
          nameEn: dto.nameEn,
          descriptionAr: dto.descriptionAr,
          descriptionEn: dto.descriptionEn,
          landing: dto.landing ?? 'dashboard',
          isSystem: false,
          permissions: { create: dto.permissions.map((permissionKey) => ({ permissionKey })) },
        },
      });
      const after = await this.role(created.id, tx);
      const change = await this.permissionChange(tx, after, [], after.permissions, 'ROLE_CREATED');
      await this.log('ROLE_CREATED', actor, context, 'role', created.id, null, after, tx, undefined, change);
      return after;
    });
  }

  async updateRole(id: string, dto: UpdateRoleDto, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.role(id, tx);
      if (dto.permissions && before.key === SYSTEM_ADMIN && PERMISSION_KEYS.some((key) => !dto.permissions!.includes(key))) {
        throw new ConflictException({ message: 'The system administrator role always holds every permission.', code: 'ADMIN_ROLE_LOCKED' });
      }
      await tx.role.update({
        where: { id },
        data: { nameAr: dto.nameAr, nameEn: dto.nameEn, descriptionAr: dto.descriptionAr, descriptionEn: dto.descriptionEn, landing: dto.landing },
      });
      if (dto.permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({ data: dto.permissions.map((permissionKey) => ({ roleId: id, permissionKey })) });
      }
      const after = await this.role(id, tx);
      // One security-log entry per kind of change: ROLE_UPDATED for the role's own fields (name, description, landing
      // page), ROLE_PERMISSIONS_CHANGED for its permissions. The change log keeps the whole save either way.
      const permissions = await this.permissionChange(tx, after, before.permissions, after.permissions);
      const fieldsChanged = ROLE_FIELDS.some((field) => before[field] !== after[field]);
      if (fieldsChanged || !permissions) await this.log('ROLE_UPDATED', actor, context, 'role', id, before, after, tx);
      else await this.audit('ROLE_UPDATED', actor, context, 'role', id, before, after, tx);
      await this.logAccess('ROLE_PERMISSIONS_CHANGED', permissions, actor, context, tx);
      return after;
    });
  }

  async deleteRole(id: string, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.role(id, tx);
      if (before.isSystem) throw new ConflictException({ message: 'Built-in roles cannot be deleted.', code: 'SYSTEM_ROLE' });
      if (before.userCount) throw new ConflictException({ message: 'Move the users of this role to another role first.', code: 'ROLE_IN_USE' });
      await tx.role.delete({ where: { id } });
      const change = await this.permissionChange(tx, before, before.permissions, [], 'ROLE_DELETED');
      await this.log('ROLE_DELETED', actor, context, 'role', id, before, null, tx, undefined, change);
      return { id, deleted: true };
    });
  }

  // ---- Neighbourhoods ------------------------------------------------------------------------------------------

  /** Administrators see every neighbourhood with how many records use it; others see the ones they work in. */
  async neighborhoods(actor: Actor) {
    const all = canAny(actor, 'users.manage', 'settings.manage') || actor.allAreas;
    const rows = await this.prisma.neighborhood.findMany({
      where: all ? {} : { name: { in: actor.districts } },
      include: { _count: { select: { users: true } } },
      orderBy: { name: 'asc' },
    });
    const counts = await this.prisma.$queryRaw<{ name: string; records: number }[]>`
      SELECT d AS name, count(*)::int AS records FROM (
        SELECT btrim(district) AS d FROM "Building" WHERE "deletedAt" IS NULL UNION ALL SELECT btrim(district) FROM "Road" WHERE "deletedAt" IS NULL
        UNION ALL SELECT btrim(district) FROM "NetworkNode" WHERE "deletedAt" IS NULL UNION ALL SELECT btrim(district) FROM "NetworkSegment" WHERE "deletedAt" IS NULL
      ) x WHERE d IS NOT NULL GROUP BY 1`;
    const byName = new Map(counts.map((row) => [row.name, row.records]));
    return rows.map(({ _count, ...row }) => ({ ...row, users: _count.users, records: byName.get(row.name) ?? 0 }));
  }

  async createNeighborhood(dto: NeighborhoodDto, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.neighborhood.findUnique({ where: { name: dto.name } })) throw new ConflictException('A neighbourhood with this name already exists.');
      const created = await tx.neighborhood.create({ data: { name: dto.name, nameEn: dto.nameEn || null } });
      await this.log('NEIGHBORHOOD_CREATED', actor, context, 'neighborhood', created.id, null, created, tx);
      return created;
    });
  }

  /** Renaming also rewrites the district of every record (and open assessment) that used the old name. */
  async updateNeighborhood(id: string, dto: UpdateNeighborhoodDto, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.neighborhood.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Neighbourhood was not found.');
      if (dto.name && dto.name !== before.name) {
        if (await tx.neighborhood.findUnique({ where: { name: dto.name } })) throw new ConflictException('A neighbourhood with this name already exists.');
        for (const table of RECORD_TABLES) await tx.$executeRawUnsafe(`UPDATE "${table}" SET district = $1 WHERE btrim(district) = $2`, dto.name, before.name);
      }
      const after = await tx.neighborhood.update({
        where: { id },
        data: { name: dto.name, nameEn: dto.nameEn === undefined ? undefined : dto.nameEn || null },
      });
      await this.log('NEIGHBORHOOD_UPDATED', actor, context, 'neighborhood', id, before, after, tx);
      return after;
    });
  }

  async deleteNeighborhood(id: string, actor: Actor, context: SecurityContext) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.neighborhood.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Neighbourhood was not found.');
      const [{ used }] = await tx.$queryRaw<{ used: number }[]>`
        SELECT ((SELECT count(*) FROM "Building" WHERE btrim(district) = ${before.name}) + (SELECT count(*) FROM "Road" WHERE btrim(district) = ${before.name})
          + (SELECT count(*) FROM "NetworkNode" WHERE btrim(district) = ${before.name}) + (SELECT count(*) FROM "NetworkSegment" WHERE btrim(district) = ${before.name}))::int AS used`;
      if (used)
        throw new ConflictException({ message: `${used} records are in this neighbourhood. Move them first.`, code: 'NEIGHBORHOOD_IN_USE', records: used });
      // The people assigned to it lose it (the assignments cascade): each loss is logged like any other area change.
      const assigned = await tx.user.findMany({ where: { areas: { some: { neighborhoodId: id } } }, select: USER_SELECT });
      await tx.neighborhood.delete({ where: { id } });
      await this.log('NEIGHBORHOOD_DELETED', actor, context, 'neighborhood', id, before, null, tx);
      for (const user of assigned) {
        const areas = areaItems(user);
        const change = accessChange(
          'areas',
          userTarget(user),
          areas,
          areas.filter((area) => area.id !== id),
          {
            allAreas: { before: user.allAreas, after: user.allAreas },
            cause: 'NEIGHBORHOOD_DELETED',
          },
        );
        await this.logAccess('USER_AREAS_CHANGED', change, actor, context, tx);
      }
      return { id, deleted: true };
    });
  }

  // ---- Settings ------------------------------------------------------------------------------------------------

  async settings() {
    const stored = await this.prisma.setting.findUnique({ where: { key: 'general' } });
    return {
      ...DEFAULT_SETTINGS,
      ...((stored?.value as Record<string, unknown> | undefined) ?? {}),
      policy: {
        passwordMinLength: PASSWORD_MIN_LENGTH,
        maxFailedLogins: MAX_FAILED_LOGINS,
        lockoutMinutes: LOCKOUT_MINUTES,
        sessionHours: SESSION_SECONDS / 3600,
      },
    };
  }

  async updateSettings(dto: SettingsDto, actor: Actor, context: SecurityContext) {
    await this.prisma.$transaction(async (tx) => {
      const stored = await tx.setting.findUnique({ where: { key: 'general' } });
      const before = { ...DEFAULT_SETTINGS, ...((stored?.value as Record<string, unknown> | undefined) ?? {}) };
      const after = { ...before, ...Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined)) };
      await tx.setting.upsert({ where: { key: 'general' }, create: { key: 'general', value: after }, update: { value: after } });
      await this.log('SETTINGS_UPDATED', actor, context, 'settings', null, before, after, tx);
    });
    return this.settings();
  }
}
