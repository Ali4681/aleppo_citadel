/**
 * Road marks follow the road's line, and administrators save them directly:
 *  - an administrator closes part of a road and marks a dead end at once (a road edit, in the change log), while the
 *    data editor cannot edit the road directly and goes through review;
 *  - an approved data edit that reverses the line keeps the closure on the same stretch and the dead end on the same
 *    end (START and END swap);
 *  - a direct line change that moves the road away flags both for review instead of refusing the edit or keeping the
 *    old sub-line, and saving them again clears the flag.
 * The road's original line is put back at the end.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';
import { testEmail } from '../../prisma/seed-test-users.js';

type Line = { type: 'LineString'; coordinates: [number, number][] };
type End = { end: 'start' | 'end'; connected: boolean };
type Closure = {
  id: string;
  status: string;
  fromMeters: number;
  toMeters: number;
  needsReview: string | null;
  geometry: Line;
  createdById: string;
  approvedById: string;
};

describe('flow: road marks are saved directly by administrators and follow changes to the road line', () => {
  let t: TestApp;
  let admin: Record<string, string>, editor: Record<string, string>, reviewer: Record<string, string>;
  let road: { id: string; line: Line; free: End['end'] };
  let closureId: string, length: number;

  const closures = async () => {
    const response = await t.http().get(`/api/v1/assets/roads/${road.id}/closures`).set(reviewer).expect(200);
    length = response.body.lengthMeters;
    return (response.body.data as Closure[]).filter((row) => row.status === 'ACTIVE');
  };
  const record = () => t.prisma.road.findUniqueOrThrow({ where: { id: road.id }, select: { deadEnd: true, deadEndReview: true, geometry: true } });

  beforeAll(async () => {
    t = await createTestApp();
    const signIn = await t.login(testEmail('data_editor'), process.env.TEST_USERS_PASSWORD!);
    expect(signIn.status).toBe(200);
    editor = bearer(signIn.body.accessToken);
    reviewer = bearer(await t.token('reviewer'));
    admin = bearer(await t.token('system_admin'));
    // A plain line with a free end, long enough to close 10 m to 30 m (the longest first: the other road flows start
    // from either end of the id order).
    const candidates = await t.prisma.road.findMany({
      where: {
        deletedAt: null,
        deadEnd: 'NONE',
        lengthMeters: { gt: 80, lt: 2000 },
        closures: { none: {} },
        auditEvents: { none: {} },
        geometry: { path: ['type'], equals: 'LineString' },
      },
      orderBy: { lengthMeters: 'desc' },
      take: 40,
      select: { id: true, geometry: true },
    });
    for (const row of candidates) {
      const ends = (await t.http().get(`/api/v1/assets/roads/${row.id}/ends`).set(admin).expect(200)).body.ends as End[];
      const free = ends.find((end) => !end.connected);
      if (free) {
        road = { id: row.id, line: row.geometry as Line, free: free.end };
        break;
      }
    }
    expect(road, 'a road with a free end').toBeTruthy();
  });

  afterAll(async () => {
    if (road) {
      // Put the road back as it was (its closure is reopened by the last test and kept as history).
      await t.prisma.road.update({ where: { id: road.id }, data: { geometry: road.line, deadEnd: 'NONE', deadEndNote: null, deadEndReview: null } });
    }
    await t?.close();
  });

  it('an administrator closes part of the road directly: no review, author and approver are the administrator, in the change log', async () => {
    const response = await t
      .http()
      .patch(`/api/v1/assets/roads/${road.id}`)
      .set(admin)
      .send({ closure: { action: 'close', fromMeters: 10, toMeters: 30, reason: 'BARRIER', note: 'Checkpoint' } });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const [closure] = await closures();
    expect(closure).toMatchObject({ fromMeters: 10, toMeters: 30, needsReview: null });
    expect(closure.createdById).toBe(closure.approvedById);
    closureId = closure.id;
    const entry = await t.prisma.auditEvent.findFirstOrThrow({ where: { roadId: road.id, action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
    expect(entry.after).toMatchObject({ closure: { action: 'close', id: closureId, status: 'ACTIVE' } });
    expect(await t.prisma.assessment.count({ where: { entityId: road.id } })).toBe(0);
    // An overlapping closure is refused here too, and leaves the road as it was.
    const overlapping = await t
      .http()
      .patch(`/api/v1/assets/roads/${road.id}`)
      .set(admin)
      .send({ closure: { action: 'close', fromMeters: 20, toMeters: 40, reason: 'RUBBLE' } });
    expect(overlapping.status).toBe(400);
    expect(overlapping.body.code).toBe('CLOSURE_OVERLAP');
    expect(await closures()).toHaveLength(1);
  });

  it('an administrator marks the free end a dead end directly; the data editor cannot edit the road directly', async () => {
    const value = road.free === 'start' ? 'START' : 'END';
    await t.http().patch(`/api/v1/assets/roads/${road.id}`).set(admin).send({ deadEnd: value }).expect(200);
    expect((await record()).deadEnd).toBe(value);
    for (const body of [{ deadEnd: 'NONE' }, { closure: { action: 'reopen', closureId } }])
      expect((await t.http().patch(`/api/v1/assets/roads/${road.id}`).set(editor).send(body)).status).toBe(403);
  });

  it('an approved edit reversing the line keeps the closure on the same stretch and the dead end on the same end', async () => {
    const reversed: Line = { type: 'LineString', coordinates: [...road.line.coordinates].reverse() };
    const created = await t
      .http()
      .post('/api/v1/assessments')
      .set(editor)
      .send({ kind: 'DATA_EDIT', entityType: 'road', entityId: road.id, changes: { geometry: reversed }, submit: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await t.http().post(`/api/v1/assessments/${created.body.id}/approve`).set(reviewer).send({}).expect(200);
    const [closure] = await closures();
    expect(closure.id).toBe(closureId);
    expect(closure.needsReview).toBeNull();
    expect(closure.fromMeters).toBeCloseTo(length - 30, 0);
    expect(closure.toMeters).toBeCloseTo(length - 10, 0);
    const after = await record();
    expect(after.deadEnd).toBe(road.free === 'start' ? 'END' : 'START');
    expect(after.deadEndReview).toBeNull();
    const approval = await t.prisma.auditEvent.findFirstOrThrow({ where: { roadId: road.id, action: 'APPROVE' } });
    expect(approval.after).toMatchObject({ lineFollowed: { closures: [{ id: closureId, needsReview: null }] } });
  });

  it('a line moved away flags the closure and the dead end for review (not refused, not left on the old line)', async () => {
    const current = (await record()).geometry as Line;
    // About 30 m east.
    const moved: Line = { type: 'LineString', coordinates: current.coordinates.map(([lon, lat]) => [lon + 0.00034, lat]) };
    const response = await t.http().patch(`/api/v1/assets/roads/${road.id}`).set(admin).send({ geometry: moved });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const [closure] = await closures();
    expect(closure.needsReview).toBe('MOVED');
    // Re-cut from the new line, not kept on the old one.
    expect(closure.geometry.coordinates[0][0]).toBeGreaterThan(Math.min(...current.coordinates.map(([lon]) => lon)) + 0.0002);
    expect((await record()).deadEndReview).toBe('MOVED');
    const ends = await t.http().get(`/api/v1/assets/roads/${road.id}/ends`).set(reviewer).expect(200);
    expect(ends.body.deadEndReview).toBe('MOVED');
  });

  it('saving the closure and the dead end again clears the flags; reopening keeps the closure as history', async () => {
    await t
      .http()
      .patch(`/api/v1/assets/roads/${road.id}`)
      .set(admin)
      .send({ closure: { action: 'update', closureId, note: 'Checked on site' } })
      .expect(200);
    expect((await closures())[0].needsReview).toBeNull();
    const { deadEnd } = await record();
    await t.http().patch(`/api/v1/assets/roads/${road.id}`).set(admin).send({ deadEnd }).expect(200);
    expect((await record()).deadEndReview).toBeNull();
    await t
      .http()
      .patch(`/api/v1/assets/roads/${road.id}`)
      .set(admin)
      .send({ closure: { action: 'reopen', closureId, note: 'Cleared' } })
      .expect(200);
    expect(await closures()).toHaveLength(0);
  });
});
