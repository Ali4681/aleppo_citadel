import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { can, type Actor, type RequestActor } from '../access/access.js';
import { CoverageService, demandTowers } from './coverage.service.js';
import { presentTower } from './towers.service.js';
import type { CreateOperatorDto, OperatorQueryDto, UpdateOperatorDto } from './telecom.dto.js';

type OperatorRow = Prisma.TelecomOperatorGetPayload<object>;

/** Logos: PNG, JPEG or WebP (never SVG, which can carry scripts), at most 200 KB, checked by their first bytes. */
export const MAX_LOGO_BYTES = 200 * 1024;
const LOGO_TYPES: { type: string; matches: (bytes: Buffer) => boolean }[] = [
  { type: 'image/png', matches: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/jpeg', matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/webp', matches: (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];
export const logoTypeOf = (bytes: Buffer) => LOGO_TYPES.find((entry) => entry.matches(bytes))?.type ?? null;

/** An operator in the API's shape: the logo as a data URL (it is small and served from here only), without its bytes in the change log. */
export function presentOperator(row: OperatorRow, towers?: { total: number; active: number }) {
  return {
    id: row.id,
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    code: row.code,
    color: row.color,
    status: row.status,
    sortOrder: row.sortOrder,
    notes: row.notes,
    logo: row.logo && row.logoType ? `data:${row.logoType};base64,${Buffer.from(row.logo).toString('base64')}` : null,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
    ...(towers ? { towers } : {}),
  };
}
/** What the change log keeps of an operator (the logo only as "present" and its type). */
const audited = (row: OperatorRow) => ({
  id: row.id,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  code: row.code,
  color: row.color,
  status: row.status,
  sortOrder: row.sortOrder,
  notes: row.notes,
  logo: row.logo ? { type: row.logoType, bytes: row.logo.length } : null,
  deletedAt: row.deletedAt,
});

/**
 * Telecom operators (managed list; towers reference them by id). Everyone who may see towers reads the list (the map,
 * the filters, the dashboard); operators.manage adds, edits, deactivates, sets the logo and reassigns towers; deleting
 * and restoring also needs records.delete. Deleting is refused while towers (not deleted) use the operator: reassign
 * them first. Every change goes to the change log (entity type "operator"; reassigned towers also as "tower") and
 * starts a coverage recompute (a status change adds or removes the operator's coverage).
 */
@Injectable()
export class OperatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coverage: CoverageService,
  ) {}

  private demandManage(actor: Actor, remove = false) {
    demandTowers(actor);
    if (!can(actor, 'operators.manage') || (remove && !can(actor, 'records.delete')))
      throw new ForbiddenException({
        message: 'Your role does not allow this action.',
        code: 'FORBIDDEN',
        permission: remove ? 'records.delete' : 'operators.manage',
      });
  }

  private async audit(
    id: string,
    action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE',
    before: unknown,
    after: unknown,
    actor: RequestActor,
    tx: Prisma.TransactionClient,
    entityType = 'operator',
  ) {
    await tx.auditEvent.create({
      data: {
        action,
        entityType,
        entityId: id,
        before: before as Prisma.InputJsonValue | undefined,
        after: after as Prisma.InputJsonValue | undefined,
        actor: actor.actor,
        actorId: actor.actorId,
        actorRole: actor.actorRole,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      },
    });
  }

  /** Operators in their order, with tower counts (towers that are not deleted). Deleted ones only on request with records.delete. */
  async list(query: OperatorQueryDto, actor: Actor) {
    demandTowers(actor);
    const [rows, counts] = await Promise.all([
      this.prisma.telecomOperator.findMany({
        where: query.includeDeleted && can(actor, 'records.delete') ? {} : { deletedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      }),
      this.prisma.telecomTower.groupBy({ by: ['operatorId', 'status'], where: { deletedAt: null }, _count: { _all: true } }),
    ]);
    const towersOf = (id: string) => {
      const mine = counts.filter((row) => row.operatorId === id);
      return {
        total: mine.reduce((sum, row) => sum + row._count._all, 0),
        active: mine.filter((row) => row.status === 'ACTIVE').reduce((sum, row) => sum + row._count._all, 0),
      };
    };
    return { data: rows.map((row) => presentOperator(row, towersOf(row.id))) };
  }

  private async codeTaken(code: string, except?: string) {
    return Boolean(
      await this.prisma.telecomOperator.findFirst({
        where: { code: { equals: code, mode: 'insensitive' }, deletedAt: null, ...(except ? { id: { not: except } } : {}) },
        select: { id: true },
      }),
    );
  }

  private data(dto: UpdateOperatorDto) {
    return {
      ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn.trim() } : {}),
      ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr.trim() } : {}),
      ...(dto.code !== undefined ? { code: dto.code.trim().toUpperCase() } : {}),
      ...(dto.color !== undefined ? { color: dto.color } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
    };
  }
  private checkNames(data: ReturnType<OperatorsService['data']>) {
    for (const field of ['nameEn', 'nameAr'] as const)
      if (data[field] !== undefined && !data[field]) throw new BadRequestException({ message: 'The name is required.', code: 'OPERATOR_INVALID', field });
  }

  async create(dto: CreateOperatorDto, actor: Actor, request: RequestActor) {
    this.demandManage(actor);
    const data = this.data(dto);
    this.checkNames(data);
    if (await this.codeTaken(data.code!))
      throw new ConflictException({ message: 'Another operator has this code.', code: 'OPERATOR_CODE_TAKEN', field: 'code' });
    const sortOrder = dto.sortOrder ?? ((await this.prisma.telecomOperator.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1;
    const item = await this.prisma.$transaction(async (tx) => {
      const row = await tx.telecomOperator.create({
        data: {
          nameEn: data.nameEn!,
          nameAr: data.nameAr!,
          code: data.code!,
          color: data.color!,
          ...data,
          sortOrder,
          createdById: actor.id,
          createdBy: actor.email,
          updatedById: actor.id,
          updatedBy: actor.email,
        },
      });
      await this.audit(row.id, 'CREATE', undefined, audited(row), request, tx);
      return presentOperator(row, { total: 0, active: 0 });
    });
    return item;
  }

  async update(id: string, dto: UpdateOperatorDto, actor: Actor, request: RequestActor) {
    this.demandManage(actor);
    const data = this.data(dto);
    this.checkNames(data);
    if (data.code && (await this.codeTaken(data.code, id)))
      throw new ConflictException({ message: 'Another operator has this code.', code: 'OPERATOR_CODE_TAKEN', field: 'code' });
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomOperator.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new NotFoundException('Operator not found.');
      const row = await tx.telecomOperator.update({ where: { id }, data: { ...data, updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'UPDATE', audited(before), audited(row), request, tx);
      return { row, statusChanged: before.status !== row.status };
    });
    if (item.statusChanged) void this.coverage.refresh().catch(() => undefined);
    return presentOperator(item.row);
  }

  /** Sets (bytes) or removes (null) the logo. */
  async setLogo(id: string, file: { buffer: Buffer; size: number } | null, actor: Actor, request: RequestActor) {
    this.demandManage(actor);
    let type: string | null = null;
    if (file) {
      if (!file.size || file.size > MAX_LOGO_BYTES) throw new BadRequestException({ message: 'The logo must be at most 200 KB.', code: 'LOGO_TOO_LARGE' });
      type = logoTypeOf(file.buffer);
      if (!type) throw new BadRequestException({ message: 'The logo must be a PNG, JPEG or WebP image.', code: 'LOGO_TYPE' });
    }
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomOperator.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new NotFoundException('Operator not found.');
      const row = await tx.telecomOperator.update({
        where: { id },
        data: { logo: file ? new Uint8Array(file.buffer) : null, logoType: type, updatedById: actor.id, updatedBy: actor.email },
      });
      await this.audit(id, 'UPDATE', audited(before), audited(row), request, tx);
      return presentOperator(row);
    });
  }

  /** Moves every tower of this operator (deleted ones too, so a restore stays consistent) to another one that is not deleted. */
  async reassign(id: string, toOperatorId: string, actor: Actor, request: RequestActor) {
    this.demandManage(actor);
    if (id === toOperatorId) throw new BadRequestException({ message: 'Choose another operator.', code: 'OPERATOR_INVALID', field: 'toOperatorId' });
    const result = await this.prisma.$transaction(
      async (tx) => {
        const [from, to] = await Promise.all([
          tx.telecomOperator.findUnique({ where: { id } }),
          tx.telecomOperator.findFirst({ where: { id: toOperatorId, deletedAt: null } }),
        ]);
        if (!from) throw new NotFoundException('Operator not found.');
        if (!to) throw new BadRequestException({ message: 'The target operator does not exist.', code: 'OPERATOR_INVALID', field: 'toOperatorId' });
        const towers = await tx.telecomTower.findMany({ where: { operatorId: id } });
        for (const tower of towers) {
          const row = await tx.telecomTower.update({
            where: { id: tower.id },
            data: { operatorId: toOperatorId, updatedById: actor.id, updatedBy: actor.email },
          });
          await this.audit(tower.id, 'UPDATE', presentTower(tower), presentTower(row), request, tx, 'tower');
        }
        return { moved: towers.length, from: presentOperator(from), to: presentOperator(to) };
      },
      { timeout: 30_000 },
    );
    if (result.moved) void this.coverage.refresh().catch(() => undefined);
    return result;
  }

  async remove(id: string, actor: Actor, request: RequestActor) {
    this.demandManage(actor, true);
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomOperator.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new NotFoundException('Operator not found.');
      const used = await tx.telecomTower.count({ where: { operatorId: id, deletedAt: null } });
      if (used) throw new ConflictException({ message: `${used} tower(s) use this operator. Reassign them first.`, code: 'OPERATOR_IN_USE', towers: used });
      const row = await tx.telecomOperator.update({ where: { id }, data: { deletedAt: new Date(), updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'DELETE', audited(before), audited(row), request, tx);
      return presentOperator(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }

  async restore(id: string, actor: Actor, request: RequestActor) {
    this.demandManage(actor, true);
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomOperator.findFirst({ where: { id, deletedAt: { not: null } } });
      if (!before) throw new NotFoundException('Deleted operator not found.');
      if (await tx.telecomOperator.findFirst({ where: { code: { equals: before.code, mode: 'insensitive' }, deletedAt: null }, select: { id: true } }))
        throw new ConflictException({ message: 'Another operator has this code.', code: 'OPERATOR_CODE_TAKEN', field: 'code' });
      const row = await tx.telecomOperator.update({ where: { id }, data: { deletedAt: null, updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'RESTORE', audited(before), audited(row), request, tx);
      return presentOperator(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }
}
