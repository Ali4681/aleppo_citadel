import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { areaScope, roleKeys, type Actor } from '../access/access.js';
import { nearAnyRoad, metersToDegrees, type RoadShape, type Shape } from './geo.js';
import {
  ahp, BUILDING_USES, CRITERIA, CR_LIMIT, DEFAULT_COMPARISONS, DEFAULT_USAGE, inconsistentPairs, isSaaty, MAJOR_ROAD_CLASSES, NEAR_ROAD_METERS, normalize,
  precisionAtK, rank, saw, type Criterion, type UsageTable, type Weights,
} from './priority.math.js';
import type { CreateEvaluationDto, PriorityConfigDto } from './priority.dto.js';

type Tx = Prisma.TransactionClient;
type Context = { ipAddress?: string; userAgent?: string };
export type ActiveConfig = { id: string | null; comparisons: number[]; weights: Weights; lambdaMax: number; consistencyRatio: number; usage: UsageTable; changedByEmail: string | null; changedByName: string | null; createdAt: Date | null };
export type JobStatus = { running: boolean; queued: boolean; reason: string | null; startedAt: Date | null; finishedAt: Date | null; scored: number | null; error: string | null };

const BUILDING_FIELDS = { id: true, use: true, damagePercent: true, heritageProtected: true, repairCost: true, costCurrency: true, geometry: true, minLongitude: true, minLatitude: true, maxLongitude: true, maxLatitude: true, deletedAt: true } satisfies Prisma.BuildingSelect;
type BuildingRow = Prisma.BuildingGetPayload<{ select: typeof BUILDING_FIELDS }>;
const SHOWN = { id: true, name: true, nameAr: true, externalId: true, district: true, use: true, damagePercent: true, heritageProtected: true, repairCost: true, costCurrency: true, minLongitude: true, minLatitude: true, maxLongitude: true, maxLatitude: true } satisfies Prisma.BuildingSelect;
type ShownBuilding = Prisma.BuildingGetPayload<{ select: typeof SHOWN }>;
type ScoreRow = Prisma.PriorityScoreGetPayload<{ include: { building: { select: typeof SHOWN } } }>;

/** Building fields whose change can change a score. */
export const PRIORITY_FIELDS = ['damagePercent', 'repairCost', 'costCurrency', 'heritageProtected', 'use', 'geometry'] as const;
/** Road fields whose change can change "near a main road" for many buildings at once. */
export const ROAD_PRIORITY_FIELDS = ['roadClass', 'geometry'] as const;

const bounds = (row: { minLongitude: unknown; minLatitude: unknown; maxLongitude: unknown; maxLatitude: unknown }) => ({ minLongitude: Number(row.minLongitude), minLatitude: Number(row.minLatitude), maxLongitude: Number(row.maxLongitude), maxLatitude: Number(row.maxLatitude) });

/**
 * Intervention priority: AHP weights (settings), the SAW score per building (priority_scores), and the evaluation
 * tool. Scores are stored so lists can sort by them; they are refreshed in the same transaction as the change that
 * affects them (an approval, a cost, heritage or use edit), and in a background batch for everything when the
 * weights, the usage table, the largest repair cost or a main road change. Only buildings with an approved damage
 * value are scored. Every read is limited to the actor's neighbourhoods.
 */
