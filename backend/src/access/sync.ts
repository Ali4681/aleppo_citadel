import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { ACCESS_GRANTS, PERMISSIONS, PERMISSION_KEYS, SYSTEM_ADMIN, SYSTEM_ROLES } from './catalog.js';
import { accessChange, permissionItems, pick, roleTarget, type AccessChangeCause } from '../security/access-changes.js';

export type AccessSyncResult = { permissionsAdded: number; rolesAdded: string[]; grantsApplied: string[] };
const GRANT_SEED = 'access-grant';
type RoleRow = { id: string; key: string; nameAr: string; nameEn: string };

/**
 * A change the catalog makes to an existing role's permissions, written to the security log like an administrator's
 * edit, with no actor and the cause (a one-time grant, or a permission added to or removed from the catalog).
 */
async function logSystemChange(tx: Prisma.TransactionClient, role: RoleRow, before: string[], after: string[], cause: AccessChangeCause) {
  const items = await permissionItems(tx, [...before, ...after]);
  const change = accessChange('permissions', roleTarget(role), pick(items, before), pick(items, after), { cause });
  if (change)
    await tx.securityEvent.create({ data: { type: 'ROLE_PERMISSIONS_CHANGED', targetId: role.id, details: { change } as unknown as Prisma.InputJsonValue } });
}
const keysOf = (role: { permissions?: { permissionKey: string }[] }) => (role.permissions ?? []).map((row) => row.permissionKey);

/**
 * Keeps the permission tables in step with catalog.ts. Used by the API at startup (AccessService) and by the startup
 * seed (prisma/seed-access.ts), so a fresh database gets every role before the server answers.
 *  - permissions: new ones are added, names refreshed, removed ones deleted;
 *  - system roles: a missing one is created with its defaults (the utility companies with their fixed ids, and one
 *    created earlier without its fixed id is moved to it); an
 *    existing one is left as an administrator set it, except system_admin, which always holds every permission;
 *  - ACCESS_GRANTS: each one-time grant is applied once and recorded in seed_markers, so a permission an
 *    administrator removes later is not put back.
 */
export async function syncAccessCatalog(prisma: PrismaClient): Promise<AccessSyncResult> {
  return prisma.$transaction(
    async (tx) => {
      const before = await tx.permission.count();
      for (const [index, permission] of PERMISSIONS.entries()) {
        await tx.permission.upsert({
          where: { key: permission.key },
          create: { key: permission.key, area: permission.area, nameEn: permission.en, nameAr: permission.ar, sortOrder: index },
          update: { area: permission.area, nameEn: permission.en, nameAr: permission.ar, sortOrder: index },
        });
      }
      // Permissions dropped from the catalog: the roles holding one lose it (the rows cascade), and that is logged first.
      const dropped = await tx.role.findMany({
        where: { permissions: { some: { permissionKey: { notIn: PERMISSION_KEYS } } } },
        select: { id: true, key: true, nameAr: true, nameEn: true, permissions: { select: { permissionKey: true } } },
      });
      for (const role of dropped) {
        const before = keysOf(role);
        await logSystemChange(
          tx,
          role,
          before,
          before.filter((key) => PERMISSION_KEYS.includes(key as never)),
          'CATALOG_SYNC',
        );
      }
      await tx.permission.deleteMany({ where: { key: { notIn: PERMISSION_KEYS } } });
      const permissionsAdded = Math.max(0, (await tx.permission.count()) - before);
      const rolesAdded: string[] = [];
      for (const role of SYSTEM_ROLES) {
        const existing = await tx.role.findUnique({ where: { key: role.key } });
        if (!existing) {
          await tx.role.create({
            data: {
              ...(role.id ? { id: role.id } : {}),
              key: role.key,
              nameAr: role.nameAr,
              nameEn: role.nameEn,
              descriptionAr: role.descriptionAr,
              descriptionEn: role.descriptionEn,
              isSystem: true,
              landing: role.landing,
              permissions: { create: role.permissions.map((permissionKey) => ({ permissionKey })) },
            },
          });
          rolesAdded.push(role.key);
        } else if (role.id && existing.id !== role.id) {
          // A system role with a fixed id that was created without it (an earlier sync): move it to its id. The
          // role_permissions and user_roles foreign keys cascade on update, so its permissions and users follow.
          await tx.role.update({ where: { id: existing.id }, data: { id: role.id } });
          rolesAdded.push(`${role.key} (id fixed)`);
        } else if (role.key === SYSTEM_ADMIN) {
          const held = (await tx.rolePermission.findMany({ where: { roleId: existing.id }, select: { permissionKey: true } })).map((row) => row.permissionKey);
          const missing = PERMISSION_KEYS.filter((key) => !held.includes(key));
          if (missing.length) {
            await tx.rolePermission.createMany({ data: missing.map((permissionKey) => ({ roleId: existing.id, permissionKey })), skipDuplicates: true });
            await logSystemChange(tx, existing, held, [...held, ...missing], 'CATALOG_SYNC');
          }
        }
      }
      const done = new Set((await tx.seedMarker.findMany({ where: { seed: GRANT_SEED }, select: { recordId: true } })).map((row) => row.recordId));
      const grantsApplied: string[] = [];
      for (const grant of ACCESS_GRANTS) {
        if (done.has(grant.id)) continue;
        const roles = await tx.role.findMany({
          where: {
            ...(grant.roleKeys ? { key: { in: grant.roleKeys } } : {}),
            ...(grant.rolesWith ? { permissions: { some: { permissionKey: grant.rolesWith } } } : {}),
            ...(grant.unlessAny?.length ? { NOT: { permissions: { some: { permissionKey: { in: grant.unlessAny } } } } } : {}),
          },
          select: { id: true, key: true, nameAr: true, nameEn: true, permissions: { select: { permissionKey: true } } },
        });
        if (roles.length)
          await tx.rolePermission.createMany({ data: roles.map((role) => ({ roleId: role.id, permissionKey: grant.permission })), skipDuplicates: true });
        for (const role of roles) {
          const before = keysOf(role);
          if (!before.includes(grant.permission)) await logSystemChange(tx, role, before, [...before, grant.permission], 'ACCESS_GRANT');
        }
        await tx.seedMarker.create({ data: { seed: GRANT_SEED, recordId: grant.id } });
        grantsApplied.push(`${grant.id} (${roles.length} roles)`);
      }
      return { permissionsAdded, rolesAdded, grantsApplied };
    },
    { timeout: 30_000 },
  );
}
