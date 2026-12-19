import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from './access.js';
import { PERMISSION_KEYS, utilityTypesOf, type Permission } from './catalog.js';
import { syncAccessCatalog } from './sync.js';

const LANDING_ORDER = ['dashboard', 'review', 'buildings', 'costs', 'heritage', 'edits', 'map'];

/** Loads actors and keeps the permission catalog in the database in step with src/access/catalog.ts. */
@Injectable()
export class AccessService implements OnModuleInit {
  private readonly logger = new Logger(AccessService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Keeps the permission tables in step with catalog.ts (src/access/sync.ts): new permissions, missing system roles
   * (the utility companies included), system_admin with every permission, and the one-time ACCESS_GRANTS.
   * Permissions an administrator removed from other roles are not put back.
   */
  async onModuleInit() {
    if (process.env.SKIP_ACCESS_SYNC === '1') return;
    const result = await syncAccessCatalog(this.prisma);
    for (const key of result.rolesAdded) this.logger.log(`Created the system role ${key}.`);
    for (const grant of result.grantsApplied) this.logger.log(`Applied the one-time grant ${grant}.`);
  }

  /** The actor for a user id, or null when the account does not exist or is suspended. */
  async load(userId: string): Promise<(Actor & { tokenVersion: number }) | null> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isActive: true },
      select: {
        id: true,
        email: true,
        name: true,
        allAreas: true,
        mustChangePassword: true,
        tokenVersion: true,
        roles: {
          select: { role: { select: { id: true, key: true, nameAr: true, nameEn: true, landing: true, permissions: { select: { permissionKey: true } } } } },
        },
        areas: { select: { neighborhood: { select: { name: true } } } },
      },
    });
    if (!user) return null;
    const roles = user.roles.map(({ role }) => role);
    const permissions = [...new Set(roles.flatMap((role) => role.permissions.map((permission) => permission.permissionKey)))].filter((key): key is Permission =>
      (PERMISSION_KEYS as string[]).includes(key),
    );
    const landing = roles.map((role) => role.landing).sort((a, b) => LANDING_ORDER.indexOf(a) - LANDING_ORDER.indexOf(b))[0] ?? 'dashboard';
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      tokenVersion: user.tokenVersion,
      roles: roles.map(({ permissions: _permissions, ...role }) => role),
      permissions,
      allAreas: user.allAreas || permissions.includes('areas.all'),
      districts: user.areas.map((area) => area.neighborhood.name),
      mustChangePassword: user.mustChangePassword,
      landing,
      utilityTypes: utilityTypesOf(permissions),
    };
  }
}
