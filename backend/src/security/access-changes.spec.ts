import { accessChange, permissionItems, pick, roleTarget, userTarget } from './access-changes.js';

const user = userTarget({ id: 'u1', email: 'a@x.local', name: 'A' });
const role = (key: string) => ({ id: key, key, nameAr: key, nameEn: key });

describe('access changes', () => {
  it('lists what was added and removed, with both full lists', () => {
    const change = accessChange('roles', user, [role('reviewer'), role('data_editor')], [role('data_editor'), role('field_engineer')]);
    expect(change).toMatchObject({
      kind: 'roles',
      target: { kind: 'user', email: 'a@x.local' },
      added: [{ key: 'field_engineer' }],
      removed: [{ key: 'reviewer' }],
    });
    expect(change!.before).toHaveLength(2);
    expect(change!.after).toHaveLength(2);
  });

  it('is null when nothing changed (the order does not matter)', () => {
    expect(accessChange('roles', user, [role('a'), role('b')], [role('b'), role('a')])).toBeNull();
    expect(accessChange('areas', user, [], [], { allAreas: { before: true, after: true } })).toBeNull();
  });

  it('counts the every-neighbourhood flag as an area change', () => {
    const change = accessChange('areas', user, [], [], { allAreas: { before: false, after: true }, cause: 'USER_CREATED' });
    expect(change).toMatchObject({ added: [], removed: [], allAreas: { before: false, after: true }, cause: 'USER_CREATED' });
  });

  it('names permissions in catalog order and keeps a key that left the catalog', async () => {
    const db = {
      permission: {
        findMany: async () => [
          { key: 'users.manage', nameAr: 'إدارة المستخدمين', nameEn: 'Manage users', sortOrder: 30 },
          { key: 'map.view', nameAr: 'الخريطة', nameEn: 'Map', sortOrder: 1 },
        ],
      },
    };
    const items = await permissionItems(db as never, ['users.manage', 'gone.permission', 'map.view']);
    expect([...items.keys()]).toEqual(['map.view', 'users.manage', 'gone.permission']);
    const change = accessChange(
      'permissions',
      roleTarget(role('custom')),
      pick(items, ['map.view', 'gone.permission']),
      pick(items, ['map.view', 'users.manage']),
    );
    expect(change).toMatchObject({ added: [{ key: 'users.manage', nameEn: 'Manage users' }], removed: [{ key: 'gone.permission' }] });
  });
});
