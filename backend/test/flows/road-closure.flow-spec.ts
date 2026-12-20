/**
 * Road closures through the review workflow: the data editor proposes closing part of a road → the road has no
 * closure yet → a reviewer rejects with a reason → the editor fixes it and resubmits → the reviewer approves → the
 * closure is active (sub-line stored, change log, map, list filter, dashboard) → a closure overlapping it is refused
 * → the editor proposes reopening it → the reviewer approves → it is reopened and kept as history. Other roles
 * cannot change closures.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';
import { testEmail } from '../../prisma/seed-test-users.js';

type Closure = {
  id: string;
  status: string;
  fromMeters: number;
  toMeters: number;
  reason: string;
  note: string | null;
  geometry: { type: string };
  overdue: boolean;
};

describe('flow: a data editor closes part of a road; a reviewer decides; the editor reopens it', () => {
  let t: TestApp;
  let editor: Record<string, string>, reviewer: Record<string, string>;
  let road: { id: string; length: number };
  let editId: string, closureId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const signIn = await t.login(testEmail('data_editor'), process.env.TEST_USERS_PASSWORD!);
    expect(signIn.status).toBe(200);
    editor = bearer(signIn.body.accessToken);
    reviewer = bearer(await t.token('reviewer'));
    const row = await t.prisma.road.findFirstOrThrow({
      where: { deletedAt: null, lengthMeters: { gt: 80 }, closures: { none: {} }, auditEvents: { none: {} } },
      // From the other end of the list than the other road flows, which run alongside.
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    const closures = await t.http().get(`/api/v1/assets/roads/${row.id}/closures`).set(editor).expect(200);
    road = { id: row.id, length: closures.body.lengthMeters };
    expect(road.length).toBeGreaterThan(40);
  });
  afterAll(async () => t?.close());

  const propose = (closure: Record<string, unknown>, submit = true) =>
    t.http().post('/api/v1/assessments').set(editor).send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { closure }, submit });

  it('proposes closing a part; the road has no closure until approval', async () => {
    const response = await propose({ action: 'close', fromMeters: 10, toMeters: 30, reason: 'RUBBLE', reopenExpected: '2000-01-01' });
    // An expected reopening before the closing date is refused.
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('CLOSURE_DATES');
    const created = await propose({ action: 'close', fromMeters: 10, toMeters: 30, reason: 'RUBBLE', closedSince: '2026-12-01', reopenExpected: '2026-12-10' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    editId = created.body.id;
    expect(created.body.changes.closure).toMatchObject({ action: 'close', fromMeters: 10, toMeters: 30, lengthMeters: 20, reason: 'RUBBLE' });
    expect(await t.prisma.roadClosure.count({ where: { roadId: road.id } })).toBe(0);
  });

  it('the reviewer rejects with a reason; the editor fixes the part and resubmits; the reviewer approves', async () => {
    const queue = await t.http().get('/api/v1/assessments?status=SUBMITTED&kind=DATA_EDIT&entityType=road').set(reviewer).expect(200);
    expect(queue.body.data.map((row: { id: string }) => row.id)).toContain(editId);
    await t.http().post(`/api/v1/assessments/${editId}/reject`).set(reviewer).send({ reason: 'The rubble reaches 40 m.' }).expect(200);
    await t
      .http()
      .patch(`/api/v1/assessments/${editId}`)
      .set(editor)
      .send({
        changes: {
          closure: {
            action: 'close',
            fromMeters: 10,
            toMeters: 40,
            reason: 'RUBBLE',
            note: 'Collapsed wall',
            closedSince: '2026-12-01',
            reopenExpected: '2026-12-10',
          },
        },
        submit: true,
      })
      .expect(200);
    await t.http().post(`/api/v1/assessments/${editId}/approve`).set(reviewer).send({}).expect(200);
  });

  it('the closure is active with its sub-line, in the change log, on the map, in the list filter and on the dashboard', async () => {
    const list = await t.http().get(`/api/v1/assets/roads/${road.id}/closures`).set(reviewer).expect(200);
    const [closure] = list.body.data as Closure[];
    expect(closure).toMatchObject({ status: 'ACTIVE', fromMeters: 10, toMeters: 40, reason: 'RUBBLE', note: 'Collapsed wall' });
    expect(closure.geometry.type).toMatch(/LineString/);
    // Its expected reopening (2026-12-10) has passed: overdue, but still closed.
    expect(closure.overdue).toBe(true);
    closureId = closure.id;
    const approval = await t.prisma.auditEvent.findFirstOrThrow({ where: { roadId: road.id, action: 'APPROVE' } });
    expect(approval.after).toMatchObject({ closure: { action: 'close', id: closureId, status: 'ACTIVE' } });
    const record = await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } });
    const bbox = [record.minLongitude, record.minLatitude, record.maxLongitude, record.maxLatitude].map(Number).join(',');
    const map = await t.http().get(`/api/v1/map/assets.geojson?bbox=${bbox}`).set(reviewer).expect(200);
    const feature = map.body.features.find((item: { properties: { assetId?: string } }) => item.properties.assetId === road.id);
    expect(feature?.properties.closures).toEqual([expect.objectContaining({ id: closureId, reason: 'RUBBLE', closedSince: '2026-12-01' })]);
    const closed = await t.http().get('/api/v1/assets/roads?quick=closed&limit=100').set(reviewer).expect(200);
    const row = closed.body.data.find((item: { id: string }) => item.id === road.id);
    expect(row?._count?.closures).toBe(1);
    const dashboard = await t.http().get('/api/v1/assets/dashboard').set(reviewer).expect(200);
    expect(dashboard.body.roads.closed).toBeGreaterThanOrEqual(1);
    expect(dashboard.body.roads.closedKm).toBeGreaterThan(0);
  });

  it('refuses a closure that overlaps the active one, and accepts one beside it', async () => {
    const overlapping = await propose({ action: 'close', fromMeters: 30, toMeters: 60, reason: 'BARRIER' });
    expect(overlapping.status).toBe(400);
    expect(overlapping.body.code).toBe('CLOSURE_OVERLAP');
    // Touching at 40 m is not an overlap (saved as a draft only, then discarded).
    const beside = await propose({ action: 'close', fromMeters: 40, toMeters: 45, reason: 'BARRIER' }, false);
    expect(beside.status, JSON.stringify(beside.body)).toBe(201);
    await t.http().delete(`/api/v1/assessments/${beside.body.id}`).set(editor).expect(200);
  });

  it('reopening goes through review too, and the closure stays as history', async () => {
    const reopen = await propose({ action: 'reopen', closureId, note: 'Rubble cleared' });
    expect(reopen.status, JSON.stringify(reopen.body)).toBe(201);
    expect((await t.prisma.roadClosure.findUniqueOrThrow({ where: { id: closureId } })).status).toBe('ACTIVE');
    await t.http().post(`/api/v1/assessments/${reopen.body.id}/approve`).set(reviewer).send({}).expect(200);
    const after = await t.prisma.roadClosure.findUniqueOrThrow({ where: { id: closureId } });
    expect(after).toMatchObject({ status: 'REOPENED', reopenNote: 'Rubble cleared' });
    expect(after.reopenedAt).toBeTruthy();
    // Reopening a closure that is no longer active is refused.
    const again = await propose({ action: 'reopen', closureId });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('CLOSURE_NOT_ACTIVE');
    const actions = (await t.prisma.auditEvent.findMany({ where: { roadId: road.id }, orderBy: { createdAt: 'asc' } })).map((row) => row.action);
    expect(actions).toEqual(['SUBMIT', 'REJECT', 'SUBMIT', 'APPROVE', 'SUBMIT', 'APPROVE']);
  });

  it('other roles cannot propose closures', async () => {
    const engineer = await t
      .http()
      .post('/api/v1/assessments')
      .set(bearer(await t.token('field_engineer')))
      .send({ entityType: 'road', entityId: road.id, changes: { closure: { action: 'close', whole: true, reason: 'OTHER' } } });
    expect([403, 404]).toContain(engineer.status);
    if (engineer.status === 403) expect(engineer.body.code).toBe('FIELD_FORBIDDEN');
    const official = await t
      .http()
      .post('/api/v1/assessments')
      .set(bearer(await t.token('read_only_official')))
      .send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { closure: { action: 'close', whole: true, reason: 'OTHER' } } });
    expect(official.status).toBe(403);
  });
});
