/**
 * Data editor, end to end through the API: the editor proposes a building data change and a shape change (one draft)
 * → the record is unchanged → the reviewer rejects with a reason → the editor fixes and resubmits → the reviewer
 * approves → the record and its geometry (and the measured area) are updated, with the change log naming the editor
 * and the reviewer. The same for a road line. Then everything the role must not do: damage and cost fields (403
 * FIELD_FORBIDDEN), damage assessments, creating and deleting records, approving, networks and accounts (403).
 */
import { createTestApp, bearer, ZERO_ID, type TestApp } from '../support/app.js';
import { testEmail } from '../../prisma/seed-test-users.js';

type Position = [number, number];
/** The shape scaled about its first point's neighbourhood centre (still simple, a little larger). */
function grow(ring: Position[], factor: number): Position[] {
  const corners = ring.slice(0, -1);
  const cx = corners.reduce((sum, p) => sum + p[0], 0) / corners.length,
    cy = corners.reduce((sum, p) => sum + p[1], 0) / corners.length;
  const scaled = corners.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor] as Position);
  return [...scaled, scaled[0]];
}

describe('flow: data editor proposes building and road edits; a reviewer decides', () => {
  let t: TestApp;
  let editor: Record<string, string>, reviewer: Record<string, string>;
  let editorId: string;
  let building: { id: string; name: string | null; geometry: { type: string; coordinates: Position[][][] }; footprintAreaSqm: unknown };
  let road: { id: string; name: string | null; geometry: { type: string; coordinates: Position[] } };
  let buildingEdit: string, roadEdit: string;

  beforeAll(async () => {
    t = await createTestApp();
    const signIn = await t.login(testEmail('data_editor'), process.env.TEST_USERS_PASSWORD!);
    expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
    expect(signIn.body.user?.landing ?? signIn.body.landing ?? 'edits').toBe('edits');
    editor = bearer(signIn.body.accessToken);
    editorId = (await t.prisma.user.findUniqueOrThrow({ where: { email: testEmail('data_editor') } })).id;
    reviewer = bearer(await t.token('reviewer'));
    const candidates = await t.prisma.building.findMany({
      where: { deletedAt: null, footprintAreaSqm: { gt: 80 }, assessments: { none: {} } },
      orderBy: { id: 'asc' },
      take: 50,
      select: { id: true, name: true, geometry: true, footprintAreaSqm: true },
    });
    // Footprints are stored as MultiPolygons; take one with a single part and no courtyard.
    building = candidates.find((row) => {
      const shape = row.geometry as { type: string; coordinates: unknown[][] };
      return shape.type === 'MultiPolygon' && shape.coordinates.length === 1 && shape.coordinates[0].length === 1;
    }) as never;
    expect(building).toBeTruthy();
    const roads = await t.prisma.road.findMany({
      where: { deletedAt: null, deadEnd: 'NONE', closures: { none: {} } },
      orderBy: { id: 'asc' },
      take: 50,
      select: { id: true, name: true, geometry: true },
    });
    road = roads.find(
      (row) => (row.geometry as { type: string }).type === 'LineString' && (row.geometry as { coordinates: unknown[] }).coordinates.length >= 2,
    ) as never;
    expect(road).toBeTruthy();
  });
  afterAll(async () => t?.close());

  it('saves a data change and a shape change of a building as one draft, without touching the building', async () => {
    const data = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'building', entityId: building.id, changes: { name: 'Flow test khan', levels: 3, use: 'COMMERCIAL' } });
    expect(data.status, JSON.stringify(data.body)).toBe(201);
    expect(data.body).toMatchObject({ status: 'DRAFT', kind: 'DATA_EDIT' });
    buildingEdit = data.body.id;
    const shape = { type: 'MultiPolygon', coordinates: [[grow(building.geometry.coordinates[0][0], 1.15)]] };
    const second = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'building', entityId: building.id, changes: { geometry: shape } });
    expect([200, 201]).toContain(second.status);
    expect(second.body.id).toBe(buildingEdit);
    await t.http().post(`/api/v1/assessments/${buildingEdit}/submit`).set(editor).expect(200);
    const unchanged = await t.prisma.building.findUniqueOrThrow({ where: { id: building.id } });
    expect(unchanged.name).toBe(building.name);
    expect(unchanged.geometry).toEqual(building.geometry);
  });

  it('the reviewer finds it under data edits, rejects with a reason; the editor fixes and resubmits; the reviewer approves', async () => {
    const queue = await t.http().get('/api/v1/assessments?status=SUBMITTED&kind=DATA_EDIT&limit=100').set(reviewer).expect(200);
    expect(queue.body.data.map((row: { id: string }) => row.id)).toContain(buildingEdit);
    const damageQueue = await t.http().get('/api/v1/assessments?status=SUBMITTED&kind=DAMAGE&limit=100').set(reviewer).expect(200);
    expect(damageQueue.body.data.map((row: { id: string }) => row.id)).not.toContain(buildingEdit);
    const detail = await t.http().get(`/api/v1/assessments/${buildingEdit}`).set(reviewer).expect(200);
    expect(detail.body.record.id).toBe(building.id);
    expect(detail.body.baseline).toHaveProperty('geometry');
    expect(detail.body.conflicts).toEqual([]);
    expect((await t.http().post(`/api/v1/assessments/${buildingEdit}/reject`).set(reviewer).send({})).status).toBe(400);
    await t.http().post(`/api/v1/assessments/${buildingEdit}/reject`).set(reviewer).send({ reason: 'Use the Arabic name too.' }).expect(200);
    const mine = await t.http().get('/api/v1/assessments?mine=true&kind=DATA_EDIT').set(editor).expect(200);
    const row = mine.body.data.find((item: { id: string }) => item.id === buildingEdit);
    expect(row).toMatchObject({ status: 'REJECTED', rejectionReason: 'Use the Arabic name too.' });
    const shape = { type: 'MultiPolygon', coordinates: [[grow(building.geometry.coordinates[0][0], 1.15)]] };
    await t
      .http()
      .patch(`/api/v1/assessments/${buildingEdit}`)
      .set(editor)
      .send({ changes: { name: 'Flow test khan', nameAr: 'خان الاختبار', levels: 3, use: 'COMMERCIAL', geometry: shape }, submit: true })
      .expect(200);
    const approved = await t.http().post(`/api/v1/assessments/${buildingEdit}/approve`).set(reviewer).send({}).expect(200);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('the building carries the approved data and shape, a re-measured area, and change-log entries for editor and reviewer', async () => {
    const after = await t.prisma.building.findUniqueOrThrow({ where: { id: building.id } });
    expect(after).toMatchObject({ name: 'Flow test khan', nameAr: 'خان الاختبار', levels: 3, use: 'COMMERCIAL' });
    expect((after.geometry as { coordinates: Position[][][] }).coordinates[0][0][0]).not.toEqual(building.geometry.coordinates[0][0][0]);
    // Scaled by 1.15 → about 1.32 × the area.
    expect(Number(after.footprintAreaSqm) / Number(building.footprintAreaSqm)).toBeGreaterThan(1.2);
    const events = await t.prisma.auditEvent.findMany({ where: { buildingId: building.id }, orderBy: { createdAt: 'asc' } });
    expect(events.map((event) => event.action)).toEqual(['SUBMIT', 'REJECT', 'SUBMIT', 'APPROVE']);
    expect(events[0].actorId).toBe(editorId);
    expect(events[0].actorRole).toBe('data_editor');
    const approval = events[3];
    expect(approval.actorRole).toBe('reviewer');
    expect(approval.after).toMatchObject({ assessmentId: buildingEdit, kind: 'DATA_EDIT', authorId: editorId });
    // The approved shape is on the map for everyone.
    const [w, s, e, n] = [after.minLongitude, after.minLatitude, after.maxLongitude, after.maxLatitude].map(Number);
    const map = await t.http().get(`/api/v1/map/assets.geojson?bbox=${w},${s},${e},${n}`).set(reviewer).expect(200);
    const feature = map.body.features.find((item: { properties: { assetId?: string } }) => item.properties.assetId === building.id);
    expect(feature?.geometry).toEqual(after.geometry);
  });

  it('a road line goes through the same steps, and its length is re-measured', async () => {
    const points = road.geometry.coordinates;
    const [a, b] = [points[0], points[points.length - 1]];
    // A bend pulled to one side of the middle.
    const bend: Position = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * 0.3, (a[1] + b[1]) / 2 - (b[0] - a[0]) * 0.3];
    const line = { type: 'LineString', coordinates: [a, bend, b] };
    const created = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { geometry: line, lanes: 2 }, submit: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    roadEdit = created.body.id;
    expect((await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } })).geometry).toEqual(road.geometry);
    const queue = await t.http().get('/api/v1/assessments?status=SUBMITTED&kind=DATA_EDIT&entityType=road').set(reviewer).expect(200);
    expect(queue.body.data.find((row: { id: string }) => row.id === roadEdit)?.road?.id).toBe(road.id);
    await t.http().post(`/api/v1/assessments/${roadEdit}/reject`).set(reviewer).send({ reason: 'Two lanes only past the bend.' }).expect(200);
    await t
      .http()
      .patch(`/api/v1/assessments/${roadEdit}`)
      .set(editor)
      .send({ changes: { geometry: line, lanes: 1 }, submit: true })
      .expect(200);
    await t.http().post(`/api/v1/assessments/${roadEdit}/approve`).set(reviewer).send({}).expect(200);
    const after = await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } });
    expect(after.geometry).toEqual(line);
    expect(after.lanes).toBe(1);
    expect(Number(after.lengthMeters)).toBeGreaterThan(0);
    const actions = (await t.prisma.auditEvent.findMany({ where: { roadId: road.id }, orderBy: { createdAt: 'asc' } })).map((row) => row.action);
    expect(actions).toEqual(['SUBMIT', 'REJECT', 'SUBMIT', 'APPROVE']);
  });

  it('refuses damage, cost and heritage fields with 403 FIELD_FORBIDDEN, and damage assessments with 403', async () => {
    for (const changes of [{ damagePercent: 40 }, { repairCost: 1000 }, { condition: 'POOR' }, { damageNotes: 'x' }, { heritageProtected: true }]) {
      const response = await t
        .http()
        .post('/api/v1/assessments')
        .set(editor)
        .send({ kind: 'DATA_EDIT', entityType: 'building', entityId: building.id, changes });
      expect(response.status, JSON.stringify(changes)).toBe(403);
      expect(response.body.code).toBe('FIELD_FORBIDDEN');
    }
    const damage = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ entityType: 'building', entityId: building.id, changes: { levels: 2 } });
    expect(damage.status).toBe(403);
    expect((await t.http().post(`/api/v1/assessments/${ZERO_ID}/photos`).set(editor)).status).toBe(403);
    expect((await t.http().get(`/api/v1/assessments/${ZERO_ID}/estimate`).set(editor)).status).toBe(403);
  });

  it('cannot approve or reject (not even its own edit), create, delete or directly edit records, or open networks, accounts or exports', async () => {
    const own = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'building', entityId: building.id, changes: { address: 'Flow street 1' }, submit: true });
    expect(own.status).toBe(201);
    expect((await t.http().post(`/api/v1/assessments/${own.body.id}/approve`).set(editor).send({})).status).toBe(403);
    expect((await t.http().post(`/api/v1/assessments/${own.body.id}/reject`).set(editor).send({ reason: 'mine' })).status).toBe(403);
    const forbidden: [string, string][] = [
      ['delete', `/api/v1/assets/buildings/${building.id}`],
      ['delete', `/api/v1/assets/roads/${road.id}`],
      ['post', '/api/v1/assets/buildings'],
      ['post', '/api/v1/assets/roads'],
      ['patch', `/api/v1/assets/buildings/${building.id}`],
      ['patch', `/api/v1/assets/roads/${road.id}`],
      ['get', '/api/v1/assets/networks'],
      ['get', '/api/v1/networks/geojson'],
      ['post', '/api/v1/networks/outage/what-if'],
      ['get', '/api/v1/telecom/towers'],
      ['get', '/api/v1/admin/users'],
      ['get', '/api/v1/admin/roles'],
      ['get', '/api/v1/admin/security-events'],
      ['patch', '/api/v1/admin/settings'],
      ['get', '/api/v1/assets/dashboard'],
      ['get', '/api/v1/assets/export/buildings.csv'],
      ['get', '/api/v1/assets/audit'],
      ['patch', '/api/v1/ai/gate'],
    ];
    for (const [method, path] of forbidden) {
      const response = await t.http()[method as 'get'](path).set(editor).send({ name: 'x' });
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(403);
    }
    // The building and road are still there.
    expect((await t.prisma.building.findUniqueOrThrow({ where: { id: building.id } })).deletedAt).toBeNull();
    expect((await t.prisma.road.findUniqueOrThrow({ where: { id: road.id } })).deletedAt).toBeNull();
    // The pending edit is not drawn on anyone else's map, even for approvers asking for pending changes.
    const pendingBuilding = await t.prisma.building.findUniqueOrThrow({ where: { id: building.id } });
    const bbox = [pendingBuilding.minLongitude, pendingBuilding.minLatitude, pendingBuilding.maxLongitude, pendingBuilding.maxLatitude].map(Number).join(',');
    const map = await t.http().get(`/api/v1/map/assets.geojson?bbox=${bbox}&includePending=true`).set(reviewer).expect(200);
    const feature = map.body.features.find((item: { properties: { assetId?: string } }) => item.properties.assetId === building.id);
    expect(feature?.properties.pending ?? false).toBe(false);
  });
});
