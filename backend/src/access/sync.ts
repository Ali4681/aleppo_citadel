import type { PrismaClient } from '../generated/prisma/client.js';
import { ACCESS_GRANTS, PERMISSIONS, PERMISSION_KEYS, SYSTEM_ADMIN, SYSTEM_ROLES } from './catalog.js';

export type AccessSyncResult = { permissionsAdded: number; rolesAdded: string[]; grantsApplied: string[] };
const GRANT_SEED = 'access-grant';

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
          await tx.rolePermission.createMany({ data: PERMISSION_KEYS.map((permissionKey) => ({ roleId: existing.id, permissionKey })), skipDuplicates: true });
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
          select: { id: true },
        });
        if (roles.length)
          await tx.rolePermission.createMany({ data: roles.map((role) => ({ roleId: role.id, permissionKey: grant.permission })), skipDuplicates: true });
        await tx.seedMarker.create({ data: { seed: GRANT_SEED, recordId: grant.id } });
        grantsApplied.push(`${grant.id} (${roles.length} roles)`);
      }
      return { permissionsAdded, rolesAdded, grantsApplied };
    },
    { timeout: 30_000 },
  );
}
