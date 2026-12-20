/**
 * Four eyes and the access log, end to end through the API, on roles and accounts this file creates:
 *   - a person holding both a proposing role (edits.submit) and a reviewing one (assessments.approve) cannot approve
 *     or reject their own change request (403 OWN_ASSESSMENT); another reviewer can; a system administrator may
 *     decide their own;
 *   - creating a role, editing its permissions, giving and taking roles and neighbourhoods (also by a custom role
 *     holding users.manage, and when a neighbourhood is deleted) each write an access event to the security log with
 *     the actor, the target and what was added and removed; the log's "access" category lists exactly those.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';

const PASSWORD = 'amber-river-lantern-42';
type Item = { id?: string; key?: string; name?: string };
type Change = {
  kind: string;
  target: Item & { kind: string; email?: string };
  added: Item[];
  removed: Item[];
  before: Item[];
  after: Item[];
  allAreas?: { before: boolean; after: boolean };
  cause?: string;
};
type SecurityEvent = { type: string; actorEmail: string | null; email: string | null; targetId: string | null; details: { change?: Change } | null };
const ACCESS_TYPES = ['USER_ROLES_CHANGED', 'USER_AREAS_CHANGED', 'ROLE_CREATED', 'ROLE_UPDATED', 'ROLE_PERMISSIONS_CHANGED', 'ROLE_DELETED'];
const keys = (items: Item[] | undefined) => (items ?? []).map((item) => item.key ?? item.name ?? '').sort((a, b) => a.localeCompare(b));

describe('flow: no self-approval for non-admins; role, area and permission changes are logged', () => {
  let t: TestApp;
  let admin: Record<string, string>, reviewer: Record<string, string>;
  let adminEmail: string;
  let roles: { id: string; key: string; permissions: string[] }[];
  let areas: { id: string; name: string }[];
  let buildings: string[];
  let dualRole: { id: string; key: string }, managerRole: { id: string; key: string };
  let dualUser: { id: string; email: string }, managerEmail: string;
  let dual: Record<string, string>;
  const stamp = Date.now();

  const events = async (query: string) => {
    const response = await t.http().get(`/api/v1/admin/security-events?limit=100&${query}`).set(admin).expect(200);
    return response.body.data as SecurityEvent[];
  };
  const propose = async (token: Record<string, string>, building: string, name: string) => {
    const created = await t
      .http()
      .post('/api/v1/assessments')
      .set(token)
      .send({ kind: 'DATA_EDIT', entityType: 'building', entityId: building, changes: { name } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await t.http().post(`/api/v1/assessments/${created.body.id}/submit`).set(token).expect(200);
    return created.body.id as string;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = bearer(await t.token('system_admin'));
    reviewer = bearer(await t.token('reviewer'));
    adminEmail = (await t.http().get('/api/v1/auth/me').set(admin).expect(200)).body.email;
    roles = (await t.http().get('/api/v1/admin/roles').set(admin).expect(200)).body;
    areas = (await t.http().get('/api/v1/neighborhoods').set(admin).expect(200)).body;
    buildings = (
      await t.prisma.building.findMany({ where: { deletedAt: null, assessments: { none: {} } }, orderBy: { id: 'desc' }, take: 3, select: { id: true } })
    ).map((row) => row.id);
    expect(buildings).toHaveLength(3);
  });
  afterAll(async () => t?.close());

  it('logs a new role with its permissions', async () => {
    const permissions = [
      ...new Set([...roles.find((role) => role.key === 'data_editor')!.permissions, ...roles.find((role) => role.key === 'reviewer')!.permissions]),
    ];
    const created = await t
      .http()
      .post('/api/v1/admin/roles')
      .set(admin)
      .send({ key: `flow_dual_${stamp}`, nameAr: 'محرر ومراجع', nameEn: 'Editor and reviewer', permissions });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    dualRole = created.body;
    const [event] = (await events(`category=access&search=${dualRole.key}`)).filter((row) => row.type === 'ROLE_CREATED');
    expect(event).toMatchObject({ actorEmail: adminEmail, targetId: dualRole.id });
    expect(event.details?.change).toMatchObject({
      kind: 'permissions',
      cause: 'ROLE_CREATED',
      target: { kind: 'role', key: dualRole.key },
      removed: [],
      before: [],
    });
    expect(keys(event.details?.change?.added)).toEqual([...permissions].sort((a, b) => a.localeCompare(b)));
  });

  it('logs the roles and neighbourhoods a new account gets', async () => {
    const email = `flow.dual.${stamp}@test.aleppo.local`;
    const area = areas.find((row) => row.name === 'حي الكلاسة')!;
    const created = await t
      .http()
      .post('/api/v1/admin/users')
      .set(admin)
      .send({ email, name: 'Flow Dual', password: PASSWORD, roleIds: [dualRole.id], neighborhoodIds: [area.id], allAreas: false, mustChangePassword: false });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    dualUser = { id: created.body.id, email };
    const logged = await events(`category=access&search=${encodeURIComponent(email)}`);
    const rolesEvent = logged.find((row) => row.type === 'USER_ROLES_CHANGED')!;
    expect(rolesEvent).toMatchObject({ actorEmail: adminEmail, email, targetId: dualUser.id });
    expect(rolesEvent.details?.change).toMatchObject({ kind: 'roles', cause: 'USER_CREATED', removed: [], target: { kind: 'user', email } });
    expect(keys(rolesEvent.details?.change?.added)).toEqual([dualRole.key]);
    const areasEvent = logged.find((row) => row.type === 'USER_AREAS_CHANGED')!;
    expect(areasEvent.details?.change).toMatchObject({ kind: 'areas', allAreas: { before: false, after: false } });
    expect(keys(areasEvent.details?.change?.added)).toEqual([area.name]);
    // USER_CREATED itself is not an access event.
    expect(logged.every((row) => ACCESS_TYPES.includes(row.type))).toBe(true);
    dual = bearer((await t.login(email, PASSWORD).expect(200)).body.accessToken);
  });

  it('refuses a non-admin holding both roles their own approval and rejection; another reviewer decides', async () => {
    const pendingFor = async (token: Record<string, string>) => ({
      sidebar: (await t.http().get('/api/v1/assessments/counts').set(token).expect(200)).body.pending as number,
      dashboard: (await t.http().get('/api/v1/assets/dashboard').set(token).expect(200)).body.pendingReview as number,
    });
    const [dualBefore, reviewerBefore] = [await pendingFor(dual), await pendingFor(reviewer)];
    const id = await propose(dual, buildings[0], `Flow four eyes ${stamp}`);
    // Their own request is not "waiting for them": the sidebar badge and the dashboard count leave it out; another
    // reviewer's counts include it.
    expect(await pendingFor(dual)).toEqual(dualBefore);
    expect(await pendingFor(reviewer)).toEqual({ sidebar: reviewerBefore.sidebar + 1, dashboard: reviewerBefore.dashboard + 1 });
    expect((await t.http().get('/api/v1/assessments/counts').set(dual).expect(200)).body.mine.SUBMITTED).toBe(1);
    const approve = await t.http().post(`/api/v1/assessments/${id}/approve`).set(dual).send({});
    expect(approve.status, JSON.stringify(approve.body)).toBe(403);
    expect(approve.body.code).toBe('OWN_ASSESSMENT');
    const reject = await t.http().post(`/api/v1/assessments/${id}/reject`).set(dual).send({ reason: 'My own request' });
    expect(reject.status).toBe(403);
    expect(reject.body.code).toBe('OWN_ASSESSMENT');
    expect((await t.prisma.assessment.findUniqueOrThrow({ where: { id } })).status).toBe('SUBMITTED');
    // Nothing changed on the building, and someone else can decide.
    await t.http().post(`/api/v1/assessments/${id}/reject`).set(reviewer).send({ reason: 'Flow: decided by another reviewer' }).expect(200);
  });

  it('lets a system administrator approve and reject their own request', async () => {
    const before = (await t.http().get('/api/v1/assessments/counts').set(admin).expect(200)).body.pending as number;
    const dashboardBefore = (await t.http().get('/api/v1/assets/dashboard').set(admin).expect(200)).body.pendingReview as number;
    const approved = await propose(admin, buildings[1], `Flow admin own ${stamp}`);
    // A system administrator can decide their own request, so it counts as waiting for them.
    expect((await t.http().get('/api/v1/assessments/counts').set(admin).expect(200)).body.pending).toBe(before + 1);
    expect((await t.http().get('/api/v1/assets/dashboard').set(admin).expect(200)).body.pendingReview).toBe(dashboardBefore + 1);
    const approve = await t.http().post(`/api/v1/assessments/${approved}/approve`).set(admin).send({});
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
    expect((await t.prisma.building.findUniqueOrThrow({ where: { id: buildings[1] } })).name).toBe(`Flow admin own ${stamp}`);
    const rejected = await propose(admin, buildings[2], `Flow admin reject ${stamp}`);
    await t.http().post(`/api/v1/assessments/${rejected}/reject`).set(admin).send({ reason: 'Flow: my own, withdrawn' }).expect(200);
  });

  it('logs permission edits on a role with what was added and removed', async () => {
    const before = roles.find((role) => role.key === 'data_editor')!.permissions.concat(roles.find((role) => role.key === 'reviewer')!.permissions);
    const next = [...new Set(before.filter((key) => key !== 'assessments.approve').concat('export'))];
    const updated = await t.http().patch(`/api/v1/admin/roles/${dualRole.id}`).set(admin).send({ permissions: next });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const [event] = (await events(`type=ROLE_PERMISSIONS_CHANGED&search=${dualRole.key}`)).filter((row) => row.targetId === dualRole.id);
    expect(event.actorEmail).toBe(adminEmail);
    expect(keys(event.details?.change?.added)).toEqual(before.includes('export') ? [] : ['export']);
    expect(keys(event.details?.change?.removed)).toEqual(['assessments.approve']);
    expect(keys(event.details?.change?.after)).toEqual([...next].sort((a, b) => a.localeCompare(b)));
    // A permission-only save is one security-log row: no ROLE_UPDATED next to it.
    const ownRows = async (type: string) => (await events(`type=${type}&search=${dualRole.key}`)).filter((row) => row.targetId === dualRole.id);
    expect(await ownRows('ROLE_UPDATED')).toHaveLength(0);
    // A rename alone changes no permission: ROLE_UPDATED only, found by the role's key.
    await t.http().patch(`/api/v1/admin/roles/${dualRole.id}`).set(admin).send({ nameEn: 'Editor (flow)' }).expect(200);
    expect(await ownRows('ROLE_PERMISSIONS_CHANGED')).toHaveLength(1);
    const [renamed] = await ownRows('ROLE_UPDATED');
    expect(renamed.details).toMatchObject({ before: { nameEn: 'Editor and reviewer' }, after: { nameEn: 'Editor (flow)' } });
  });

  it('logs role and area changes made by a custom role holding users.manage', async () => {
    const created = await t
      .http()
      .post('/api/v1/admin/roles')
      .set(admin)
      .send({ key: `flow_people_${stamp}`, nameAr: 'إدارة الأشخاص', nameEn: 'People manager', permissions: ['dashboard.view', 'users.manage'] });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    managerRole = created.body;
    managerEmail = `flow.manager.${stamp}@test.aleppo.local`;
    await t
      .http()
      .post('/api/v1/admin/users')
      .set(admin)
      .send({ email: managerEmail, name: 'Flow Manager', password: PASSWORD, roleIds: [managerRole.id], allAreas: false, mustChangePassword: false })
      .expect(201);
    const manager = bearer((await t.login(managerEmail, PASSWORD).expect(200)).body.accessToken);
    const engineer = roles.find((role) => role.key === 'field_engineer')!;
    const area = areas.find((row) => row.name !== 'حي الكلاسة')!;
    const changed = await t
      .http()
      .patch(`/api/v1/admin/users/${dualUser.id}`)
      .set(manager)
      .send({ roleIds: [engineer.id], neighborhoodIds: [area.id], allAreas: true });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const logged = (await events(`category=access&search=${encodeURIComponent(dualUser.email)}`)).filter((row) => row.actorEmail === managerEmail);
    const rolesEvent = logged.find((row) => row.type === 'USER_ROLES_CHANGED')!;
    expect(keys(rolesEvent.details?.change?.added)).toEqual(['field_engineer']);
    expect(keys(rolesEvent.details?.change?.removed)).toEqual([dualRole.key]);
    expect(rolesEvent.details?.change?.cause).toBeUndefined();
    const areasEvent = logged.find((row) => row.type === 'USER_AREAS_CHANGED')!;
    expect(keys(areasEvent.details?.change?.added)).toEqual([area.name]);
    expect(keys(areasEvent.details?.change?.removed)).toEqual(['حي الكلاسة']);
    expect(areasEvent.details?.change?.allAreas).toEqual({ before: false, after: true });
    // The same lists again: nothing changed, nothing logged.
    await t
      .http()
      .patch(`/api/v1/admin/users/${dualUser.id}`)
      .set(manager)
      .send({ roleIds: [engineer.id], neighborhoodIds: [area.id] })
      .expect(200);
    expect((await events(`category=access&search=${encodeURIComponent(dualUser.email)}`)).filter((row) => row.actorEmail === managerEmail)).toHaveLength(2);
  });

  it('logs the neighbourhood each assigned person loses when it is deleted', async () => {
    const name = `حي الاختبار ${stamp}`;
    const area = (
      await t
        .http()
        .post('/api/v1/admin/neighborhoods')
        .set(admin)
        .send({ name, nameEn: `Flow area ${stamp}` })
        .expect(201)
    ).body;
    await t
      .http()
      .patch(`/api/v1/admin/users/${dualUser.id}`)
      .set(admin)
      .send({ neighborhoodIds: [area.id] })
      .expect(200);
    await t.http().delete(`/api/v1/admin/neighborhoods/${area.id}`).set(admin).expect(200);
    const [lost] = (await events(`type=USER_AREAS_CHANGED&search=${encodeURIComponent(dualUser.email)}`)).filter(
      (row) => row.details?.change?.cause === 'NEIGHBORHOOD_DELETED',
    );
    expect(lost).toMatchObject({ actorEmail: adminEmail, targetId: dualUser.id });
    expect(keys(lost.details?.change?.removed)).toEqual([name]);
    expect(lost.details?.change?.after).toEqual([]);
  });

  it('the access category lists only role, area and permission changes; other events stay out', async () => {
    const all = await events('category=access');
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((row) => ACCESS_TYPES.includes(row.type))).toBe(true);
    expect((await t.http().get('/api/v1/admin/security-events?category=sign-in').set(admin)).status).toBe(400);
    // Deleting the (now unused) role logs the permissions it held.
    await t.http().delete(`/api/v1/admin/roles/${dualRole.id}`).set(admin).expect(200);
    const [deleted] = (await events(`type=ROLE_DELETED&search=${dualRole.key}`)).filter((row) => row.targetId === dualRole.id);
    expect(deleted.details?.change).toMatchObject({ kind: 'permissions', cause: 'ROLE_DELETED', after: [] });
    expect(keys(deleted.details?.change?.removed)).toContain('edits.submit');
  });
});
