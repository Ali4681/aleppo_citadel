import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { can, decidableBy, inScope, isSystemAdmin, type Actor, type RequestActor } from '../access/access.js';
import { ASSESSMENT_FIELDS, DATA_EDIT_FIELDS, type AssessableType, type AssessmentKindKey, type Permission } from '../access/catalog.js';
import { areaSqm, assertValidShape, lengthMetres } from './shape.js';
import { AssetsService, geometry, scoped, transformData, withoutHiddenNotes, type GeometryKind } from '../assets/assets.service.js';
import { PhotoStorageService } from '../ai/photo-storage.service.js';
import { overridden } from '../ai/damage-classes.js';
import { AssessmentPhotosService } from './assessment-photos.service.js';
import { EstimateService, estimateColumns, type EstimateColumns, presentEstimate, type EstimateBuilding } from '../estimate/estimate.service.js';
import {
  ApproveAssessmentDto,
  AssessmentChangesDto,
  AssessmentQueryDto,
  CapturedLocationDto,
  CreateAssessmentDto,
  RejectAssessmentDto,
  UpdateAssessmentDto,
} from './assessments.dto.js';
import type { EstimatePreviewDto } from '../estimate/estimate.dto.js';

type Delegate = { findFirst: (args: unknown) => Promise<Record<string, unknown> | null>; update: (args: unknown) => Promise<Record<string, unknown>> };
const GEOMETRY: Record<AssessableType, GeometryKind[]> = {
  building: ['Polygon', 'MultiPolygon'],
  road: ['LineString', 'MultiLineString'],
  networkNode: ['Point'],
  networkSegment: ['LineString', 'MultiLineString'],
};
const NOT_FOUND: Record<AssessableType, string> = {
  building: 'Building not found.',
  road: 'Road not found.',
  networkNode: 'Network node not found.',
  networkSegment: 'Network segment not found.',
};
/** The permission each kind needs: damage assessments are the field engineer's, data edits the data editor's. */
const KIND_PERMISSION: Record<AssessmentKindKey, Permission> = { DAMAGE: 'assessments.submit', DATA_EDIT: 'edits.submit' };
const kindOf = (value: unknown): AssessmentKindKey => (value === 'DATA_EDIT' ? 'DATA_EDIT' : 'DAMAGE');
/** A data edit the author can still change: one per record and author while it is open. */
const OPEN_EDIT = ['DRAFT', 'SUBMITTED', 'REJECTED'] as const;
const PEOPLE = { author: { select: { id: true, name: true, email: true } }, reviewer: { select: { id: true, name: true, email: true } } } as const;
/** The engineer's GPS fix as stored on the assessment. */
const captured = (location: CapturedLocationDto | undefined) =>
  location
    ? {
        capturedLat: location.latitude,
        capturedLng: location.longitude,
        capturedAccuracy: location.accuracy ?? null,
        capturedAt: new Date(location.capturedAt),
      }
    : {};

/**
 * Damage assessments: a field engineer proposes changes to a record in their neighbourhoods; the record itself is
 * not touched until a reviewer approves. draft → submitted → approved (applied to the record) or rejected (with a
 * reason; the author may then edit and resubmit). Each step is written to the change log with the actor's roles.
 */
