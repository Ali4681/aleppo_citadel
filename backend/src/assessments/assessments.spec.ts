import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from '../access/access.js';
import { SYSTEM_ROLES, type Permission } from '../access/catalog.js';
import { AssetsService } from '../assets/assets.service.js';
import { RejectAssessmentDto } from './assessments.dto.js';
import { AssessmentsService } from './assessments.service.js';
import type { AssessmentPhotosService } from './assessment-photos.service.js';
import type { PhotoStorageService } from '../ai/photo-storage.service.js';
import type { PriorityService } from '../priority/priority.service.js';
import { EstimateService } from '../estimate/estimate.service.js';

type Rec = Record<string, unknown> & { id: string };
const actor = (role: string, id: string, extra: Partial<Actor> = {}): Actor => {
  const permissions = SYSTEM_ROLES.find((r) => r.key === role)!.permissions as Permission[];
  return { id, email: `${id}@aleppo.local`, name: id, roles: [{ id: role, key: role, nameAr: '', nameEn: '', landing: 'dashboard' }], permissions, allAreas: permissions.includes('areas.all'), districts: [], mustChangePassword: false, landing: 'dashboard', ...extra };
};
const engineer = actor('field_engineer', 'eng', { districts: ['القلعة'] });
const otherEngineer = actor('field_engineer', 'eng2', { districts: ['القلعة'] });
const reviewer = actor('reviewer', 'rev');
const square = { type: 'Polygon', coordinates: [[[37.16, 36.199], [37.161, 36.199], [37.161, 36.2], [37.16, 36.2], [37.16, 36.199]]] };

