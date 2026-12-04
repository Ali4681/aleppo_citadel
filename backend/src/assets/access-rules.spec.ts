import type { PriorityService } from '../priority/priority.service.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Actor } from '../access/access.js';
import { SYSTEM_ROLES, type Permission } from '../access/catalog.js';
import { AssetsService, assertBuildingFields, withoutHiddenNotes } from './assets.service.js';

const permissionsOf = (key: string) => SYSTEM_ROLES.find((role) => role.key === key)!.permissions as Permission[];
const actor = (role: string, extra: Partial<Actor> = {}): Actor => {
  const permissions = permissionsOf(role);
  return { id: `id-${role}`, email: `${role}@aleppo.local`, name: role, roles: [{ id: role, key: role, nameAr: '', nameEn: '', landing: 'dashboard' }], permissions, allAreas: permissions.includes('areas.all'), districts: [], mustChangePassword: false, landing: 'dashboard', ...extra };
};
const engineer = actor('field_engineer', { districts: ['القلعة', 'باب النيرب'] });

describe('field-level permissions on building edits', () => {
  it('lets buildings.edit change every field', () => {
    expect(() => assertBuildingFields(actor('system_admin'), { damagePercent: 10, repairCost: 5, name: 'x', heritageNotes: 'y' })).not.toThrow();
  });

  it('limits the cost estimator to repairCost and costCurrency, naming the refused fields', () => {
    expect(() => assertBuildingFields(actor('cost_estimator'), { repairCost: 1200, costCurrency: 'USD' })).not.toThrow();
    const error = (() => { try { assertBuildingFields(actor('cost_estimator'), { repairCost: 1, damagePercent: 5, name: 'x' }); } catch (caught) { return caught as ForbiddenException; } })();
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error!.getResponse()).toMatchObject({ code: 'FIELD_FORBIDDEN', fields: ['damagePercent', 'name'] });
  });

  it('limits the heritage specialist to heritageProtected, constructionYear, material and heritageNotes', () => {
    expect(() => assertBuildingFields(actor('heritage_specialist'), { heritageProtected: true, constructionYear: 1450, material: 'STONE', heritageNotes: 'Mamluk' })).not.toThrow();
    expect(() => assertBuildingFields(actor('heritage_specialist'), { repairCost: 1 })).toThrow('repairCost');
  });

  it('gives everyone else no editable field', () => {
    for (const role of ['director', 'reviewer', 'read_only_official', 'field_engineer']) expect(() => assertBuildingFields(actor(role), { damagePercent: 1 })).toThrow(ForbiddenException);
  });
});

describe('internal notes', () => {
  it('are removed for roles without notes.view (the read-only official) and kept for the others', () => {
    const building = { id: 'b', editorNote: 'internal', damagePercent: 10 };
    expect(withoutHiddenNotes(building, actor('read_only_official'))).toEqual({ id: 'b', damagePercent: 10 });
    expect(withoutHiddenNotes(building, actor('director'))).toEqual(building);
  });
});

