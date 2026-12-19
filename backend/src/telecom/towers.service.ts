import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { can, districtWhere, inScope, type Actor, type RequestActor } from '../access/access.js';
import { locateDistrict } from './locate.js';
import { CoverageService, demandTowers } from './coverage.service.js';
import type { CreateTowerDto, TowerQueryDto, UpdateTowerDto } from './telecom.dto.js';

type TowerRow = Prisma.TelecomTowerGetPayload<object>;

/** A tower in the API's shape (numbers, not decimals). */
export function presentTower(row: TowerRow) {
  return {
    id: row.id,
    name: row.name,
    nameAr: row.nameAr,
    operatorId: row.operatorId,
    status: row.status,
    longitude: Number(row.longitude),
    latitude: Number(row.latitude),
    groundElevationM: row.groundElevationM == null ? null : Number(row.groundElevationM),
    antennaHeightM: Number(row.antennaHeightM),
    technologies: row.technologies as { technology: string; eirpDbm: number; bandMhz: number }[],
    sectors: row.sectors as { azimuthDeg: number; beamwidthDeg: number }[],
    district: row.district,
    notes: row.notes,
    source: row.source,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

/**
 * Telecom towers of every operator (telecom_operators, managed in the console). Reading needs towers.view and the telecommunications
 * network; adding, editing, moving and changing the status needs towers.edit; deleting and restoring also needs
 * records.delete. Every change is written to the change log (entity type "tower") and starts a coverage recompute.
 * Area scoping: a user limited to neighbourhoods only sees and changes towers in them.
 */
@Injectable()
export class TowersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coverage: CoverageService,
  ) {}

  private demandEdit(actor: Actor, remove = false) {
    demandTowers(actor);
    if (!can(actor, 'towers.edit') || (remove && !can(actor, 'records.delete')))
      throw new ForbiddenException({
        message: 'Your role does not allow this action.',
        code: 'FORBIDDEN',
        permission: remove ? 'records.delete' : 'towers.edit',
      });
  }

  private async audit(
    id: string,
    action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE',
    before: unknown,
    after: unknown,
    actor: RequestActor,
    tx: Prisma.TransactionClient,
  ) {
    await tx.auditEvent.create({
      data: {
        action,
        entityType: 'tower',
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

  /** The neighbourhood a point falls in: from the imported boundaries, else that of the nearest building (within 300 m). */
  private async locate(longitude: number, latitude: number) {
    return locateDistrict(this.prisma as never, longitude, latitude);
  }

  /** Towers matching the filters, with counts per operator id (of the filtered list). */
  async list(query: TowerQueryDto, actor: Actor) {
    demandTowers(actor);
    const where: Prisma.TelecomTowerWhereInput = {
      ...districtWhere(actor),
      ...(query.includeDeleted && can(actor, 'records.delete') ? {} : { deletedAt: null }),
      ...(query.operator?.length ? { operatorId: { in: query.operator } } : {}),
      ...(query.status?.length ? { status: { in: query.status } } : {}),
    };
    const rows = (await this.prisma.telecomTower.findMany({ where, orderBy: [{ operator: { sortOrder: 'asc' } }, { name: 'asc' }] })).map(presentTower);
    const data = query.technology?.length
      ? rows.filter((tower) => tower.technologies.some((entry) => query.technology!.includes(entry.technology as never)))
      : rows;
    const counts: Record<string, number> = {};
    for (const tower of data) counts[tower.operatorId] = (counts[tower.operatorId] ?? 0) + 1;
    return { data, counts, total: data.length };
  }

  async get(id: string, actor: Actor) {
    demandTowers(actor);
    const row = await this.prisma.telecomTower.findFirst({ where: { id, ...districtWhere(actor) } });
    if (!row || (row.deletedAt && !can(actor, 'records.delete'))) throw new NotFoundException('Tower not found.');
    return presentTower(row);
  }

  private validate(dto: Partial<CreateTowerDto>) {
    if (dto.technologies) {
      const seen = new Set(dto.technologies.map((entry) => entry.technology));
      if (seen.size !== dto.technologies.length)
        throw new BadRequestException({ message: 'Each technology may appear once.', code: 'TOWER_INVALID', field: 'technologies' });
    }
    if (dto.sectors && dto.sectors.length > 3)
      throw new BadRequestException({ message: 'A tower has at most three sectors.', code: 'TOWER_INVALID', field: 'sectors' });
  }

  /** A tower may be added to, or moved to, an operator that exists, is not deleted and is ACTIVE. */
  private async checkOperator(operatorId: string | undefined, current?: string) {
    if (operatorId === undefined || operatorId === current) return;
    const operator = await this.prisma.telecomOperator.findFirst({ where: { id: operatorId, deletedAt: null }, select: { status: true } });
    if (!operator || operator.status !== 'ACTIVE')
      throw new BadRequestException({ message: 'Choose an active operator.', code: 'TOWER_INVALID', field: 'operatorId' });
  }

  private data(dto: Partial<CreateTowerDto>) {
    const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
    return {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr?.trim() || null } : {}),
      ...(dto.operatorId !== undefined ? { operatorId: dto.operatorId } : {}),
      ...(dto.longitude !== undefined ? { longitude: round(dto.longitude, 8) } : {}),
      ...(dto.latitude !== undefined ? { latitude: round(dto.latitude, 8) } : {}),
      ...(dto.groundElevationM !== undefined ? { groundElevationM: dto.groundElevationM == null ? null : round(dto.groundElevationM, 2) } : {}),
      ...(dto.antennaHeightM !== undefined ? { antennaHeightM: round(dto.antennaHeightM, 2) } : {}),
      ...(dto.technologies !== undefined
        ? {
            technologies: dto.technologies.map((entry) => ({
              technology: entry.technology,
              eirpDbm: round(entry.eirpDbm, 1),
              bandMhz: round(entry.bandMhz, 1),
            })),
          }
        : {}),
      ...(dto.sectors !== undefined
        ? { sectors: dto.sectors.map((sector) => ({ azimuthDeg: round(sector.azimuthDeg % 360, 1), beamwidthDeg: round(sector.beamwidthDeg, 1) })) }
        : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
    };
  }

  /** A limited user may only place towers inside their neighbourhoods. */
  private async districtFor(dto: Partial<CreateTowerDto>, actor: Actor, current?: { longitude: number; latitude: number; district: string | null }) {
    const moved = dto.longitude !== undefined || dto.latitude !== undefined;
    let district = dto.district !== undefined ? dto.district?.trim() || null : (current?.district ?? null);
    if (dto.district === undefined && moved)
      district = (await this.locate(dto.longitude ?? current!.longitude, dto.latitude ?? current!.latitude)) ?? current?.district ?? null;
    if (!inScope(actor, district)) throw new ForbiddenException({ message: 'This place is outside your neighbourhoods.', code: 'OUT_OF_AREA' });
    return district;
  }

  async create(dto: CreateTowerDto, actor: Actor, request: RequestActor) {
    this.demandEdit(actor);
    this.validate(dto);
    await this.checkOperator(dto.operatorId);
    const district = await this.districtFor(dto, actor);
    const item = await this.prisma.$transaction(async (tx) => {
      const row = await tx.telecomTower.create({
        data: {
          ...this.data(dto),
          name: dto.name.trim(),
          operatorId: dto.operatorId,
          longitude: dto.longitude,
          latitude: dto.latitude,
          antennaHeightM: dto.antennaHeightM,
          technologies: this.data(dto).technologies!,
          sectors: this.data(dto).sectors!,
          district,
          source: 'manual',
          createdById: actor.id,
          createdBy: actor.email,
          updatedById: actor.id,
          updatedBy: actor.email,
        },
      });
      await this.audit(row.id, 'CREATE', undefined, presentTower(row), request, tx);
      return presentTower(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }

  async update(id: string, dto: UpdateTowerDto, actor: Actor, request: RequestActor) {
    this.demandEdit(actor);
    this.validate(dto);
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomTower.findFirst({ where: { id, deletedAt: null, ...districtWhere(actor) } });
      if (!before) throw new NotFoundException('Tower not found.');
      await this.checkOperator(dto.operatorId, before.operatorId);
      const district = await this.districtFor(dto, actor, {
        longitude: Number(before.longitude),
        latitude: Number(before.latitude),
        district: before.district,
      });
      const row = await tx.telecomTower.update({ where: { id }, data: { ...this.data(dto), district, updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'UPDATE', presentTower(before), presentTower(row), request, tx);
      return presentTower(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }

  async remove(id: string, actor: Actor, request: RequestActor) {
    this.demandEdit(actor, true);
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomTower.findFirst({ where: { id, deletedAt: null, ...districtWhere(actor) } });
      if (!before) throw new NotFoundException('Tower not found.');
      const row = await tx.telecomTower.update({ where: { id }, data: { deletedAt: new Date(), updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'DELETE', presentTower(before), presentTower(row), request, tx);
      return presentTower(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }

  async restore(id: string, actor: Actor, request: RequestActor) {
    this.demandEdit(actor, true);
    const item = await this.prisma.$transaction(async (tx) => {
      const before = await tx.telecomTower.findFirst({ where: { id, deletedAt: { not: null }, ...districtWhere(actor) } });
      if (!before) throw new NotFoundException('Deleted tower not found.');
      const row = await tx.telecomTower.update({ where: { id }, data: { deletedAt: null, updatedById: actor.id, updatedBy: actor.email } });
      await this.audit(id, 'RESTORE', presentTower(before), presentTower(row), request, tx);
      return presentTower(row);
    });
    void this.coverage.refresh().catch(() => undefined);
    return item;
  }

  /** Dashboard: towers per operator id and status (the actor's neighbourhoods). */
  async summary(actor: Actor) {
    const rows = await this.prisma.telecomTower.groupBy({
      by: ['operatorId', 'status'],
      where: { deletedAt: null, ...districtWhere(actor) },
      _count: { _all: true },
    });
    return Object.fromEntries(
      [...new Set(rows.map((row) => row.operatorId))].map((operator) => {
        const mine = rows.filter((row) => row.operatorId === operator);
        return [
          operator,
          { total: mine.reduce((sum, row) => sum + row._count._all, 0), byStatus: Object.fromEntries(mine.map((row) => [row.status, row._count._all])) },
        ];
      }),
    );
  }
}
