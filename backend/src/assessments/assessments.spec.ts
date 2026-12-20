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
import { EstimateService } from '../estimate/estimate.service.js';

type Rec = Record<string, unknown> & { id: string };
const actor = (role: string, id: string, extra: Partial<Actor> = {}): Actor => {
  const permissions = SYSTEM_ROLES.find((r) => r.key === role)!.permissions as Permission[];
  return {
    id,
    email: `${id}@aleppo.local`,
    name: id,
    roles: [{ id: role, key: role, nameAr: '', nameEn: '', landing: 'dashboard' }],
    permissions,
    allAreas: permissions.includes('areas.all'),
    districts: [],
    mustChangePassword: false,
    landing: 'dashboard',
    ...extra,
  };
};
const engineer = actor('field_engineer', 'eng', { districts: ['القلعة'] });
const otherEngineer = actor('field_engineer', 'eng2', { districts: ['القلعة'] });
const reviewer = actor('reviewer', 'rev');
const square = {
  type: 'Polygon',
  coordinates: [
    [
      [37.16, 36.199],
      [37.161, 36.199],
      [37.161, 36.2],
      [37.16, 36.2],
      [37.16, 36.199],
    ],
  ],
};

/** A small in-memory store with the Prisma calls the workflow makes. */
function store() {
  const buildings: Rec[] = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      district: 'القلعة',
      damagePercent: null,
      condition: 'UNKNOWN',
      status: 'UNKNOWN',
      deletedAt: null,
      geometry: square,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      district: 'حي الكلاسة',
      damagePercent: 10,
      condition: 'GOOD',
      status: 'ACTIVE',
      deletedAt: null,
      geometry: square,
    },
  ];
  const assessments: Rec[] = [];
  const audit: Rec[] = [];
  let next = 1;
  const matches = (row: Rec, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([key, value]) => {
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
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`, status: 'DRAFT', ...data } as Rec;
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((candidate) => candidate.id === where.id)!;
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hits = rows.filter((row) => matches(row, where));
      hits.forEach((row) => Object.assign(row, data));
      return { count: hits.length };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      rows.splice(
        rows.findIndex((row) => row.id === where.id),
        1,
      );
    },
    groupBy: async ({ where }: { where: Record<string, unknown> }) =>
      Object.entries(
        rows
          .filter((row) => matches(row, where))
          .reduce((acc: Record<string, number>, row) => ({ ...acc, [String(row.status)]: (acc[String(row.status)] ?? 0) + 1 }), {}),
      ).map(([status, count]) => ({ status, _count: { _all: count } })),
  });
  const prisma: Record<string, unknown> = {
    building: table(buildings),
    assessment: table(assessments),
    assessmentPhoto: table([]),
    auditEvent: table(audit),
    setting: table([]),
  };
  prisma.$transaction = async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma);
  const photos = { recompute: vi.fn(), list: async () => [] } as unknown as AssessmentPhotosService;
  const storage = { removeAssessment: vi.fn() } as unknown as PhotoStorageService;
  const service = new AssessmentsService(
    prisma as unknown as PrismaService,
    new AssetsService(prisma as unknown as PrismaService),
    photos,
    storage,
    new EstimateService(prisma as unknown as PrismaService),
  );
  return { service, buildings, assessments, audit };
}
const request = (who: Actor) => ({ actor: who.email, actorId: who.id, actorRole: who.roles[0].key });

describe('assessment workflow', () => {
  it('runs draft → submitted → rejected (with reason) → resubmitted → approved, and applies the changes only on approval', async () => {
    const { service, buildings, audit } = store();
    const target = buildings[0];
    const draft = await service.create(
      { entityType: 'building', entityId: target.id, changes: { damagePercent: 45, condition: 'POOR', damageNotes: 'Cracks', inspectionDate: '2026-11-28' } },
      engineer,
      request(engineer),
    );
    expect(draft.status).toBe('DRAFT');
    expect(target.damagePercent).toBeNull();

    const submitted = await service.submit(draft.id, engineer, request(engineer));
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.baseline).toEqual({ damagePercent: null, condition: 'UNKNOWN', damageNotes: null, inspectionDate: null });
    expect(target.damagePercent).toBeNull();
    await expect(service.update(draft.id, { changes: { damagePercent: 50 } }, engineer, request(engineer))).rejects.toBeInstanceOf(ConflictException);

    const rejected = await service.reject(draft.id, { reason: 'Add a photo of the east wall.' }, reviewer, request(reviewer));
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Add a photo of the east wall.', reviewerId: 'rev' });

    const resubmitted = await service.update(
      draft.id,
      { changes: { damagePercent: 50, photos: [{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] }, submit: true },
      engineer,
      request(engineer),
    );
    expect(resubmitted).toMatchObject({ status: 'SUBMITTED', rejectionReason: null });

    const approved = await service.approve(draft.id, reviewer, request(reviewer));
    expect(approved.status).toBe('APPROVED');
    expect(target.damagePercent).toBe(50);
    expect(target.photos).toHaveLength(1);
    expect(audit.map((entry) => `${entry.action}:${entry.actorRole}`)).toEqual([
      'SUBMIT:field_engineer',
      'REJECT:reviewer',
      'SUBMIT:field_engineer',
      'APPROVE:reviewer',
    ]);
    expect(JSON.stringify(audit[2].after)).toContain('"photos":1');
  });

  it('requires a reason to reject', async () => {
    const errors = await validate(plainToInstance(RejectAssessmentDto, { reason: '  ' }));
    expect(errors).toHaveLength(1);
  });

  it('keeps field engineers inside their neighbourhoods and their assessment fields', async () => {
    const { service, buildings } = store();
    await expect(
      service.create({ entityType: 'building', entityId: buildings[1].id, changes: { damagePercent: 5 } }, engineer, request(engineer)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.create({ entityType: 'building', entityId: buildings[0].id, changes: { repairCost: 5 } as never }, engineer, request(engineer)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.create({ entityType: 'road', entityId: buildings[0].id, changes: { damagePercent: 5 } }, engineer, request(engineer)),
    ).rejects.toThrow();
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: {} }, engineer, request(engineer))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.create(
        { entityType: 'building', entityId: buildings[0].id, changes: { geometry: { type: 'Point', coordinates: [37, 36] } } },
        engineer,
        request(engineer),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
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
    const first = await service.create(
      { entityType: 'building', entityId: buildings[0].id, clientId, location, changes: { inspectionDate: '2026-12-05' } },
      engineer,
      request(engineer),
    );
    const again = await service.create(
      { entityType: 'building', entityId: buildings[0].id, clientId, location, changes: { damagePercent: 30 }, submit: true },
      engineer,
      request(engineer),
    );
    expect(again.id).toBe(first.id);
    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({ status: 'SUBMITTED', capturedLat: 36.199, capturedLng: 37.16, capturedAccuracy: 8 });
    expect(buildings[0].geometry).toEqual(square);
    const replay = await service.create(
      { entityType: 'building', entityId: buildings[0].id, clientId, changes: { damagePercent: 99 }, submit: true },
      engineer,
      request(engineer),
    );
    expect(replay.status).toBe('SUBMITTED');
    expect((assessments[0].changes as Record<string, unknown>).damagePercent).toBe(30);
    await expect(
      service.create({ entityType: 'building', entityId: buildings[0].id, clientId, changes: { damagePercent: 5 } }, otherEngineer, request(otherEngineer)),
    ).rejects.toBeInstanceOf(ConflictException);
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
    await expect(
      service.create(
        { entityType: 'building', entityId: buildings[0].id, changes: { damagePercent: 30 }, submit: true },
        otherEngineer,
        request(otherEngineer),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("counts the review queue for approvers and the author's own tabs", async () => {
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
    const draft = (await service.create(
      { entityType: 'building', entityId: target.id, changes: { damagePercent: 30 } },
      engineer,
      request(engineer),
    )) as Record<string, unknown> & { id: string };
    expect(draft.estimatedCost).toBeGreaterThan(0);
    expect((draft.estimate as { available: boolean }).available).toBe(true);
    expect((draft.estimateInputs as { floors: { assumed: boolean } }).floors.assumed).toBe(true);
    // The footprint area computed from the geometry is cached on the building.
    expect(Number(target.footprintAreaSqm)).toBeGreaterThan(9900);
    const first = Number(draft.estimatedCost);

    const updated = (await service.update(draft.id, { changes: { damagePercent: 30, levels: 2 } }, engineer, request(engineer))) as Record<string, unknown>;
    expect(Number(updated.estimatedCost)).toBeCloseTo(first * 2, -1);
    expect(Object.keys(updated.changes as object)).not.toContain('estimatedCost');

    await service.submit(draft.id, engineer, request(engineer));
    await service.approve(draft.id, reviewer, request(reviewer));
    expect(target.repairCost).toBeNull();
    expect(target.levels).toBe(2);
  });

  it("previews the author's draft with the phone's values without saving, and shows the stored estimate to reviewers", async () => {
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

describe('data edits (data_editor)', () => {
  const editor = actor('data_editor', 'ed', { allAreas: true });
  const bigger = {
    type: 'Polygon',
    coordinates: [
      [
        [37.16, 36.199],
        [37.1612, 36.199],
        [37.1612, 36.2],
        [37.16, 36.2],
        [37.16, 36.199],
      ],
    ],
  };

  it('proposes data and a shape in one draft; the record changes only on approval, with the area measured on the server', async () => {
    const { service, buildings, audit } = store();
    const target = buildings[0];
    const first = await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: target.id, changes: { name: 'Khan', levels: 3 } },
      editor,
      request(editor),
    );
    expect(first).toMatchObject({ status: 'DRAFT', kind: 'DATA_EDIT' });
    // A second edit of the same record goes into the same draft.
    const second = await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: target.id, changes: { geometry: bigger as never } },
      editor,
      request(editor),
    );
    expect(second.id).toBe(first.id);
    expect(Object.keys(second.changes as object).sort()).toEqual(['geometry', 'levels', 'name']);
    await service.submit(first.id, editor, request(editor));
    expect(target.name).toBeUndefined();
    expect(target.geometry).toBe(square);
    // A further edit while it waits is refused.
    await expect(
      service.create({ kind: 'DATA_EDIT', entityType: 'building', entityId: target.id, changes: { name: 'X' } }, editor, request(editor)),
    ).rejects.toBeInstanceOf(ConflictException);
    await service.approve(first.id, reviewer, request(reviewer));
    expect(target).toMatchObject({ name: 'Khan', levels: 3, geometry: bigger });
    expect(Number(target.footprintAreaSqm)).toBeGreaterThan(1000);
    const approval = audit.find((entry) => entry.action === 'APPROVE')!;
    expect(approval.after).toMatchObject({ kind: 'DATA_EDIT', authorId: 'ed', reviewerId: 'rev' });
  });

  it('refuses every field outside the allow-list with 403 FIELD_FORBIDDEN', async () => {
    const { service, buildings } = store();
    for (const changes of [
      { damagePercent: 40 },
      { condition: 'POOR' },
      { damageNotes: 'x' },
      { repairCost: 100 },
      { heritageProtected: true },
      { status: 'ACTIVE' },
    ]) {
      const attempt = service.create(
        { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: changes as never },
        editor,
        request(editor),
      );
      await expect(attempt, JSON.stringify(changes)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(attempt).rejects.toMatchObject({ response: { code: 'FIELD_FORBIDDEN' } });
    }
  });

  it('refuses a damage assessment from a data editor, and a data edit from a field engineer', async () => {
    const { service, buildings } = store();
    await expect(service.create({ entityType: 'building', entityId: buildings[0].id, changes: { levels: 2 } }, editor, request(editor))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.create({ kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { name: 'x' } }, engineer, request(engineer)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.create({ kind: 'DATA_EDIT', entityType: 'networkNode', entityId: buildings[0].id, changes: { condition: 'POOR' } }, editor, request(editor)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a self-intersecting or tiny footprint, and a district outside the editor’s areas', async () => {
    const { service, buildings } = store();
    const bowtie = {
      type: 'Polygon',
      coordinates: [
        [
          [37.16, 36.199],
          [37.161, 36.2],
          [37.161, 36.199],
          [37.16, 36.2],
          [37.16, 36.199],
        ],
      ],
    };
    const tiny = {
      type: 'Polygon',
      coordinates: [
        [
          [37.16, 36.199],
          [37.16001, 36.199],
          [37.16001, 36.19901],
          [37.16, 36.199],
        ],
      ],
    };
    for (const geometry of [bowtie, tiny])
      await expect(
        service.create(
          { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { geometry: geometry as never } },
          editor,
          request(editor),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    const limited = actor('data_editor', 'ed2', { allAreas: false, districts: ['القلعة'] });
    await expect(
      service.create({ kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { district: 'حي الكلاسة' } }, limited, request(limited)),
    ).rejects.toMatchObject({ response: { code: 'AREA_FORBIDDEN' } });
    // A record outside the editor's areas does not exist for them.
    await expect(
      service.create({ kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[1].id, changes: { name: 'x' } }, limited, request(limited)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('warns about a record that changed after submission and approves only when the reviewer confirms', async () => {
    const { service, buildings } = store();
    const target = buildings[0];
    const edit = await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: target.id, changes: { name: 'Khan' }, submit: true },
      editor,
      request(editor),
    );
    target.name = 'Changed meanwhile';
    expect((await service.get(edit.id, reviewer)).conflicts).toEqual(['name']);
    await expect(service.approve(edit.id, reviewer, request(reviewer))).rejects.toMatchObject({ response: { code: 'BASELINE_CHANGED' } });
    await service.approve(edit.id, reviewer, request(reviewer), { force: true });
    expect(target.name).toBe('Khan');
  });

  it('never lets a non-admin author approve or reject their own edit, even holding both roles', async () => {
    const { service, buildings } = store();
    const both = actor('data_editor', 'both', { allAreas: true, permissions: ['buildings.view', 'edits.submit', 'assessments.approve'] });
    const edit = await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { name: 'Khan' }, submit: true },
      both,
      request(both),
    );
    await expect(service.approve(edit.id, both, request(both))).rejects.toMatchObject({ response: { code: 'OWN_ASSESSMENT' } });
    await expect(service.reject(edit.id, { reason: 'Mine' }, both, request(both))).rejects.toMatchObject({ response: { code: 'OWN_ASSESSMENT' } });
    // Another reviewer can.
    await service.reject(edit.id, { reason: 'Not this time' }, reviewer, request(reviewer));
  });

  it("leaves a non-admin reviewer's own requests out of their pending count, not an admin's", async () => {
    const { service, buildings, assessments } = store();
    const both = actor('data_editor', 'both', { allAreas: true, permissions: ['buildings.view', 'edits.submit', 'assessments.approve'] });
    const admin = actor('system_admin', 'adm');
    await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { name: 'Khan' }, submit: true },
      both,
      request(both),
    );
    expect(assessments.filter((row) => row.status === 'SUBMITTED')).toHaveLength(1);
    expect((await service.counts(both)).pending).toBe(0);
    expect((await service.counts(reviewer)).pending).toBe(1);
    await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[1].id, changes: { name: 'Hammam' }, submit: true },
      admin,
      request(admin),
    );
    expect((await service.counts(admin)).pending).toBe(2);
    expect((await service.counts(both)).pending).toBe(1);
  });

  it('lets a system administrator decide their own edit', async () => {
    const { service, buildings } = store();
    const admin = actor('system_admin', 'adm');
    const edit = await service.create(
      { kind: 'DATA_EDIT', entityType: 'building', entityId: buildings[0].id, changes: { name: 'Khan' }, submit: true },
      admin,
      request(admin),
    );
    await service.approve(edit.id, admin, request(admin));
    expect(buildings[0].name).toBe('Khan');
  });
});
