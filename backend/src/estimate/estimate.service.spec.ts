import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from '../access/access.js';
import { SYSTEM_ROLES, type Permission } from '../access/catalog.js';
import { EstimateService } from './estimate.service.js';

const actor = (role: string, extra: Partial<Actor> = {}): Actor => {
  const permissions = SYSTEM_ROLES.find((r) => r.key === role)!.permissions as Permission[];
  return {
    id: role,
    email: `${role}@aleppo.local`,
    name: role,
    roles: [{ id: role, key: role, nameAr: '', nameEn: '', landing: 'costs' }],
    permissions,
    allAreas: permissions.includes('areas.all'),
    districts: [],
    mustChangePassword: false,
    landing: 'costs',
    ...extra,
  };
};

function setup() {
  const settings = new Map<string, unknown>();
  const audit: Record<string, unknown>[] = [];
  const building = { id: 'b1', district: 'القلعة', repairCost: null, costCurrency: null, deletedAt: null };
  const assessment = {
    id: 'a1',
    status: 'SUBMITTED',
    submittedAt: new Date(),
    estimatedCostLow: 1000,
    estimatedCostHigh: 2000,
    estimatedCost: 1500,
    estimateInputs: { currency: 'USD' },
    estimateVersion: 2,
    author: { id: 'eng', name: 'Eng' },
  };
  const prisma: Record<string, unknown> = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      upsert: async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => {
        settings.set(where.key, create.value);
      },
    },
    auditEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        audit.push(data);
      },
    },
    building: { findFirst: async ({ where }: { where: { id: string } }) => (where.id === building.id ? building : null) },
    assessment: { findFirst: async () => assessment },
  };
  prisma.$transaction = async (work: (tx: unknown) => Promise<unknown>) => work(prisma);
  return { service: new EstimateService(prisma as unknown as PrismaService), audit, building };
}

describe('EstimateService', () => {
  it('starts from the placeholder defaults, saves a new version, clears "placeholder" and writes the change log', async () => {
    const { service, audit } = setup();
    expect(await service.config()).toMatchObject({ version: 1, placeholder: true, currency: 'USD', unitCostPerSqm: 300 });
    const saved = await service.saveConfig({ unitCostPerSqm: 420, usageFactors: { HEALTHCARE: 1.8 } }, actor('cost_estimator'), {});
    expect(saved).toMatchObject({ version: 2, placeholder: false, unitCostPerSqm: 420, updatedBy: 'cost_estimator' });
    expect(saved.usageFactors).toMatchObject({ HEALTHCARE: 1.8, RESIDENTIAL: 1 });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'UPDATE', entityType: 'cost_estimate_config', actorId: 'cost_estimator' });
  });
  it('refuses out-of-range values and unknown uses, naming the fields', async () => {
    const { service } = setup();
    const refused = await service
      .saveConfig({ unitCostPerSqm: 0, heritageFactor: 50, usageFactors: { CASTLE: 1 } }, actor('cost_estimator'), {})
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toMatchObject({
      code: 'ESTIMATE_CONFIG_INVALID',
      fields: ['unitCostPerSqm', 'heritageFactor', 'usageFactors.CASTLE'],
    });
  });
  it("gives a building's latest estimate next to its official cost, only inside the actor's neighbourhoods", async () => {
    const { service, building } = setup();
    expect(await service.forBuilding(building.id, actor('cost_estimator'))).toMatchObject({
      official: null,
      available: true,
      estimate: { low: 1000, high: 2000, point: 1500, currency: 'USD' },
      assessment: { id: 'a1' },
    });
    await expect(service.forBuilding(building.id, actor('cost_estimator', { allAreas: false, districts: ['حي الكلاسة'] }))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
