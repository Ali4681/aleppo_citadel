/**
 * Dead ends (no exit) on roads, through the review workflow: the data editor reads a road's ends, is refused when
 * marking an end that connects to another road, proposes a dead end on a free end → the road is unchanged → a
 * reviewer rejects with a reason → the editor adds a note and resubmits → the reviewer approves → the road stores the
 * dead end and the change log has it; the map sends it. Other roles cannot change it.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';
import { testEmail } from '../../prisma/seed-test-users.js';

type End = { end: 'start' | 'end'; position: [number, number]; connected: boolean; suggested: boolean; deadEnd: boolean };
type Ends = { id: string; deadEnd: string; deadEndNote: string | null; ends: End[] };

describe('flow: a data editor marks a road end as a dead end; a reviewer decides', () => {
  let t: TestApp;
  let editor: Record<string, string>, reviewer: Record<string, string>;
  let road: { id: string; free: End; connected: End };
  let editId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const signIn = await t.login(testEmail('data_editor'), process.env.TEST_USERS_PASSWORD!);
    expect(signIn.status).toBe(200);
    editor = bearer(signIn.body.accessToken);
    reviewer = bearer(await t.token('reviewer'));
    // A road with one end on another road and one free end.
    const candidates = await t.prisma.road.findMany({
      where: { deletedAt: null, deadEnd: 'NONE', auditEvents: { none: {} } },
      orderBy: { id: 'asc' },
      take: 120,
      select: { id: true },
    });
    for (const { id } of candidates) {
      const response = await t.http().get(`/api/v1/assets/roads/${id}/ends`).set(editor);
      expect(response.status).toBe(200);
      const { ends } = response.body as Ends;
      const free = ends.find((end) => !end.connected),
        connected = ends.find((end) => end.connected);
      if (free && connected) {
        road = { id, free, connected };
        break;
      }
    }
    expect(road, 'a road with one free and one connected end').toBeTruthy();
    expect(road.free.suggested).toBe(true);
  });
  afterAll(async () => t?.close());

  const value = (end: End) => (end.end === 'start' ? 'START' : 'END');

  it('refuses a dead end on an end that connects to another road', async () => {
    const response = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { deadEnd: value(road.connected) } });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('DEAD_END_CONNECTED');
    // An administrator cannot set it there either.
    const admin = await t
      .http()
      .patch(`/api/v1/assets/roads/${road.id}`)
      .set(bearer(await t.token('system_admin')))
      .send({ deadEnd: 'BOTH' });
    expect(admin.status).toBe(400);
    expect(admin.body.code).toBe('DEAD_END_CONNECTED');
  });

  it('proposes a dead end on the free end; the road is unchanged until approval', async () => {
    const created = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { deadEnd: value(road.free) }, submit: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    editId = created.body.id;
    expect((await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } })).deadEnd).toBe('NONE');
  });

  it('the reviewer rejects with a reason; the editor adds a note and resubmits; the reviewer approves', async () => {
    const detail = await t.http().get(`/api/v1/assessments/${editId}`).set(reviewer).expect(200);
    expect(detail.body.changes.deadEnd).toBe(value(road.free));
    expect(detail.body.baseline).toEqual({ deadEnd: 'NONE' });
    await t.http().post(`/api/v1/assessments/${editId}/reject`).set(reviewer).send({ reason: 'Say what closes the road.' }).expect(200);
    await t
      .http()
      .patch(`/api/v1/assessments/${editId}`)
      .set(editor)
      .send({ changes: { deadEnd: value(road.free), deadEndNote: 'Closed by a metal gate' }, submit: true })
      .expect(200);
    await t.http().post(`/api/v1/assessments/${editId}/approve`).set(reviewer).send({}).expect(200);
  });

  it('the road stores the dead end with its note, in the change log and on the map', async () => {
    const after = await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } });
    expect(after).toMatchObject({ deadEnd: value(road.free), deadEndNote: 'Closed by a metal gate' });
    const actions = (await t.prisma.auditEvent.findMany({ where: { roadId: road.id }, orderBy: { createdAt: 'asc' } })).map((row) => row.action);
    expect(actions).toEqual(['SUBMIT', 'REJECT', 'SUBMIT', 'APPROVE']);
    const approval = await t.prisma.auditEvent.findFirstOrThrow({ where: { roadId: road.id, action: 'APPROVE' } });
    expect(approval.after).toMatchObject({ deadEnd: value(road.free), kind: 'DATA_EDIT' });
    const ends = await t.http().get(`/api/v1/assets/roads/${road.id}/ends`).set(editor).expect(200);
    expect((ends.body as Ends).ends.find((end) => end.end === road.free.end)).toMatchObject({ deadEnd: true, suggested: false });
    const [lon, lat] = road.free.position;
    const map = await t
      .http()
      .get(`/api/v1/map/assets.geojson?bbox=${lon - 0.001},${lat - 0.001},${lon + 0.001},${lat + 0.001}`)
      .set(reviewer)
      .expect(200);
    const feature = map.body.features.find((item: { properties: { assetId?: string } }) => item.properties.assetId === road.id);
    expect(feature?.properties).toMatchObject({ deadEnd: value(road.free), deadEndNote: 'Closed by a metal gate' });
    // The "Dead ends only" list filter finds it.
    const list = await t.http().get('/api/v1/assets/roads?quick=deadEnds&limit=100').set(reviewer).expect(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).toContain(road.id);
  });

  it('other roles cannot change a dead end', async () => {
    const engineer = await t
      .http()
      .post('/api/v1/assessments')
      .set(bearer(await t.token('field_engineer')))
      .send({ entityType: 'road', entityId: road.id, changes: { deadEnd: 'NONE' } });
    expect([403, 404]).toContain(engineer.status);
    if (engineer.status === 403) expect(engineer.body.code).toBe('FIELD_FORBIDDEN');
    for (const role of ['read_only_official', 'reviewer', 'cost_estimator'] as const) {
      const response = await t
        .http()
        .patch(`/api/v1/assets/roads/${road.id}`)
        .set(bearer(await t.token(role)))
        .send({ deadEnd: 'NONE' });
      expect(response.status, role).toBe(403);
    }
  });
});
