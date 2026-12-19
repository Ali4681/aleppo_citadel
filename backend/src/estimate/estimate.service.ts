import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { inScope, roleKeys, type Actor } from '../access/access.js';
import { BUILDING_USES, DEFAULT_ESTIMATE_CONFIG, LIMITS, estimate, type BuildingUse, type EstimateConfig, type EstimateResult } from './estimate.math.js';
import type { EstimateConfigDto } from './estimate.dto.js';

type Tx = Prisma.TransactionClient | PrismaService;
export const SETTING_KEY = 'costEstimate';
const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'];

/** A building as the estimate reads it. */
export type EstimateBuilding = {
  id: string;
  footprintAreaSqm: unknown;
  geometry: unknown;
  levels: number | null;
  damagePercent: number | null;
  use: string;
  heritageProtected: boolean;
};

/** What is stored on the assessment (never in `changes`, so approval can never write it to the record). */
export type EstimateColumns = {
  estimatedCostLow: number | null;
  estimatedCostHigh: number | null;
  estimatedCost: number | null;
  estimateInputs: Prisma.InputJsonValue | typeof Prisma.DbNull;
  estimateVersion: number | null;
};
export function estimateColumns(result: EstimateResult | null): EstimateColumns {
  if (!result?.available)
    return {
      estimatedCostLow: null,
      estimatedCostHigh: null,
      estimatedCost: null,
      estimateInputs: result ? ({ missing: result.missing } as Prisma.InputJsonValue) : Prisma.DbNull,
      estimateVersion: null,
    };
  const { low, high, point, inputs, version } = result.estimate;
  return {
    estimatedCostLow: low,
    estimatedCostHigh: high,
    estimatedCost: point,
    estimateInputs: inputs as unknown as Prisma.InputJsonValue,
    estimateVersion: version,
  };
}

/** The stored estimate in the API's shape, or null. */
export function presentEstimate(row: {
  estimatedCostLow: unknown;
  estimatedCostHigh: unknown;
  estimatedCost: unknown;
  estimateInputs: unknown;
  estimateVersion: number | null;
}) {
  if (row.estimatedCost == null) {
    const missing = (row.estimateInputs as { missing?: string[] } | null)?.missing;
    return missing ? { available: false as const, missing } : null;
  }
  const inputs = row.estimateInputs as { currency?: string } | null;
  return {
    available: true as const,
    estimate: {
      low: Number(row.estimatedCostLow),
      high: Number(row.estimatedCostHigh),
      point: Number(row.estimatedCost),
      currency: inputs?.currency ?? 'USD',
      version: row.estimateVersion,
      inputs,
    },
  };
}

/**
 * Repair-cost estimates: the settings (unit cost, usage and heritage factors), the estimate of an assessment, and a
 * building's latest estimate for the cost estimator. The estimate is advice only: the official repair cost is set
 * by the cost estimator through the building record (written to the change log with who set it).
 */
@Injectable()
export class EstimateService {
  constructor(private readonly prisma: PrismaService) {}

  async config(tx: Tx = this.prisma): Promise<EstimateConfig> {
    const stored = (await tx.setting.findUnique({ where: { key: SETTING_KEY } }))?.value as Partial<EstimateConfig> | undefined;
    return { ...DEFAULT_ESTIMATE_CONFIG, ...stored, usageFactors: { ...DEFAULT_ESTIMATE_CONFIG.usageFactors, ...stored?.usageFactors } };
  }