@Injectable()
export class PriorityService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PriorityService.name);
  private status: JobStatus = { running: false, queued: false, reason: null, startedAt: null, finishedAt: null, scored: null, error: null };
  private current: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Scores every eligible building once when the table is empty (first start after the migration). */
  async onApplicationBootstrap() {
    if (process.env.SKIP_PRIORITY_BACKFILL) return;
    const [scores, eligible] = await Promise.all([this.prisma.priorityScore.count(), this.prisma.building.count({ where: { deletedAt: null, damagePercent: { not: null } } })]);
    if (!scores && eligible) void this.schedule('backfill');
  }

  // ---- Settings ------------------------------------------------------------------------------------------------

  async activeConfig(tx: Tx = this.prisma): Promise<ActiveConfig> {
    const row = await tx.priorityConfig.findFirst({ orderBy: { createdAt: 'desc' }, include: { changedBy: { select: { name: true } } } });
    if (!row) {
      const computed = ahp(DEFAULT_COMPARISONS);
      return { id: null, comparisons: DEFAULT_COMPARISONS, weights: computed.weights, lambdaMax: computed.lambdaMax, consistencyRatio: computed.consistencyRatio, usage: DEFAULT_USAGE, changedByEmail: null, changedByName: null, createdAt: null };
    }
    return {
      id: row.id, comparisons: row.comparisons as number[], weights: row.weights as Weights, lambdaMax: row.lambdaMax, consistencyRatio: row.consistencyRatio,
      usage: { ...DEFAULT_USAGE, ...(row.usage as Partial<UsageTable>) }, changedByEmail: row.changedByEmail, changedByName: row.changedBy?.name ?? null, createdAt: row.createdAt,
    };
  }

  async history(limit = 20) {
    const rows = await this.prisma.priorityConfig.findMany({ orderBy: { createdAt: 'desc' }, take: limit, include: { changedBy: { select: { name: true } } } });
    return rows.map(({ changedBy, ...row }) => ({ ...row, changedByName: changedBy?.name ?? null }));
  }

  /**
   * Saves new comparisons (and usage values). Refused with 400 and the most inconsistent comparisons when CR ≥ 0.10.
   * Written to the change log; every score is then recomputed in the background.
   */
  async saveConfig(dto: PriorityConfigDto, actor: Actor, context: Context) {
    const invalid = dto.comparisons.map((value, index) => ({ value, index })).filter(({ value }) => !isSaaty(value));
    if (invalid.length) throw new BadRequestException({ message: 'Each comparison must be on the Saaty scale (1–9 or 1/2 … 1/9).', code: 'NOT_SAATY', cells: invalid.map(({ index }) => index) });
    const before = await this.activeConfig();
    const usage = { ...before.usage };
    for (const [key, value] of Object.entries(dto.usage ?? {})) {
      if (!(BUILDING_USES as readonly string[]).includes(key)) throw new BadRequestException({ message: `Unknown building use: ${key}.`, code: 'UNKNOWN_USE' });
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new BadRequestException({ message: `Usage importance for ${key} must be between 0 and 1.`, code: 'USAGE_RANGE' });
      usage[key as keyof UsageTable] = Math.round(value * 1000) / 1000;
    }
    const result = ahp(dto.comparisons);
    if (!result.consistent) {
      throw new BadRequestException({
        message: `The comparisons are not consistent enough (CR ${result.consistencyRatio.toFixed(3)}, must be below ${CR_LIMIT}).`, code: 'INCONSISTENT',
        consistencyRatio: result.consistencyRatio, weights: result.weights, pairs: inconsistentPairs(dto.comparisons),
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const created = await tx.priorityConfig.create({ data: { comparisons: dto.comparisons, weights: result.weights, lambdaMax: result.lambdaMax, consistencyRatio: result.consistencyRatio, usage, changedById: actor.id, changedByEmail: actor.email } });
      const snapshot = (config: Pick<ActiveConfig, 'comparisons' | 'weights' | 'consistencyRatio' | 'usage'>) => ({ comparisons: config.comparisons, weights: config.weights, consistencyRatio: config.consistencyRatio, usage: config.usage });
      await tx.auditEvent.create({ data: { action: 'UPDATE', entityType: 'priority_config', entityId: created.id, actor: actor.email, actorId: actor.id, actorRole: roleKeys(actor), ipAddress: context.ipAddress, userAgent: context.userAgent, before: snapshot(before) as Prisma.InputJsonValue, after: snapshot({ ...result, comparisons: dto.comparisons, usage }) as Prisma.InputJsonValue } });
    });
    void this.schedule('weights');
    return { config: await this.activeConfig(), job: this.jobStatus() };
  }

  // ---- Computing -----------------------------------------------------------------------------------------------

  private async defaultCurrency(tx: Tx) {
    const stored = await tx.setting.findUnique({ where: { key: 'general' } });
    return String((stored?.value as Record<string, unknown> | undefined)?.defaultCurrency ?? 'USD');
  }

  /** Costs in the default currency (no currency counts as the default); others count as unknown. */
  private costIn(row: { repairCost: unknown; costCurrency: string | null }, currency: string) {
    if (row.repairCost == null || (row.costCurrency ?? currency) !== currency) return null;
    return Number(row.repairCost);
  }

  /** The largest repair cost among scored buildings, the reference for cost efficiency (the same for every viewer). */
  private async maxCost(tx: Tx, currency: string) {
    const result = await tx.building.aggregate({ where: { deletedAt: null, damagePercent: { not: null }, repairCost: { not: null }, OR: [{ costCurrency: currency }, { costCurrency: null }] }, _max: { repairCost: true } });
    return result._max.repairCost == null ? null : Number(result._max.repairCost);
  }

  private majorRoads(tx: Tx, near?: ReturnType<typeof bounds>): Promise<RoadShape[]> {
    const margin = metersToDegrees(NEAR_ROAD_METERS) * 2;
    const box = near ? { maxLongitude: { gte: near.minLongitude - margin }, minLongitude: { lte: near.maxLongitude + margin }, maxLatitude: { gte: near.minLatitude - margin }, minLatitude: { lte: near.maxLatitude + margin } } : {};
    return tx.road.findMany({ where: { deletedAt: null, roadClass: { in: [...MAJOR_ROAD_CLASSES] }, ...box }, select: { geometry: true, minLongitude: true, minLatitude: true, maxLongitude: true, maxLatitude: true } })
      .then((roads) => roads.map((road) => ({ ...bounds(road), geometry: road.geometry as Shape })));
  }

  private scoreData(row: BuildingRow, nearMajorRoad: boolean, config: ActiveConfig, currency: string, maxCost: number | null) {
    const repairCost = this.costIn(row, currency);
    const values = normalize({ damagePercent: row.damagePercent, use: row.use, heritageProtected: row.heritageProtected, nearMajorRoad, repairCost }, config.usage, maxCost);
    if (!values) return null;
    const { score, contributions } = saw(values, config.weights);
    const points = Object.fromEntries(CRITERIA.map((criterion) => [`${criterion}Points`, contributions[criterion]])) as Record<`${Criterion}Points`, number>;
    return { score, ...values, ...points, nearMajorRoad, costKnown: repairCost != null && maxCost != null && maxCost > 0, maxCost, configId: config.id, computedAt: new Date() };
  }

  /**
   * Re-scores the given buildings inside the caller's transaction (deleted or unassessed ones lose their score).
   * Returns true when the caller must run schedule() after its transaction commits: the largest repair cost moved
   * (which changes every cost criterion), or a batch is running and may already have read the old values.
   */
  async refreshBuildings(ids: string[], tx: Tx): Promise<boolean> {
    if (!ids.length) return false;
    const [config, currency] = await Promise.all([this.activeConfig(tx), this.defaultCurrency(tx)]);
    const maxCost = await this.maxCost(tx, currency);
    const rows = await tx.building.findMany({ where: { id: { in: ids } }, select: BUILDING_FIELDS });
    for (const row of rows) {
      if (row.deletedAt || row.damagePercent == null) { await tx.priorityScore.deleteMany({ where: { buildingId: row.id } }); continue; }
      const box = bounds(row);
      const near = nearAnyRoad(row.geometry as Shape, box, await this.majorRoads(tx, box), NEAR_ROAD_METERS);
      const data = this.scoreData(row, near, config, currency, maxCost)!;
      await tx.priorityScore.upsert({ where: { buildingId: row.id }, create: { buildingId: row.id, ...data }, update: data });
    }
    const stale = await tx.priorityScore.count({ where: { buildingId: { notIn: ids }, OR: [{ maxCost: maxCost == null ? { not: null } : { not: maxCost } }, ...(maxCost == null ? [] : [{ maxCost: null }])] } });
    return stale > 0 || this.current !== null;
  }

  /** Runs the batch now, or once more after the running one ends. Never throws; the result is in jobStatus(). */
  schedule(reason: string) {
    if (this.current) { this.status.queued = true; this.status.reason = reason; return this.current; }
    this.current = (async () => {
      let next: string | null = reason;
      while (next) {
        this.status = { ...this.status, running: true, queued: false, reason: next, startedAt: new Date(), error: null };
        try { this.status.scored = await this.recomputeAll(); }
        catch (error) { this.status.error = error instanceof Error ? error.message : String(error); this.logger.error(`Priority batch failed: ${this.status.error}`); }
        this.status.finishedAt = new Date();
        next = this.status.queued ? this.status.reason : null;
      }
      this.status.running = false;
      this.current = null;
    })();
    return this.current;
  }

  jobStatus(): JobStatus { return { ...this.status }; }

  /** Every eligible building, from scratch (geometry included). Returns how many buildings have a score. */
  async recomputeAll(): Promise<number> {
    const [config, currency] = await Promise.all([this.activeConfig(), this.defaultCurrency(this.prisma)]);
    const [maxCost, roads, rows] = await Promise.all([
      this.maxCost(this.prisma, currency), this.majorRoads(this.prisma),
      this.prisma.building.findMany({ where: { deletedAt: null, damagePercent: { not: null } }, select: BUILDING_FIELDS }),
    ]);
    const data = rows.map((row) => ({ buildingId: row.id, ...this.scoreData(row, nearAnyRoad(row.geometry as Shape, bounds(row), roads, NEAR_ROAD_METERS), config, currency, maxCost)! }));
    await this.prisma.$transaction(async (tx) => {
      await tx.priorityScore.deleteMany({});
      for (let start = 0; start < data.length; start += 1000) await tx.priorityScore.createMany({ data: data.slice(start, start + 1000) });
    }, { timeout: 120_000 });
    return data.length;
  }

  // ---- Reading -------------------------------------------------------------------------------------------------

  private inArea(actor: Actor): Prisma.PriorityScoreWhereInput {
    const scope = areaScope(actor);
    return { building: { deletedAt: null, ...(scope ? { district: { in: scope } } : {}) } };
  }

  private present(row: ScoreRow) {
    const { building, ...score } = row;
    return {
      buildingId: row.buildingId, score: score.score,
      values: Object.fromEntries(CRITERIA.map((criterion) => [criterion, score[criterion]])) as Record<Criterion, number>,
      contributions: Object.fromEntries(CRITERIA.map((criterion) => [criterion, score[`${criterion}Points`]])) as Record<Criterion, number>,
      nearMajorRoad: score.nearMajorRoad, costKnown: score.costKnown, computedAt: score.computedAt,
      building: this.shown(building),
    };
  }

  private shown(building: ShownBuilding) {
    const box = bounds(building);
    return {
      id: building.id, name: building.name, nameAr: building.nameAr, externalId: building.externalId, district: building.district, use: building.use,
      damagePercent: building.damagePercent, heritageProtected: building.heritageProtected, repairCost: building.repairCost == null ? null : Number(building.repairCost), costCurrency: building.costCurrency,
      longitude: (box.minLongitude + box.maxLongitude) / 2, latitude: (box.minLatitude + box.maxLatitude) / 2,
    };
  }

  /** The ranking in the actor's neighbourhoods, highest first, with the weights it was computed with. */
  async list(actor: Actor, limit = 20, offset = 0) {
    const where = this.inArea(actor);
    const [rows, total, config, latest] = await Promise.all([
      this.prisma.priorityScore.findMany({ where, include: { building: { select: SHOWN } }, orderBy: [{ score: 'desc' }, { buildingId: 'asc' }], skip: offset, take: limit }),
      this.prisma.priorityScore.count({ where }),
      this.activeConfig(),
      this.prisma.priorityScore.aggregate({ where, _max: { computedAt: true } }),
    ]);
    return { data: rows.map((row, index) => ({ rank: offset + index + 1, ...this.present(row) })), total, weights: config.weights, consistencyRatio: config.consistencyRatio, computedAt: latest._max.computedAt, job: this.jobStatus() };
  }

  /** One building's score with its breakdown and rank, or `scored: false` when it has no approved damage value. */
  async forBuilding(id: string, actor: Actor) {
    const scope = areaScope(actor);
    const building = await this.prisma.building.findFirst({ where: { id, deletedAt: null, ...(scope ? { district: { in: scope } } : {}) }, select: SHOWN });
    if (!building) throw new NotFoundException('Building not found.');
    const [row, config] = await Promise.all([this.prisma.priorityScore.findUnique({ where: { buildingId: id }, include: { building: { select: SHOWN } } }), this.activeConfig()]);
    if (!row) return { scored: false as const, building: this.shown(building), weights: config.weights };
    const where = this.inArea(actor);
    const [above, total] = await Promise.all([
      this.prisma.priorityScore.count({ where: { AND: [where, { OR: [{ score: { gt: row.score } }, { score: row.score, buildingId: { lt: row.buildingId } }] }] } }),
      this.prisma.priorityScore.count({ where }),
    ]);
    return { scored: true as const, rank: above + 1, total, weights: config.weights, ...this.present(row) };
  }

  /** Compact scores for colouring the 3D map (keyed by externalId, which the map's local footprints carry). */
  async mapScores(actor: Actor) {
    const rows = await this.prisma.priorityScore.findMany({ where: this.inArea(actor), select: { buildingId: true, score: true, building: { select: { externalId: true } } } });
    return { data: rows.map((row) => ({ id: row.buildingId, externalId: row.building.externalId, score: row.score })) };
  }

  async exportCsv(actor: Actor) {
    const rows = await this.prisma.priorityScore.findMany({ where: this.inArea(actor), include: { building: { select: SHOWN } }, orderBy: [{ score: 'desc' }, { buildingId: 'asc' }] });
    const columns = ['rank', 'id', 'externalId', 'nameAr', 'name', 'district', 'use', 'score', ...CRITERIA.map((c) => `${c}Value`), ...CRITERIA.map((c) => `${c}Points`), 'damagePercent', 'heritageProtected', 'nearMajorRoad', 'repairCost', 'costCurrency', 'computedAt'];
    const lines = rows.map((row, index) => ({
      rank: index + 1, id: row.buildingId, externalId: row.building.externalId, nameAr: row.building.nameAr, name: row.building.name, district: row.building.district, use: row.building.use, score: row.score,
      ...Object.fromEntries(CRITERIA.map((c) => [`${c}Value`, Math.round(row[c] * 1000) / 1000])), ...Object.fromEntries(CRITERIA.map((c) => [`${c}Points`, row[`${c}Points`]])),
      damagePercent: row.building.damagePercent, heritageProtected: row.building.heritageProtected, nearMajorRoad: row.nearMajorRoad, repairCost: row.building.repairCost == null ? null : Number(row.building.repairCost), costCurrency: row.building.costCurrency,
      computedAt: row.computedAt.toISOString(),
    }));
    return toCsv(columns, lines);
  }

  // ---- Evaluation ----------------------------------------------------------------------------------------------

  /** A random sample of scored buildings in the actor's neighbourhoods, in random order and without their scores. */
  async sample(actor: Actor, size = 30) {
    const ids = (await this.prisma.priorityScore.findMany({ where: this.inArea(actor), select: { buildingId: true } })).map((row) => row.buildingId);
    if (ids.length <= 10) throw new BadRequestException({ message: `At least 11 scored buildings are needed; ${ids.length} are in your neighbourhoods.`, code: 'TOO_FEW_SCORED', available: ids.length });
    for (let i = ids.length - 1; i > 0; i--) { const j = randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const chosen = ids.slice(0, size);
    const rows = await this.prisma.priorityScore.findMany({ where: { buildingId: { in: chosen } }, select: { nearMajorRoad: true, building: { select: SHOWN } } });
    const byId = new Map(rows.map((row) => [row.building.id, { ...this.shown(row.building), nearMajorRoad: row.nearMajorRoad }]));
    return { data: chosen.map((id) => byId.get(id)!).filter(Boolean), requested: size, available: ids.length };
  }

  /** Compares the expert's top 10 with the system's top 10 within the same sample, and saves the result. */
  async evaluate(dto: CreateEvaluationDto, actor: Actor, context: Context) {
    const sample = new Set(dto.sampleIds);
    const outside = dto.expertIds.filter((id) => !sample.has(id));
    if (outside.length) throw new BadRequestException({ message: 'The expert list must come from the sample.', code: 'NOT_IN_SAMPLE', ids: outside });
    const rows = await this.prisma.priorityScore.findMany({ where: { AND: [this.inArea(actor), { buildingId: { in: dto.sampleIds } }] }, select: { buildingId: true, score: true } });
    if (rows.length !== dto.sampleIds.length) throw new BadRequestException({ message: 'Some buildings in the sample are no longer scored or are outside your neighbourhoods. Draw a new sample.', code: 'SAMPLE_CHANGED' });
    const k = dto.expertIds.length;
    const system = rank(rows.map((row) => ({ id: row.buildingId, score: row.score }))).slice(0, k).map((row) => row.id);
    const { precision, hits } = precisionAtK(dto.expertIds, system, k);
    const config = await this.activeConfig();
    const saved = await this.prisma.$transaction(async (tx) => {
      const created = await tx.priorityEvaluation.create({ data: { sampleIds: dto.sampleIds, expertIds: dto.expertIds, systemIds: system, k, precision, note: dto.note?.trim() || null, configId: config.id, createdById: actor.id, createdByEmail: actor.email } });
      await tx.auditEvent.create({ data: { action: 'CREATE', entityType: 'priority_evaluation', entityId: created.id, actor: actor.email, actorId: actor.id, actorRole: roleKeys(actor), ipAddress: context.ipAddress, userAgent: context.userAgent, after: { k, precision, sampleSize: dto.sampleIds.length, configId: config.id } } });
      return created;
    });
    return { ...saved, hits };
  }

  async evaluations(limit = 20) {
    const rows = await this.prisma.priorityEvaluation.findMany({ orderBy: { createdAt: 'desc' }, take: limit, include: { createdBy: { select: { name: true } } } });
    return rows.map(({ createdBy, sampleIds, ...row }) => ({ ...row, sampleSize: (sampleIds as string[]).length, createdByName: createdBy?.name ?? null }));
  }
}

/** UTF-8 CSV with a byte-order mark; formula-like text is prefixed so spreadsheets never run it. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]) {
  const cell = (value: unknown) => {
    if (value == null) return '';
    const text = String(value);
    const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '﻿' + [columns.join(','), ...rows.map((row) => columns.map((column) => cell(row[column])).join(','))].join('\r\n') + '\r\n';
}
