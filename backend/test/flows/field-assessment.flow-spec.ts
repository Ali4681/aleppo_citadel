/**
 * Field assessment, end to end through the API (the fake models of test/support/fake-ai.ts stand in for the ONNX
 * files): sign-in → draft → photos (the building gate accepts a building and refuses a blank, a too-small and a
 * non-building image) → AI suggestion and heatmap → cost estimate → submit → reviewer rejects with a reason → the
 * engineer fixes and resubmits → the reviewer approves → the building carries the new values, and the change log has
 * every step.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTestApp, bearer, type TestApp } from '../support/app.js';
import { FAKE_MODEL_VERSION } from '../support/fake-ai.js';
import { testEmail } from '../../prisma/seed-test-users.js';

const PHOTOS = resolve(import.meta.dirname, '../fixtures/photos');
const photo = (name: string) => readFileSync(resolve(PHOTOS, name));

describe('flow: field assessment from draft to approved building', () => {
  let t: TestApp;
  let engineer: Record<string, string>, reviewer: Record<string, string>;
  let building: { id: string; damagePercent: number | null; levels: number | null };
  let assessmentId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const signIn = await t.login(testEmail('field_engineer'), process.env.TEST_USERS_PASSWORD!);
    expect(signIn.status).toBe(200);
    expect(signIn.body.passwordChangeRequired).toBe(false);
    engineer = bearer(signIn.body.accessToken);
    reviewer = bearer(await t.token('reviewer'));
    building = await t.prisma.building.findFirstOrThrow({
      where: { district: 'القلعة', deletedAt: null, footprintAreaSqm: { gt: 50 }, assessments: { none: {} } },
      orderBy: { id: 'asc' },
      select: { id: true, damagePercent: true, levels: true },
    });
  });
  afterAll(async () => t?.close());

  it('creates a draft for a building in the engineer’s neighbourhood', async () => {
    const response = await t
      .http()
      .post('/api/v1/assessments')
      .set(engineer)
      .send({ entityType: 'building', entityId: building.id, changes: { damagePercent: 40, levels: 2, damageNotes: 'flow test' } });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.status).toBe('DRAFT');
    assessmentId = response.body.id;
  });

  it('the building gate refuses images that are not a building, and logs each refusal', async () => {
    const before = await t.prisma.photoGateRejection.count();
    for (const name of ['blank-white.jpg', 'too-small.jpg', 'sky-not-building.jpg']) {
      const response = await t.http().post(`/api/v1/assessments/${assessmentId}/photos`).set(engineer).attach('photo', photo(name), name);
      expect(response.status, name).toBe(422);
      expect(response.body.code).toBe('NOT_A_BUILDING');
    }
    expect(await t.prisma.photoGateRejection.count()).toBe(before + 3);
    expect(await t.prisma.assessmentPhoto.count({ where: { assessmentId } })).toBe(0);
  });

  it('accepts building photos, classifies them and returns a confident suggestion with a heatmap', async () => {
    let last:
      | { photo: { heatmapUrl: string | null; url: string; ai: { label: string; modelVersion: string } | null }; suggestion: Record<string, unknown> }
      | undefined;
    for (const name of ['building-severe-1.jpg', 'building-partial-1.jpg']) {
      const response = await t.http().post(`/api/v1/assessments/${assessmentId}/photos`).set(engineer).attach('photo', photo(name), name);
      expect(response.status, `${name} ${JSON.stringify(response.body)}`).toBe(201);
      last = response.body;
    }
    expect(last!.photo.ai).toMatchObject({ label: 'severe', modelVersion: FAKE_MODEL_VERSION });
    expect(last!.suggestion).toMatchObject({ label: 'severe', confident: true, photos: 2 });
    const image = await t.http().get(`/api/v1${last!.photo.url}`);
    expect(image.status).toBe(200);
    const heatmap = await t.http().get(`/api/v1${last!.photo.heatmapUrl}`);
    expect(heatmap.status).toBe(200);
    expect(heatmap.headers['content-type']).toMatch(/image\/png/);
  });

  it('shows a cost estimate for the draft, and previews it with the values on the phone', async () => {
    const live = await t.http().get(`/api/v1/assessments/${assessmentId}/estimate`).set(engineer).expect(200);
    expect(live.body.available ?? live.body.estimate?.available ?? true).toBe(true);
    const preview = await t.http().post(`/api/v1/assessments/${assessmentId}/estimate`).set(engineer).send({ damagePercent: 80, levels: 3 }).expect(200);
    const point = (body: Record<string, any>) => body.estimate?.point ?? body.point ?? body.estimate?.estimate?.point;
    expect(point(preview.body)).toBeGreaterThan(point(live.body));
  });

  it('submits; the reviewer must give a reason to reject; the engineer fixes and resubmits; the reviewer approves', async () => {
    await t.http().post(`/api/v1/assessments/${assessmentId}/submit`).set(engineer).expect(200);
    expect(
      (
        await t
          .http()
          .patch(`/api/v1/assessments/${assessmentId}`)
          .set(engineer)
          .send({ changes: { damagePercent: 50 } })
      ).status,
    ).toBe(409);
    const queue = await t.http().get('/api/v1/assessments?status=SUBMITTED&limit=100').set(reviewer).expect(200);
    expect(queue.body.data.map((row: { id: string }) => row.id)).toContain(assessmentId);
    expect((await t.http().post(`/api/v1/assessments/${assessmentId}/reject`).set(reviewer).send({})).status).toBe(400);
    const rejected = await t
      .http()
      .post(`/api/v1/assessments/${assessmentId}/reject`)
      .set(reviewer)
      .send({ reason: 'The photos do not show the east wall.' })
      .expect(200);
    expect(rejected.body.status).toBe('REJECTED');
    const mine = await t.http().get(`/api/v1/assessments/${assessmentId}`).set(engineer).expect(200);
    expect(JSON.stringify(mine.body)).toContain('east wall');
    await t
      .http()
      .patch(`/api/v1/assessments/${assessmentId}`)
      .set(engineer)
      .send({ changes: { damagePercent: 60, levels: 2 } })
      .expect(200);
    await t.http().post(`/api/v1/assessments/${assessmentId}/submit`).set(engineer).expect(200);
    const approved = await t.http().post(`/api/v1/assessments/${assessmentId}/approve`).set(reviewer).expect(200);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('the building now has the approved values, and the change log has every step', async () => {
    const after = await t.prisma.building.findUniqueOrThrow({ where: { id: building.id } });
    expect(after.damagePercent).toBe(60);
    expect(after.levels).toBe(2);
    const actions = (
      await t.prisma.auditEvent.findMany({ where: { OR: [{ entityId: assessmentId }, { buildingId: building.id }] }, orderBy: { createdAt: 'asc' } })
    ).map((row) => `${row.entityType}:${row.action}`);
    for (const step of ['SUBMIT', 'REJECT', 'APPROVE'])
      expect(
        actions.some((action) => action.endsWith(`:${step}`)),
        `${step} in ${actions.join(', ')}`,
      ).toBe(true);
    expect(actions.filter((action) => action.endsWith(':SUBMIT')).length).toBe(2);
    const approval = await t.prisma.auditEvent.findFirstOrThrow({ where: { buildingId: building.id, action: 'APPROVE' } });
    expect((approval.after as Record<string, unknown>).damagePercent).toBe(60);
    expect((approval.after as Record<string, unknown>).assessmentId).toBe(assessmentId);
    expect(approval.actorRole).toBe('reviewer');
    // The approved building is visible to the reviewer with the new damage.
    const record = await t.http().get(`/api/v1/assets/buildings/${building.id}`).set(reviewer).expect(200);
    expect(record.body.damagePercent).toBe(60);
  });
});