  /** Validated, versioned, and written to the change log. New estimates use it; stored ones keep their version. */
  async saveConfig(dto: EstimateConfigDto, actor: Actor, context: { ipAddress?: string; userAgent?: string }) {
    const problems: { field: string; message: string }[] = [];
    const factor = (field: string, value: unknown) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < LIMITS.factor.min || value > LIMITS.factor.max)
        problems.push({ field, message: `${field} must be between ${LIMITS.factor.min} and ${LIMITS.factor.max}.` });
    };
    if (
      dto.unitCostPerSqm !== undefined &&
      (!Number.isFinite(dto.unitCostPerSqm) || dto.unitCostPerSqm < LIMITS.unitCostPerSqm.min || dto.unitCostPerSqm > LIMITS.unitCostPerSqm.max)
    )
      problems.push({ field: 'unitCostPerSqm', message: `The unit cost must be between ${LIMITS.unitCostPerSqm.min} and ${LIMITS.unitCostPerSqm.max}.` });
    if (dto.currency !== undefined && !CURRENCIES.includes(dto.currency)) problems.push({ field: 'currency', message: `Unknown currency: ${dto.currency}.` });
    if (dto.heritageFactor !== undefined) factor('heritageFactor', dto.heritageFactor);
    if (dto.normalFactor !== undefined) factor('normalFactor', dto.normalFactor);
    for (const [use, value] of Object.entries(dto.usageFactors ?? {})) {
      if (!(BUILDING_USES as readonly string[]).includes(use)) problems.push({ field: `usageFactors.${use}`, message: `Unknown building use: ${use}.` });
      else factor(`usageFactors.${use}`, value);
    }
    if (problems.length)
      throw new BadRequestException({
        message: problems.map((problem) => problem.message).join(' '),
        code: 'ESTIMATE_CONFIG_INVALID',
        fields: problems.map((problem) => problem.field),
      });
    const round = (value: number) => Math.round(value * 1000) / 1000;
    return this.prisma.$transaction(async (tx) => {
      const before = await this.config(tx);
      const usageFactors = { ...before.usageFactors };
      for (const [use, value] of Object.entries(dto.usageFactors ?? {})) usageFactors[use as BuildingUse] = round(value);
      const after: EstimateConfig = {
        ...before,
        usageFactors,
        version: before.version + 1,
        placeholder: false,
        updatedAt: new Date().toISOString(),
        updatedBy: actor.name || actor.email,
        ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        ...(dto.unitCostPerSqm !== undefined ? { unitCostPerSqm: Math.round(dto.unitCostPerSqm * 100) / 100 } : {}),
        ...(dto.heritageFactor !== undefined ? { heritageFactor: round(dto.heritageFactor) } : {}),
        ...(dto.normalFactor !== undefined ? { normalFactor: round(dto.normalFactor) } : {}),
      };
      await tx.setting.upsert({
        where: { key: SETTING_KEY },
        create: { key: SETTING_KEY, value: after as unknown as Prisma.InputJsonValue },
        update: { value: after as unknown as Prisma.InputJsonValue },
      });
      await tx.auditEvent.create({
        data: {
          action: 'UPDATE',
          entityType: 'cost_estimate_config',
          actor: actor.email,
          actorId: actor.id,
          actorRole: roleKeys(actor),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          before: before as unknown as Prisma.InputJsonValue,
          after: after as unknown as Prisma.InputJsonValue,
        },
      });
      return after;
    });
  }

  /**
   * The estimate for a building with an assessment's proposed values. A footprint area computed from the record's own
   * geometry is cached on the building (only when it has none; a derived value, so no change-log entry).
   */
  async compute(building: EstimateBuilding, changes: Record<string, unknown>, config?: EstimateConfig): Promise<EstimateResult> {
    const result = estimate(
      {
        footprintAreaSqm: building.footprintAreaSqm == null ? null : Number(building.footprintAreaSqm),
        geometry: building.geometry,
        proposedGeometry: changes.geometry,
        levels: building.levels,
        proposedLevels: typeof changes.levels === 'number' ? changes.levels : null,
        damagePercent: building.damagePercent,
        proposedDamagePercent: typeof changes.damagePercent === 'number' ? changes.damagePercent : null,
        use: building.use,
        heritageProtected: building.heritageProtected,
      },
      config ?? (await this.config()),
    );
    if (result.available && result.estimate.inputs.area.source === 'geometry') {
      await this.prisma.building
        .updateMany({ where: { id: building.id, footprintAreaSqm: null }, data: { footprintAreaSqm: result.estimate.inputs.area.value } })
        .catch(() => undefined);
    }
    return result;
  }

  /** The latest submitted or approved estimate for a building (cost estimators and reviewers, in their neighbourhoods). */
  async forBuilding(buildingId: string, actor: Actor) {
    const building = await this.prisma.building.findFirst({
      where: { id: buildingId, deletedAt: null },
      select: { id: true, district: true, repairCost: true, costCurrency: true },
    });
    if (!building || !inScope(actor, building.district)) throw new NotFoundException('Building not found.');
    const row = await this.prisma.assessment.findFirst({
      where: { buildingId, status: { in: ['SUBMITTED', 'APPROVED'] }, estimatedCost: { not: null } },
      orderBy: [{ submittedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
      select: {
        id: true,
        status: true,
        submittedAt: true,
        estimatedCostLow: true,
        estimatedCostHigh: true,
        estimatedCost: true,
        estimateInputs: true,
        estimateVersion: true,
        author: { select: { id: true, name: true } },
      },
    });
    const official = building.repairCost == null ? null : { amount: Number(building.repairCost), currency: building.costCurrency ?? 'USD' };
    if (!row) return { buildingId, official, estimate: null };
    const { estimatedCostLow, estimatedCostHigh, estimatedCost, estimateInputs, estimateVersion, ...assessment } = row;
    return { buildingId, official, assessment, ...presentEstimate({ estimatedCostLow, estimatedCostHigh, estimatedCost, estimateInputs, estimateVersion }) };
  }
}
