/**
 * The permissions each system role has in a freshly seeded database: backend src/access/catalog.ts (SYSTEM_ROLES,
 * then the one-time ACCESS_GRANTS in order, as backend src/access/sync.ts applies them). Imported from the backend so
 * the console's access rules are tested against the real catalog, not a copy.
 */
import { ACCESS_GRANTS, PERMISSION_KEYS, SYSTEM_ADMIN, SYSTEM_ROLES } from '../../../backend/src/access/catalog';

export const ROLE_KEYS = SYSTEM_ROLES.map((role) => role.key);

export function rolePermissions(): Record<string, string[]> {
  const roles = new Map(SYSTEM_ROLES.map((role) => [role.key, new Set<string>(role.key === SYSTEM_ADMIN ? PERMISSION_KEYS : role.permissions)]));
  for (const grant of ACCESS_GRANTS)
    for (const [key, permissions] of roles) {
      if (grant.roleKeys && !grant.roleKeys.includes(key)) continue;
      if (grant.rolesWith && !permissions.has(grant.rolesWith)) continue;
      if (grant.unlessAny?.some((permission) => permissions.has(permission))) continue;
      permissions.add(grant.permission);
    }
  return Object.fromEntries([...roles].map(([key, permissions]) => [key, [...permissions].sort()]));
}

export const landingOf = (key: string) => SYSTEM_ROLES.find((role) => role.key === key)!.landing;
