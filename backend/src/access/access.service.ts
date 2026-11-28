import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from './access.js';
import { PERMISSIONS, PERMISSION_KEYS, SYSTEM_ADMIN, SYSTEM_ROLES, type Permission } from './catalog.js';

const LANDING_ORDER = ['dashboard', 'review', 'buildings', 'costs', 'heritage', 'map'];

/** Loads actors and keeps the permission catalog in the database in step with src/access/catalog.ts. */
@Injectable()
export class AccessService implements OnModuleInit {
  private readonly logger = new Logger(AccessService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Adds permissions that are new in the catalog, creates any missing system role with its defaults, and gives
   * system_admin every permission. Permissions an administrator removed from other roles are not put back.
   */
  async onModuleInit() {
    if (process.env.SKIP_ACCESS_SYNC === '1') return;
    await this.prisma.$transaction(async (tx) => {
      for (const [index, permission] of PERMISSIONS.entries()) {
        await tx.permission.upsert({ where: { key: permission.key }, create: { key: permission.key, area: permission.area, nameEn: permission.en, nameAr: permission.ar, sortOrder: index }, update: { area: permission.area, nameEn: permission.en, nameAr: permission.ar, sortOrder: index } });
      }
      await tx.permission.deleteMany({ where: { key: { notIn: PERMISSION_KEYS } } });
      for (const role of SYSTEM_ROLES) {
        const existing = await tx.role.findUnique({ where: { key: role.key } });
        if (!existing) {
          await tx.role.create({ data: { key: role.key, nameAr: role.nameAr, nameEn: role.nameEn, descriptionAr: role.descriptionAr, descriptionEn: role.descriptionEn, isSystem: true, landing: role.landing, permissions: { create: role.permissions.map((permissionKey) => ({ permissionKey })) } } });
          this.logger.log(`Created the system role ${role.key}.`);
        } else if (role.key === SYSTEM_ADMIN) {
          await tx.rolePermission.createMany({ data: PERMISSION_KEYS.map((permissionKey) => ({ roleId: existing.id, permissionKey })), skipDuplicates: true });
        }
      }
    });
  }

  /** The actor for a user id, or null when the account does not exist or is suspended. */
  async load(userId: string): Promise<(Actor & { tokenVersion: number }) | null> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true },
      select: {
        id: true, email: true, name: true, allAreas: true, mustChangePassword: true, tokenVersion: true,
        roles: { select: { role: { select: { id: true, key: true, nameAr: true, nameEn: true, landing: true, permissions: { select: { permissionKey: true } } } } } },
        areas: { select: { neighborhood: { select: { name: true } } } },
      },
    });
    if (!user) return null;
    const roles = user.roles.map(({ role }) => role);
    const permissions = [...new Set(roles.flatMap((role) => role.permissions.map((permission) => permission.permissionKey)))].filter((key): key is Permission => (PERMISSION_KEYS as string[]).includes(key));
    const landing = roles.map((role) => role.landing).sort((a, b) => LANDING_ORDER.indexOf(a) - LANDING_ORDER.indexOf(b))[0] ?? 'dashboard';
    return {
      id: user.id, email: user.email, name: user.name, tokenVersion: user.tokenVersion,
      roles: roles.map(({ permissions: _permissions, ...role }) => role),
      permissions,
      allAreas: user.allAreas || permissions.includes('areas.all'),
      districts: user.areas.map((area) => area.neighborhood.name),
      mustChangePassword: user.mustChangePassword,
      landing,
    };
  }
}