@Injectable()
export class AssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly photos: AssessmentPhotosService,
    private readonly storage: PhotoStorageService,
    private readonly estimates: EstimateService,
  ) {}

  /** The repair-cost estimate columns for a building assessment (nothing for roads and network parts). */
  private async estimateFor(type: AssessableType, record: Record<string, unknown>, changes: Record<string, unknown>): Promise<Partial<EstimateColumns>> {
    if (type !== 'building') return {};
    return estimateColumns(await this.estimates.compute(record as unknown as EstimateBuilding, changes));
  }

  /** The stored row with its estimate in the API's shape. */
  private withEstimate<T extends Record<string, unknown>>(row: T) {
    return { ...row, estimate: presentEstimate(row as never) };
  }

  private model(type: AssessableType, tx: Prisma.TransactionClient = this.prisma): Delegate {
    return (type === 'building' ? tx.building : type === 'road' ? tx.road : type === 'networkNode' ? tx.networkNode : tx.networkSegment) as unknown as Delegate;
  }

  /** The record, if it exists and lies in the actor's neighbourhoods. */
  private async record(type: AssessableType, id: string, actor: Actor, tx?: Prisma.TransactionClient) {
    const item = await this.model(type, tx).findFirst({ where: { id, deletedAt: null } });
    if (!item || !inScope(actor, item.district as string | null)) throw new NotFoundException(NOT_FOUND[type]);
    return item;
  }

  /** 403 unless the actor holds the permission of this kind (a data editor cannot start a damage assessment, and back). */
  private demandKind(actor: Actor, kind: AssessmentKindKey) {
    if (!can(actor, KIND_PERMISSION[kind]))
      throw new ForbiddenException({
        message: kind === 'DATA_EDIT' ? 'Your role cannot propose data edits.' : 'Your role cannot submit damage assessments.',
        code: 'FORBIDDEN',
        permission: KIND_PERMISSION[kind],
      });
  }

  /**
   * Only the fields the kind and record type allow (the field-level allow-list), with a valid location. Every other
   * field is refused with 403 and the list of refused fields. A data edit's district must stay in the actor's areas,
   * and its shape must be a valid footprint or line.
   */
  private clean(type: AssessableType, changes: AssessmentChangesDto, kind: AssessmentKindKey, actor: Actor) {
    const allowed = kind === 'DATA_EDIT' ? DATA_EDIT_FIELDS[type] : ASSESSMENT_FIELDS[type];
    if (!allowed) throw new ForbiddenException({ message: 'Data edits apply to buildings and roads only.', code: 'EDIT_TYPE_FORBIDDEN', entityType: type });
    const values = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
    const refused = Object.keys(values).filter((key) => !allowed.includes(key));
    if (refused.length)
      throw new ForbiddenException({
        message: `${kind === 'DATA_EDIT' ? 'A data edit' : 'An assessment'} cannot change these fields: ${refused.join(', ')}.`,
        code: 'FIELD_FORBIDDEN',
        fields: refused,
      });
    if (!Object.keys(values).length) throw new BadRequestException('An assessment needs at least one change.');
    if (values.geometry) {
      const { shape } = geometry(values.geometry, GEOMETRY[type]);
      if (kind === 'DATA_EDIT') assertValidShape(type as 'building' | 'road', shape);
    }
    if (kind === 'DATA_EDIT' && 'district' in values && !inScope(actor, values.district as string | null))
      throw new ForbiddenException({ message: 'This neighbourhood is outside your assigned areas.', code: 'AREA_FORBIDDEN' });
    return JSON.parse(JSON.stringify(values)) as Record<string, unknown>;
  }

  /**
   * A road's proposed dead end must sit on an end that touches no other road (400 DEAD_END_CONNECTED). Checked when
   * the edit is saved and again on approval (another road may have been joined to it since). A line change alone does
   * not refuse the edit: on approval it flags a dead end that no longer fits (assets.followLine).
   */
  private async checkDeadEnd(type: AssessableType, record: Record<string, unknown>, changes: Record<string, unknown>) {
    if (type !== 'road' || !('deadEnd' in changes)) return;
    await this.assets.assertRoadDeadEnd(String(record.id), changes.geometry ?? record.geometry, changes.deadEnd as string);
  }

  /** A road closure change, checked and normalised against the road's line and its active closures (assets.prepareClosure). */
  private async withClosure(type: AssessableType, record: Record<string, unknown>, changes: Record<string, unknown>) {
    if (type !== 'road' || !changes.closure) return changes;
    const closure = await this.assets.prepareClosure(
      { id: String(record.id), geometry: record.geometry },
      changes.closure as Record<string, unknown>,
      changes.geometry ?? record.geometry,
    );
    return { ...changes, closure };
  }

  private async own(id: string, actor: Actor) {
    const assessment = await this.prisma.assessment.findUnique({ where: { id } });
    if (!assessment || assessment.authorId !== actor.id) throw new NotFoundException('Assessment not found.');
    return assessment;
  }

  /** Values of the changed fields as the record holds them now (shown next to the proposal). */
  private baseline(record: Record<string, unknown>, changes: Record<string, unknown>) {
    return JSON.parse(JSON.stringify(Object.fromEntries(Object.keys(changes).map((key) => [key, record[key] ?? null])))) as Prisma.InputJsonValue;
  }

  /**
   * Damage assessments: one waiting for review per record. Data edits: one waiting per record and author (several
   * editors may propose changes to the same record; the reviewer sees a conflict warning when the record moved on).
   */
  private async assertNoOpenAssessment(type: AssessableType, entityId: string, exceptId?: string, kind: AssessmentKindKey = 'DAMAGE', authorId?: string) {
    const open = await this.prisma.assessment.findFirst({
      where: {
        entityType: type,
        entityId,
        status: 'SUBMITTED',
        kind,
        ...(kind === 'DATA_EDIT' ? { authorId } : {}),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (open)
      throw new ConflictException({ message: 'This record already has an assessment waiting for review.', code: 'ASSESSMENT_PENDING', assessmentId: open.id });
  }

  async create(dto: CreateAssessmentDto, actor: Actor, request: RequestActor): Promise<Record<string, unknown> & { id: string; status: string }> {
    const kind = kindOf(dto.kind);
    this.demandKind(actor, kind);
    if (kind === 'DATA_EDIT') {
      if (!DATA_EDIT_FIELDS[dto.entityType])
        throw new ForbiddenException({ message: 'Data edits apply to buildings and roads only.', code: 'EDIT_TYPE_FORBIDDEN', entityType: dto.entityType });
      // One open edit per record and author: a second edit (the shape after the data, say) goes into the same draft.
      const open = await this.prisma.assessment.findFirst({
        where: { kind: 'DATA_EDIT', authorId: actor.id, entityType: dto.entityType, entityId: dto.entityId, status: { in: [...OPEN_EDIT] } },
        orderBy: { createdAt: 'desc' },
      });
      if (open?.status === 'SUBMITTED')
        throw new ConflictException({ message: 'Your edit of this record is waiting for review.', code: 'EDIT_PENDING', assessmentId: open.id });
      if (open) {
        // Checked alone first, so a forbidden field is refused before it is merged.
        this.clean(dto.entityType, dto.changes, kind, actor);
        const merged = { ...(open.changes as Record<string, unknown>), ...JSON.parse(JSON.stringify(dto.changes)) } as AssessmentChangesDto;
        return this.update(open.id, { changes: merged, submit: dto.submit }, actor, request);
      }
    }
    if (dto.clientId) {
      // An offline client retrying: continue that assessment instead of starting another.
      const existing = await this.prisma.assessment.findUnique({ where: { clientId: dto.clientId }, include: PEOPLE });
      if (existing) {
        if (existing.authorId !== actor.id || existing.entityId !== dto.entityId)
          throw new ConflictException({ message: 'This assessment id is already used.', code: 'CLIENT_ID_TAKEN' });
        if (existing.status === 'DRAFT' || existing.status === 'REJECTED')
          return this.update(existing.id, { changes: dto.changes, submit: dto.submit, location: dto.location }, actor, request);
        return this.withEstimate(existing);
      }
    }
    const record = await this.record(dto.entityType, dto.entityId, actor);
    const changes = await this.withClosure(dto.entityType, record, this.clean(dto.entityType, dto.changes, kind, actor));
    await this.checkDeadEnd(dto.entityType, record, changes);
    if (dto.submit) await this.assertNoOpenAssessment(dto.entityType, dto.entityId, undefined, kind, actor.id);
    const estimate = kind === 'DAMAGE' ? await this.estimateFor(dto.entityType, record, changes) : {};
    return this.prisma
      .$transaction(async (tx) => {
        const created = await tx.assessment.create({
          data: {
            kind,
            entityType: dto.entityType,
            entityId: dto.entityId,
            buildingId: dto.entityType === 'building' ? dto.entityId : null,
            district: (record.district as string | null) ?? null,
            changes: changes as Prisma.InputJsonValue,
            authorId: actor.id,
            clientId: dto.clientId ?? null,
            ...captured(dto.location),
            ...estimate,
            ...(dto.submit ? { status: 'SUBMITTED' as const, submittedAt: new Date(), baseline: this.baseline(record, changes) } : {}),
          },
          include: PEOPLE,
        });
        if (dto.submit)
          await this.assets.audit(
            dto.entityType,
            dto.entityId,
            'SUBMIT',
            this.baseline(record, changes),
            { assessmentId: created.id, kind, changes: summarize(changes) },
            request,
            tx,
          );
        return this.withEstimate(created);
      })
      .catch(async (error: unknown) => {
        // Two retries of the same offline assessment raced: the other one created it.
        if (dto.clientId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return this.create(dto, actor, request);
        throw error;
      });
  }

  /** The author edits their own draft or rejected assessment; a rejected one returns to draft until resubmitted. */
  async update(id: string, dto: UpdateAssessmentDto, actor: Actor, request: RequestActor) {
    const assessment = await this.own(id, actor);
    if (assessment.status !== 'DRAFT' && assessment.status !== 'REJECTED')
      throw new ConflictException({ message: 'Only drafts and rejected assessments can be edited.', code: 'ASSESSMENT_LOCKED' });
    const kind = kindOf(assessment.kind);
    this.demandKind(actor, kind);
    const type = assessment.entityType as AssessableType;
    const record = await this.record(type, assessment.entityId, actor);
    const changes = await this.withClosure(
      type,
      record,
      dto.changes ? this.clean(type, dto.changes, kind, actor) : (assessment.changes as Record<string, unknown>),
    );
    await this.checkDeadEnd(type, record, changes);
    if (dto.submit) await this.assertNoOpenAssessment(type, assessment.entityId, id, kind, actor.id);
    // Recomputed on every save before submission, with the settings in force now; a submitted estimate stays as it was.
    const estimate = kind === 'DAMAGE' ? await this.estimateFor(type, record, changes) : {};
    const updated = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.assessment.update({
        where: { id },
        data: {
          changes: changes as Prisma.InputJsonValue,
          district: (record.district as string | null) ?? null,
          ...captured(dto.location),
          ...(kind === 'DAMAGE' ? { aiOverridden: overridden(assessment.aiLabel, assessment.aiConfident, changes.damagePercent) } : {}),
          ...estimate,
          ...(dto.submit
            ? {
                status: 'SUBMITTED' as const,
                submittedAt: new Date(),
                baseline: this.baseline(record, changes),
                rejectionReason: null,
                reviewerId: null,
                reviewedAt: null,
              }
            : { status: 'DRAFT' as const }),
        },
        include: PEOPLE,
      });
      if (dto.submit)
        await this.assets.audit(
          type,
          assessment.entityId,
          'SUBMIT',
          this.baseline(record, changes),
          { assessmentId: id, kind, changes: summarize(changes), resubmitted: assessment.status === 'REJECTED' },
          request,
          tx,
        );
      return updated;
    });
    // Photos stored while the model was not loaded are classified now, so the reviewer sees the suggestion.
    if (kind === 'DAMAGE' && dto.submit && (await this.prisma.assessmentPhoto.count({ where: { assessmentId: id, aiLabel: null } }))) {
      await this.photos.recompute(id);
      return this.withEstimate(await this.prisma.assessment.findUniqueOrThrow({ where: { id }, include: PEOPLE }));
    }
    return this.withEstimate(updated);
  }

  submit(id: string, actor: Actor, request: RequestActor) {
    return this.update(id, { submit: true }, actor, request);
  }

  /** The author discards their own draft. Submitted and reviewed assessments stay for the record. */
  async discard(id: string, actor: Actor) {
    const assessment = await this.own(id, actor);
    this.demandKind(actor, kindOf(assessment.kind));
    if (assessment.status !== 'DRAFT') throw new ConflictException({ message: 'Only drafts can be discarded.', code: 'ASSESSMENT_LOCKED' });
    await this.prisma.assessment.delete({ where: { id } });
    await this.storage.removeAssessment(id);
    return { id, deleted: true };
  }

  private async reviewable(id: string, actor: Actor) {
    const assessment = await this.prisma.assessment.findUnique({ where: { id } });
    if (!assessment || !inScope(actor, assessment.district)) throw new NotFoundException('Assessment not found.');
    if (assessment.status !== 'SUBMITTED')
      throw new ConflictException({ message: 'This assessment is not waiting for review.', code: 'ASSESSMENT_NOT_SUBMITTED' });
    // Four eyes: someone else decides, even when one person holds both the proposing and the reviewing role. System
    // administrators can do everything, so they may decide their own requests too.
    if (assessment.authorId === actor.id && !isSystemAdmin(actor))
      throw new ForbiddenException({ message: 'You cannot review your own change request. Another reviewer has to decide.', code: 'OWN_ASSESSMENT' });
    return assessment;
  }

  /**
   * Applies the proposed changes to the record, in one transaction with the status change and the change log.
   */
  async approve(id: string, actor: Actor, request: RequestActor, dto: ApproveAssessmentDto = {}) {
    const assessment = await this.reviewable(id, actor);
    const kind = kindOf(assessment.kind);
    const type = assessment.entityType as AssessableType;
    const changes = assessment.changes as Record<string, unknown>;
    return this.prisma.$transaction(async (tx) => {
      const before = await this.model(type, tx).findFirst({ where: { id: assessment.entityId, deletedAt: null } });
      if (!before) throw new ConflictException({ message: 'The record was deleted after this assessment was submitted.', code: 'RECORD_GONE' });
      // A data edit whose record changed after it was submitted needs the reviewer to confirm (they saw the warning).
      const conflicts = kind === 'DATA_EDIT' ? conflictsOf(assessment.baseline, before) : [];
      if (conflicts.length && !dto.force)
        throw new ConflictException({
          message: 'The record changed after this edit was submitted. Check the differences, then approve anyway or reject.',
          code: 'BASELINE_CHANGED',
          fields: conflicts,
        });
      await this.checkDeadEnd(type, before, changes);
      // The stored footprint area and road length follow the approved shape (measured here, never taken from the client).
      const measured =
        changes.geometry && type === 'building'
          ? { footprintAreaSqm: Math.round(areaSqm(changes.geometry as never) * 100) / 100 }
          : changes.geometry && type === 'road'
            ? { lengthMeters: Math.round(lengthMetres(changes.geometry as never) * 100) / 100 }
            : {};
      // A closure change is not a road column: it is applied to the road's closures after the road's own fields.
      const { closure: proposedClosure, ...fields } = changes;
      // A dead end set by this edit resolves a flag left by an earlier line change.
      const deadEndSet = type === 'road' && 'deadEnd' in fields ? { deadEndReview: null } : {};
      const written = await this.model(type, tx).update({
        where: { id: assessment.entityId },
        data: transformData({ ...fields, ...measured, ...deadEndSet }, GEOMETRY[type]),
      });
      // A new line carries the road's closures and dead end with it (re-projected, or flagged for review).
      const line = type === 'road' && fields.geometry ? await this.assets.followLine(tx, before as never, written.geometry, 'deadEnd' in fields) : null;
      const updated = { ...written, ...line?.road } as Record<string, unknown> & { geometry: unknown };
      let after: Record<string, unknown> = line ? { ...updated, lineFollowed: line.followed } : updated;
      if (proposedClosure) {
        // Checked again now (after the line change): another closure may have been approved on the same part since.
        const closure = await this.assets.prepareClosure(
          { id: assessment.entityId, geometry: updated.geometry },
          proposedClosure as Record<string, unknown>,
          updated.geometry,
          tx,
        );
        const row = await this.assets.applyClosure(tx, { id: assessment.entityId, geometry: updated.geometry }, closure, assessment.authorId, actor.id);
        after = { ...after, closure: { ...closure, id: row.id, status: row.status } };
      }
      const reviewed = await tx.assessment.update({
        where: { id },
        data: { status: 'APPROVED', reviewerId: actor.id, reviewedAt: new Date() },
        include: PEOPLE,
      });
      await this.assets.audit(
        type,
        assessment.entityId,
        'APPROVE',
        before,
        {
          ...after,
          assessmentId: id,
          kind,
          authorId: assessment.authorId,
          reviewerId: actor.id,
          ...(conflicts.length ? { approvedDespiteConflicts: conflicts } : {}),
        },
        request,
        tx,
      );
      return reviewed;
    });
  }

  async reject(id: string, dto: RejectAssessmentDto, actor: Actor, request: RequestActor) {
    const assessment = await this.reviewable(id, actor);
    return this.prisma.$transaction(async (tx) => {
      const reviewed = await tx.assessment.update({
        where: { id },
        data: { status: 'REJECTED', reviewerId: actor.id, reviewedAt: new Date(), rejectionReason: dto.reason },
        include: PEOPLE,
      });
      await this.assets.audit(
        assessment.entityType as AssessableType,
        assessment.entityId,
        'REJECT',
        null,
        { assessmentId: id, kind: kindOf(assessment.kind), authorId: assessment.authorId, reason: dto.reason },
        request,
        tx,
      );
      return reviewed;
    });
  }

  /**
   * Reviewers (assessments.approve) see every assessment in their neighbourhoods except drafts; everyone else sees
   * only their own. Lists carry the photo count instead of the photos.
   */
  async list(query: AssessmentQueryDto, actor: Actor) {
    const mine = query.mine || !can(actor, 'assessments.approve');
    const base: Prisma.AssessmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(mine ? { authorId: actor.id } : { status: query.status && query.status !== 'DRAFT' ? query.status : { not: 'DRAFT' } }),
    };
    const where = (mine ? base : scoped(base as Record<string, unknown>, actor)) as Prisma.AssessmentWhereInput;
    const [rows, total] = await Promise.all([
      this.prisma.assessment.findMany({
        where,
        include: {
          ...PEOPLE,
          _count: { select: { photos: true } },
          building: { select: { id: true, name: true, nameAr: true, externalId: true, district: true, damagePercent: true } },
        },
        orderBy: [{ submittedAt: { sort: query.status === 'SUBMITTED' ? 'asc' : 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.assessment.count({ where }),
    ]);
    // Road edits carry their road's name and district for the queue (buildings come with the relation).
    const roadIds = rows.filter((row) => row.entityType === 'road').map((row) => row.entityId);
    const roads = new Map(
      roadIds.length
        ? (
            await this.prisma.road.findMany({
              where: { id: { in: roadIds } },
              select: { id: true, name: true, nameAr: true, externalId: true, district: true },
            })
          ).map((road) => [road.id, road] as const)
        : [],
    );
    return {
      data: rows.map((row) => ({
        ...row,
        changes: summarize(row.changes as Record<string, unknown>),
        ...(row.entityType === 'road' ? { road: roads.get(row.entityId) ?? null } : {}),
      })),
      meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
    };
  }

  async get(id: string, actor: Actor) {
    const assessment = await this.prisma.assessment.findUnique({ where: { id }, include: PEOPLE });
    const visible =
      assessment &&
      (assessment.authorId === actor.id || (can(actor, 'assessments.approve') && assessment.status !== 'DRAFT' && inScope(actor, assessment.district)));
    if (!visible) throw new NotFoundException('Assessment not found.');
    const record = await this.model(assessment.entityType as AssessableType).findFirst({ where: { id: assessment.entityId } });
    // Fields whose value changed on the record since submission (shown to the reviewer as a warning).
    const conflicts = assessment.status === 'SUBMITTED' && record ? conflictsOf(assessment.baseline, record) : [];
    return {
      ...this.withEstimate(assessment),
      record: record ? withoutHiddenNotes(record, actor) : null,
      conflicts,
      photos: await this.photos.list(id),
    };
  }

  /**
   * The estimate of an assessment: the stored one once submitted; for the author's draft or rejected assessment, computed
   * now with the given values (the phone's current damage and floors, before they are synced). Nothing is saved.
   */
  async estimate(id: string, dto: EstimatePreviewDto, actor: Actor) {
    const assessment = await this.prisma.assessment.findUnique({ where: { id } });
    const mine = assessment?.authorId === actor.id;
    const visible =
      assessment &&
      (mine || ((can(actor, 'assessments.approve') || can(actor, 'costs.edit')) && assessment.status !== 'DRAFT' && inScope(actor, assessment.district)));
    if (!visible) throw new NotFoundException('Assessment not found.');
    if (assessment.entityType !== 'building')
      throw new BadRequestException({ message: 'Only building assessments have a repair-cost estimate.', code: 'NO_ESTIMATE' });
    const editable = mine && (assessment.status === 'DRAFT' || assessment.status === 'REJECTED');
    if (!editable) return { assessmentId: id, status: assessment.status, live: false, ...(presentEstimate(assessment) ?? { available: false, missing: [] }) };
    const record = await this.record('building', assessment.entityId, actor);
    const changes = {
      ...(assessment.changes as Record<string, unknown>),
      ...Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined)),
    };
    return { assessmentId: id, status: assessment.status, live: true, ...(await this.estimates.compute(record as unknown as EstimateBuilding, changes)) };
  }

  /** Counters for the sidebar badge and the "My submissions" tabs. */
  async counts(actor: Actor, kind?: AssessmentKindKey) {
    const only = kind ? { kind } : {};
    const [pending, mine] = await Promise.all([
      can(actor, 'assessments.approve')
        ? this.prisma.assessment.count({ where: scoped({ status: 'SUBMITTED', ...only, ...decidableBy(actor) }, actor) as Prisma.AssessmentWhereInput })
        : Promise.resolve(0),
      this.prisma.assessment.groupBy({ by: ['status'], where: { authorId: actor.id, ...only }, _count: { _all: true } }),
    ]);
    return {
      pending,
      mine: Object.fromEntries(
        ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'].map((status) => [status, mine.find((row) => row.status === status)?._count._all ?? 0]),
      ),
    };
  }
}

/** JSON-normalised value (Decimal, Date and nested geometry compare by their JSON form). */
const normal = (value: unknown) => JSON.stringify(JSON.parse(JSON.stringify(value ?? null)));

/** Fields of the baseline (the record's values at submission) that the record no longer holds. */
export function conflictsOf(baseline: unknown, record: Record<string, unknown>) {
  if (!baseline || typeof baseline !== 'object') return [];
  return Object.entries(baseline as Record<string, unknown>)
    .filter(([key, value]) => normal(value) !== normal(record[key]))
    .map(([key]) => key);
}

/** The change set without photo data (lists and the change log keep the count, not megabytes of images). */
function summarize(changes: Record<string, unknown>) {
  if (!Array.isArray(changes.photos)) return changes;
  return { ...changes, photos: (changes.photos as unknown[]).length };
}
