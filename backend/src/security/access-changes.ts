import type { Prisma } from '../generated/prisma/client.js';

/**
 * Who gained or lost which role, area or permission: the `change` part of the security log's access events
 * (USER_ROLES_CHANGED, USER_AREAS_CHANGED, ROLE_PERMISSIONS_CHANGED, and ROLE_CREATED / ROLE_DELETED for the role's
 * permissions). Items carry their names as they were at the time, so an entry stays readable after a role,
 * neighbourhood or permission is renamed or removed.
 */
export type ChangeItem = { id?: string; key?: string; name?: string; nameAr?: string | null; nameEn?: string | null };
export type AccessTarget =
  { kind: 'user'; id: string; email: string; name: string } | { kind: 'role'; id: string; key: string; nameAr: string; nameEn: string };
/** Why the change happened when it was not a direct edit of that user or role. */
export type AccessChangeCause =
  'USER_CREATED' | 'ROLE_CREATED' | 'ROLE_DELETED' | 'NEIGHBORHOOD_DELETED' | 'ACCESS_GRANT' | 'CATALOG_SYNC' | 'ADMIN_PROVISIONED';
export type AccessChangeKind = 'roles' | 'areas' | 'permissions';
export type AccessChange = {
  kind: AccessChangeKind;
  target: AccessTarget;
  added: ChangeItem[];
  removed: ChangeItem[];
  before: ChangeItem[];
  after: ChangeItem[];
  /** Areas only: the "every neighbourhood" flag before and after. */
  allAreas?: { before: boolean; after: boolean };
  cause?: AccessChangeCause;
};

const idOf = (item: ChangeItem) => item.id ?? item.key ?? item.name ?? '';

/** The change between two lists (and the all-areas flag), or null when nothing changed. */
export function accessChange(
  kind: AccessChangeKind,
  target: AccessTarget,
  before: ChangeItem[],
  after: ChangeItem[],
  extra: { allAreas?: { before: boolean; after: boolean }; cause?: AccessChangeCause } = {},
): AccessChange | null {
  const was = new Set(before.map(idOf));
  const now = new Set(after.map(idOf));
  const added = after.filter((item) => !was.has(idOf(item)));
  const removed = before.filter((item) => !now.has(idOf(item)));
  const flagChanged = Boolean(extra.allAreas && extra.allAreas.before !== extra.allAreas.after);
  if (!added.length && !removed.length && !flagChanged) return null;
  return {
    kind,
    target,
    added,
    removed,
    before,
    after,
    ...(extra.allAreas ? { allAreas: extra.allAreas } : {}),
    ...(extra.cause ? { cause: extra.cause } : {}),
  };
}

export const userTarget = (user: { id: string; email: string; name: string }): AccessTarget => ({
  kind: 'user',
  id: user.id,
  email: user.email,
  name: user.name,
});
export const roleTarget = (role: { id: string; key: string; nameAr: string; nameEn: string }): AccessTarget => ({
  kind: 'role',
  id: role.id,
  key: role.key,
  nameAr: role.nameAr,
  nameEn: role.nameEn,
});

/** Permission keys with their names, in catalog order; a key no longer in the catalog keeps just its key. */
export async function permissionItems(db: Pick<Prisma.TransactionClient, 'permission'>, keys: string[]): Promise<Map<string, ChangeItem>> {
  const rows = await db.permission.findMany({ where: { key: { in: keys } }, select: { key: true, nameAr: true, nameEn: true, sortOrder: true } });
  const named = new Map(rows.map((row) => [row.key, row]));
  const order = (key: string) => named.get(key)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
  return new Map(
    [...new Set(keys)]
      .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
      .map((key) => {
        const row = named.get(key);
        return [key, row ? { key, nameAr: row.nameAr, nameEn: row.nameEn } : { key }];
      }),
  );
}
export const pick = (items: Map<string, ChangeItem>, keys: string[]) => [...items.entries()].filter(([key]) => keys.includes(key)).map(([, item]) => item);