/** A small in-memory store with the Prisma calls the workflow makes. */
function store() {
  const buildings: Rec[] = [
    { id: '11111111-1111-4111-8111-111111111111', district: 'القلعة', damagePercent: null, condition: 'UNKNOWN', status: 'UNKNOWN', deletedAt: null, geometry: square },
    { id: '22222222-2222-4222-8222-222222222222', district: 'حي الكلاسة', damagePercent: 10, condition: 'GOOD', status: 'ACTIVE', deletedAt: null, geometry: square },
  ];
  const assessments: Rec[] = [];
  const audit: Rec[] = [];
  let next = 1;
  const matches = (row: Rec, where: Record<string, unknown> = {}): boolean => Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return (value as Record<string, unknown>[]).every((part): boolean => matches(row, part));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const op = value as Record<string, unknown>;
      if ('not' in op) return row[key] !== op.not;
      if ('in' in op) return (op.in as unknown[]).includes(row[key]);
    }
    return row[key] === value;
  });
  const table = (rows: Rec[]) => ({
    findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => matches(row, where)) ?? null,
    findUnique: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) => rows.filter((row) => matches(row, where)),
    count: async ({ where }: { where?: Record<string, unknown> } = {}) => rows.filter((row) => matches(row, where)).length,
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`, status: 'DRAFT', ...data } as Rec; rows.push(row); return row; },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => { const row = rows.find((candidate) => candidate.id === where.id)!; Object.assign(row, data); return row; },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => { const hits = rows.filter((row) => matches(row, where)); hits.forEach((row) => Object.assign(row, data)); return { count: hits.length }; },
    delete: async ({ where }: { where: { id: string } }) => { rows.splice(rows.findIndex((row) => row.id === where.id), 1); },
    groupBy: async ({ where }: { where: Record<string, unknown> }) => Object.entries(rows.filter((row) => matches(row, where)).reduce((acc: Record<string, number>, row) => ({ ...acc, [String(row.status)]: (acc[String(row.status)] ?? 0) + 1 }), {})).map(([status, count]) => ({ status, _count: { _all: count } })),
  });
  const prisma: Record<string, unknown> = { building: table(buildings), assessment: table(assessments), assessmentPhoto: table([]), auditEvent: table(audit), setting: table([]) };
  prisma.$transaction = async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma);
  const priority = { refreshBuildings: vi.fn(async () => false), schedule: vi.fn() } as unknown as PriorityService;
  const photos = { recompute: vi.fn(), list: async () => [] } as unknown as AssessmentPhotosService;
  const storage = { removeAssessment: vi.fn() } as unknown as PhotoStorageService;
  const service = new AssessmentsService(prisma as unknown as PrismaService, new AssetsService(prisma as unknown as PrismaService, priority), priority, photos, storage, new EstimateService(prisma as unknown as PrismaService));
  return { service, buildings, assessments, audit };
}
const request = (who: Actor) => ({ actor: who.email, actorId: who.id, actorRole: who.roles[0].key });

describe('assessment workflow', () => {
  it('runs draft → submitted → rejected (with reason) → resubmitted → approved, and applies the changes only on approval', async () => {
    const { service, buildings, audit } = store();
    const target = buildings[0];
    const draft = await service.create({ entityType: 'building', entityId: target.id, changes: { damagePercent: 45, condition: 'POOR', damageNotes: 'Cracks', inspectionDate: '2026-11-28' } }, engineer, request(engineer));
    expect(draft.status).toBe('DRAFT');
    expect(target.damagePercent).toBeNull();

    const submitted = await service.submit(draft.id, engineer, request(engineer));
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.baseline).toEqual({ damagePercent: null, condition: 'UNKNOWN', damageNotes: null, inspectionDate: null });
    expect(target.damagePercent).toBeNull();
    await expect(service.update(draft.id, { changes: { damagePercent: 50 } }, engineer, request(engineer))).rejects.toBeInstanceOf(ConflictException);

    const rejected = await service.reject(draft.id, { reason: 'Add a photo of the east wall.' }, reviewer, request(reviewer));
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Add a photo of the east wall.', reviewerId: 'rev' });

    const resubmitted = await service.update(draft.id, { changes: { damagePercent: 50, photos: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] }, submit: true }, engineer, request(engineer));
    expect(resubmitted).toMatchObject({ status: 'SUBMITTED', rejectionReason: null });

    const approved = await service.approve(draft.id, reviewer, request(reviewer));
    expect(approved.status).toBe('APPROVED');
    expect(target.damagePercent).toBe(50);
    expect(target.photos).toHaveLength(1);
    expect(audit.map((entry) => `${entry.action}:${entry.actorRole}`)).toEqual(['SUBMIT:field_engineer', 'REJECT:reviewer', 'SUBMIT:field_engineer', 'APPROVE:reviewer']);
    expect(JSON.stringify(audit[2].after)).toContain('"photos":1');
  });

  it('requires a reason to reject', async () => {
    const errors = await validate(plainToInstance(RejectAssessmentDto, { reason: '  ' }));
    expect(errors).toHaveLength(1);
  });

  it('keeps field engineers inside their neighbourhoods and their assessment fields', async () => {
    const { service, buildings } = store();
    await expect(service.create({ entityType: 'building', entityId: buildings[1].id, changes: { damagePercent: 5 } }, engineer, request(engineer))).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: { repairCost: 5 } as never }, engineer, request(engineer))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create({ entityType: 'road', entityId: buildings[0].id, changes: { damagePercent: 5 } }, engineer, request(engineer))).rejects.toThrow();
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: {} }, engineer, request(engineer))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: { geometry: { type: 'Point', coordinates: [37, 36] } } }, engineer, request(engineer))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets authors edit only their own drafts or rejected items, and nobody review their own', async () => {
    const { service, buildings } = store();
    const draft = await service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 20 } }, engineer, request(engineer));
    await expect(service.update(draft.id, { changes: { damagePercent: 30 } }, otherEngineer, request(otherEngineer))).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.discard(draft.id, otherEngineer)).rejects.toBeInstanceOf(NotFoundException);
    await service.submit(draft.id, engineer, request(engineer));
    const selfReviewer = { ...engineer, permissions: [...engineer.permissions, 'assessments.approve' as Permission] };
    await expect(service.approve(draft.id, selfReviewer, request(selfReviewer))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('makes offline retries idempotent by clientId and stores the GPS fix without applying it', async () => {
    const { service, buildings, assessments } = store();
    const clientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const location = { latitude: 36.199, longitude: 37.16, accuracy: 8, capturedAt: '2026-12-05T09:00:00.000Z' };
    const first = await service.create({ entityType: 'building', entityId: buildings[0].id, clientId, location, changes: { inspectionDate: '2026-12-05' } }, engineer, request(engineer));
    const again = await service.create({ entityType: 'building', entityId: buildings[0].id, clientId, location, changes: { damagePercent: 30 }, submit: true }, engineer, request(engineer));
    expect(again.id).toBe(first.id);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({ status: 'SUBMITTED', capturedLat: 36.199, capturedLng: 37.16, capturedAccuracy: 8 });
    expect(buildings[0].geometry).toEqual(square);
    const replay = await service.create({ entityType: 'building', entityId: buildings[0].id, clientId, changes: { damagePercent: 99 }, submit: true }, engineer, request(engineer));
    expect(replay.status).toBe('SUBMITTED');
    expect((assessments[0].changes as Record<string, unknown>).damagePercent).toBe(30);
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, clientId, changes: { damagePercent: 5 } }, otherEngineer, request(otherEngineer))).rejects.toBeInstanceOf(ConflictException);
  });

  it('recomputes the override flag when the engineer changes the damage after an AI suggestion', async () => {
    const { service, buildings, assessments } = store();
    const draft = await service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 75 } }, engineer, request(engineer));
    assessments[0].aiLabel = 'severe';
    assessments[0].aiConfident = true;
    await service.update(draft.id, { changes: { damagePercent: 25 } }, engineer, request(engineer));
    expect(assessments[0].aiOverridden).toBe(true);
    await service.update(draft.id, { changes: { damagePercent: 80 } }, engineer, request(engineer));
    expect(assessments[0].aiOverridden).toBe(false);
    // A suggestion below the confidence threshold pre-selected nothing, so there is nothing to override.
    assessments[0].aiConfident = false;
    await service.update(draft.id, { changes: { damagePercent: 25 } }, engineer, request(engineer));
    expect(assessments[0].aiOverridden).toBeNull();
  });

  it('allows one assessment waiting for review per record', async () => {
    const { service, buildings } = store();
    await service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 20 }, submit: true }, engineer, request(engineer));
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 30 }, submit: true }, otherEngineer, request(otherEngineer))).rejects.toBeInstanceOf(ConflictException);
  });

  it('counts the review queue for approvers and the author\'s own tabs', async () => {
    const { service, buildings } = store();
    await service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 20 }, submit: true }, engineer, request(engineer));
    expect(await service.counts(reviewer)).toMatchObject({ pending: 1 });
    expect(await service.counts(engineer)).toEqual({ pending: 0, mine: { DRAFT: 0, SUBMITTED: 1, APPROVED: 0, REJECTED: 0 } });
  });
});

describe('repair-cost estimate on assessments', () => {
  it('stores an estimate with each save before submission, never puts it in the changes, and approval leaves repairCost alone', async () => {
    const { service, buildings } = store();
    const target = Object.assign(buildings[0], { use: 'RESIDENTIAL', heritageProtected: false, levels: null, footprintAreaSqm: null, repairCost: null });
    const draft = await service.create({ entityType: 'building', entityId: target.id, changes: { damagePercent: 30 } }, engineer, request(engineer)) as Record<string, unknown> & { id: string };
    expect(draft.estimatedCost).toBeGreaterThan(0);
    expect((draft.estimate as { available: boolean }).available).toBe(true);
    expect((draft.estimateInputs as { floors: { assumed: boolean } }).floors.assumed).toBe(true);
    // The footprint area computed from the geometry is cached on the building.
    expect(Number(target.footprintAreaSqm)).toBeGreaterThan(9900);
    const first = Number(draft.estimatedCost);

    const updated = await service.update(draft.id, { changes: { damagePercent: 30, levels: 2 } }, engineer, request(engineer)) as Record<string, unknown>;
    expect(Number(updated.estimatedCost)).toBeCloseTo(first * 2, -1);
    expect(Object.keys(updated.changes as object)).not.toContain('estimatedCost');

    await service.submit(draft.id, engineer, request(engineer));
    await service.approve(draft.id, reviewer, request(reviewer));
    expect(target.repairCost).toBeNull();
    expect(target.levels).toBe(2);
  });

  it('previews the author\'s draft with the phone\'s values without saving, and shows the stored estimate to reviewers', async () => {
    const { service, buildings, assessments } = store();
    Object.assign(buildings[0], { use: 'COMMERCIAL', heritageProtected: true, levels: 2, footprintAreaSqm: 100 });
    const draft = await service.create({ entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 10 } }, engineer, request(engineer));
    const preview = await service.estimate(draft.id, { damagePercent: 100 }, engineer);
    expect(preview).toMatchObject({ live: true, available: true, estimate: { point: Math.round(100 * 2 * 300 * 1.1 * 1.6) } });
    expect(Number(assessments[0].estimatedCost)).toBe(Math.round(100 * 2 * 300 * 1.1 * 1.6 * 0.1));

    await expect(service.estimate(draft.id, {}, reviewer)).rejects.toBeInstanceOf(NotFoundException);
    await service.submit(draft.id, engineer, request(engineer));
    const stored = await service.estimate(draft.id, { damagePercent: 100 }, reviewer);
    expect(stored).toMatchObject({ live: false, available: true, estimate: { point: Math.round(100 * 2 * 300 * 1.1 * 1.6 * 0.1) } });
    await expect(service.estimate(draft.id, {}, otherEngineer)).rejects.toBeInstanceOf(NotFoundException);
  });
});