describe('area scoping', () => {
  const capture = () => {
    const calls: { model: string; method: string; args: Record<string, unknown> }[] = [];
    const sql: { text: string; values: unknown[] }[] = [];
    const model = (name: string, rows: Record<string, unknown>[] = []) => new Proxy({}, { get: (_target, method: string) => async (args: Record<string, unknown>) => { calls.push({ model: name, method, args }); return method === 'count' ? rows.length : method.startsWith('findFirst') ? rows[0] ?? null : method === 'groupBy' ? [] : rows; } });
    const prisma = {
      building: model('building', [{ id: 'b1', district: 'حي الكلاسة', editorNote: 'n' }]), road: model('road'), utilityNetwork: model('utilityNetwork'), networkNode: model('networkNode'), networkSegment: model('networkSegment'), assessment: model('assessment'),
      auditEvent: model('auditEvent'), user: model('user'),
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const flat = Prisma.sql(strings, ...values); const text = flat.sql;
        sql.push({ text, values: flat.values });
        return text.includes('AS "withDistrict"') ? [{ total: 0, assessed: 0 }] : text.includes('AS "roadsAttention"') ? [{}] : text.includes('max("createdAt")') ? [{ at: null }] : text.includes('percentile_cont') ? [{}] : [];
      },
    };
    return { service: new AssetsService(prisma as unknown as PrismaService, { refreshBuildings: vi.fn(async () => false), schedule: vi.fn() } as unknown as PriorityService), calls, sql };
  };
  const json = (value: unknown) => JSON.stringify(value);

  it('limits a field engineer\'s lists and counts to their neighbourhoods, and never shows records without a district', async () => {
    const { service, calls } = capture();
    await service.listBuildings({ page: 1, limit: 25, includeDeleted: false }, engineer);
    await service.listRoads({ page: 1, limit: 25, includeDeleted: false }, engineer);
    await service.summary(engineer);
    const scopedCalls = calls.filter((call) => ['building', 'road', 'networkNode', 'networkSegment'].includes(call.model));
    expect(scopedCalls.length).toBeGreaterThan(5);
    for (const call of scopedCalls) expect(json(call.args.where)).toContain('"district":{"in":["القلعة","باب النيرب"]}');
  });

  it('shows and sorts by intervention priority only with dashboard.view, scored buildings first, inside the actor neighbourhoods', async () => {
    const { service, calls } = capture();
    const withScore = await service.listBuildings({ page: 1, limit: 25, includeDeleted: false, sort: 'priority' }, engineer);
    expect(withScore.data[0]).toHaveProperty('priority');
    const scoredQuery = calls.find((call) => call.model === 'building' && call.method === 'findMany')!;
    expect(json(scoredQuery.args.where)).toContain('"priorityScore":{"isNot":null}');
    expect(json(scoredQuery.args.where)).toContain('"district":{"in":["القلعة","باب النيرب"]}');
    expect(scoredQuery.args.orderBy).toEqual([{ priorityScore: { score: 'desc' } }, { id: 'asc' }]);
    const noDashboard = { ...engineer, permissions: engineer.permissions.filter((key) => key !== 'dashboard.view') };
    const without = await service.listBuildings({ page: 1, limit: 25, includeDeleted: false, sort: 'priority' }, noDashboard);
    expect(without.data[0]).not.toHaveProperty('priority');
    expect(json(calls.at(-2)!.args.orderBy)).not.toContain('priorityScore');
  });

  it('does not limit roles that see every neighbourhood', async () => {
    const { service, calls } = capture();
    await service.listBuildings({ page: 1, limit: 25, includeDeleted: false }, actor('director'));
    expect(json(calls[0].args.where)).not.toContain('"district":{"in"');
  });

  it('answers "not found" for a record in another neighbourhood', async () => {
    const { service } = capture();
    await expect(service.getBuilding('b1', engineer)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getBuilding('b1', actor('reviewer'))).resolves.toMatchObject({ id: 'b1' });
  });

  it('refuses deleted records to roles that cannot restore them', async () => {
    const { service } = capture();
    expect(() => service.listBuildings({ page: 1, limit: 25, includeDeleted: true }, actor('director'))).toThrow(ForbiddenException);
  });

  it('limits every dashboard statement and the exports to the neighbourhoods', async () => {
    const { service, sql } = capture();
    await service.dashboard(engineer);
    const building = sql.filter((statement) => statement.text.includes('"Building"'));
    expect(building.length).toBeGreaterThan(5);
    for (const statement of building) {
      expect(statement.text).toContain('= ANY(');
      expect(statement.values).toContainEqual(['القلعة', 'باب النيرب']);
    }
    sql.length = 0;
    await service.exportBuildingsCsv(engineer);
    await service.exportCostsCsv(engineer);
    for (const statement of sql) expect(statement.values).toContainEqual(['القلعة', 'باب النيرب']);
  });

  it('lets the map show pending damage only to approvers', async () => {
    const { service, sql } = capture();
    await service.dashboard(actor('read_only_official'), true);
    expect(sql.some((statement) => statement.text.includes('"assessments"'))).toBe(false);
    sql.length = 0;
    const result = await service.dashboard(actor('reviewer'), true);
    expect(result.includesPending).toBe(true);
    expect(sql.some((statement) => statement.text.includes(`a.status = 'SUBMITTED'`))).toBe(true);
  });

  it('shows a field engineer only their own change-log entries, and nobody without security.view the account entries', async () => {
    const { service, calls } = capture();
    await service.auditHistory({ page: 1, limit: 25, includeDeleted: false }, engineer);
    const where = json(calls.find((call) => call.model === 'auditEvent')!.args.where);
    expect(where).toContain(`"actorId":"${engineer.id}"`);
    expect(where).toContain('"notIn":["user","role","neighborhood","settings"]');
    await expect(service.auditHistory({ page: 1, limit: 25, includeDeleted: false }, actor('read_only_official'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
