import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from '../access/access.js';
import { SYSTEM_ROLES, type Permission } from '../access/catalog.js';
import { AssetsService } from '../assets/assets.service.js';
import type { AssessmentPhotosService } from '../assessments/assessment-photos.service.js';
import type { EstimateService } from '../estimate/estimate.service.js';
import type { PhotoStorageService } from '../ai/photo-storage.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { PriorityService } from './priority.service.js';
import { ahp, DEFAULT_COMPARISONS, DEFAULT_USAGE, normalize, saw } from './priority.math.js';
import { metersToDegrees } from './geo.js';

type Row = Record<string, unknown>;
const actor = (role: string, id: string, extra: Partial<Actor> = {}): Actor => {
  const permissions = SYSTEM_ROLES.find((r) => r.key === role)!.permissions as Permission[];
  return { id, email: `${id}@aleppo.local`, name: id, roles: [{ id: role, key: role, nameAr: '', nameEn: '', landing: 'dashboard' }], permissions, allAreas: permissions.includes('areas.all'), districts: [], mustChangePassword: false, landing: 'dashboard', ...extra };
};
const engineer = actor('field_engineer', 'eng', { districts: ['القلعة'] });
const reviewer = actor('reviewer', 'rev');
const admin = actor('system_admin', 'adm');
const limited = actor('read_only_official', 'limited', { allAreas: false, districts: ['القلعة'], permissions: ['dashboard.view', 'buildings.view'] });
const ctx = { ipAddress: '127.0.0.1' };

// Footprints 10 m square along a row; a primary road runs north–south 5 m east of building C.
const LAT = 36.2, LON = 37.16;
const dLat = metersToDegrees, dLon = (m: number) => metersToDegrees(m) / Math.cos((LAT * Math.PI) / 180);
function footprint(offsetMeters: number) {
  const west = LON + dLon(offsetMeters), east = west + dLon(10), south = LAT, north = LAT + dLat(10);
  return { geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] }, minLongitude: west, maxLongitude: east, minLatitude: south, maxLatitude: north };
}
const ID = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`;
const A = ID(1), B = ID(2), C = ID(3), D = ID(4);

/** A small in-memory Prisma with the operators the services use (in, notIn, not, gt/gte/lt/lte, AND/OR, the score's building). */
function database() {
  const tables: Record<string, Row[]> = {
    building: [
      { id: A, district: 'القلعة', use: 'RESIDENTIAL', damagePercent: 40, heritageProtected: false, repairCost: 1000, costCurrency: 'USD', deletedAt: null, ...footprint(0) },
      { id: B, district: 'القلعة', use: 'OTHER', damagePercent: 60, heritageProtected: false, repairCost: null, costCurrency: null, deletedAt: null, ...footprint(200) },
      { id: C, district: 'حي الكلاسة', use: 'HEALTHCARE', damagePercent: null, heritageProtected: true, repairCost: 4000, costCurrency: 'USD', deletedAt: null, condition: 'UNKNOWN', status: 'UNKNOWN', ...footprint(400) },
      { id: D, district: 'القلعة', use: 'EDUCATIONAL', damagePercent: null, heritageProtected: false, repairCost: null, costCurrency: null, deletedAt: null, ...footprint(600) },
    ],
    road: [{ id: 'r1', roadClass: 'PRIMARY', deletedAt: null, geometry: { type: 'LineString', coordinates: [[LON + dLon(415), LAT - dLat(100)], [LON + dLon(415), LAT + dLat(100)]] }, minLongitude: LON + dLon(415), maxLongitude: LON + dLon(415), minLatitude: LAT - dLat(100), maxLatitude: LAT + dLat(100) }],
    priorityScore: [], priorityConfig: [], priorityEvaluation: [], assessment: [], assessmentPhoto: [], auditEvent: [], setting: [], user: [],
  };
  let next = 100;
  const keyOf = (name: string) => (name === 'priorityScore' ? 'buildingId' : 'id');
  const compare = (value: unknown, op: Row): boolean => Object.entries(op).every(([key, expected]) => {
    const v = value as number, e = expected as number;
    switch (key) {
      case 'in': return (expected as unknown[]).includes(value);
      case 'notIn': return !(expected as unknown[]).includes(value);
      case 'not': return expected === null ? value != null : value != null && value !== expected;
      case 'gt': return value != null && v > e;
      case 'gte': return value != null && v >= e;
      case 'lt': return value != null && v < e;
      case 'lte': return value != null && v <= e;
      case 'equals': return value === expected;
      default: throw new Error(`operator ${key}`);
    }
  });
  const matches = (name: string, row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, expected]) => {
    if (key === 'AND') return (expected as Row[]).every((part) => matches(name, row, part));
    if (key === 'OR') return (expected as Row[]).some((part) => matches(name, row, part));
    if (name === 'priorityScore' && key === 'building') return matches('building', tables.building.find((b) => b.id === row.buildingId)!, expected as Row);
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) return compare(row[key], expected as Row);
    return row[key] === expected;
  });
  const withRelations = (name: string, row: Row, args: Row) => {
    const include = (args.include ?? args.select) as Row | undefined;
    if (name === 'priorityScore' && include?.building) return { ...row, building: tables.building.find((b) => b.id === row.buildingId) };
    if (name === 'priorityConfig' && include?.changedBy) return { ...row, changedBy: null };
    return row;
  };
  const order = (rows: Row[], orderBy: unknown) => {
    const clauses = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Row[];
    return [...rows].sort((x, y) => {
      for (const clause of clauses) {
        const [key, dir] = Object.entries(clause)[0];
        const sign = (typeof dir === 'string' ? dir : (dir as Row).sort) === 'desc' ? -1 : 1;
        const a = x[key] instanceof Date ? (x[key] as Date).getTime() : x[key], b = y[key] instanceof Date ? (y[key] as Date).getTime() : y[key];
        if (a !== b) return ((a as number) < (b as number) ? -1 : 1) * sign;
      }
      return 0;
    });
  };
  const table = (name: string) => {
    const rows = tables[name];
    return {
      findFirst: async (args: Row = {}) => { const found = order(rows.filter((row) => matches(name, row, args.where as Row)), args.orderBy)[0]; return found ? withRelations(name, found, args) : null; },
      findUnique: async (args: Row) => { const found = rows.find((row) => matches(name, row, args.where as Row)); return found ? withRelations(name, found, args) : null; },
      findUniqueOrThrow: async (args: Row) => rows.find((row) => matches(name, row, args.where as Row))!,
      findMany: async (args: Row = {}) => order(rows.filter((row) => matches(name, row, args.where as Row)), args.orderBy).slice((args.skip as number) ?? 0, args.take ? ((args.skip as number) ?? 0) + (args.take as number) : undefined).map((row) => withRelations(name, row, args)),
      count: async (args: Row = {}) => rows.filter((row) => matches(name, row, args.where as Row)).length,
      create: async ({ data }: { data: Row }) => { const row = { [keyOf(name)]: `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`, createdAt: new Date(Date.now() + next), status: 'DRAFT', ...data }; rows.push(row); return row; },
      createMany: async ({ data }: { data: Row[] }) => { rows.push(...data.map((row) => ({ ...row }))); return { count: data.length }; },
      update: async ({ where, data }: { where: Row; data: Row }) => { const row = rows.find((candidate) => matches(name, candidate, where))!; Object.assign(row, data); return row; },
      upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => { const row = rows.find((candidate) => matches(name, candidate, where)); if (row) return Object.assign(row, update); rows.push({ ...create }); return create; },
      deleteMany: async (args: Row = {}) => { const keep = rows.filter((row) => !matches(name, row, args.where as Row)); const count = rows.length - keep.length; rows.splice(0, rows.length, ...keep); return { count }; },
      delete: async ({ where }: { where: Row }) => { rows.splice(rows.findIndex((row) => matches(name, row, where)), 1); },
      aggregate: async (args: Row) => {
        const found = rows.filter((row) => matches(name, row, args.where as Row));
        const max = Object.fromEntries(Object.keys((args._max as Row) ?? {}).map((key) => { const values = found.map((row) => row[key]).filter((value) => value != null) as number[]; return [key, values.length ? values.reduce((a, b) => (a > b ? a : b)) : null]; }));
        return { _max: max };
      },
    };
  };
  const prisma: Row = Object.fromEntries(Object.keys(tables).map((name) => [name, table(name)]));
  prisma.$transaction = async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma);
  return { prisma: prisma as unknown as PrismaService, tables };
}

function services() {
  const { prisma, tables } = database();
  const priority = new PriorityService(prisma);
  const assets = new AssetsService(prisma, priority);
  const assessments = new AssessmentsService(prisma, assets, priority, { recompute: vi.fn(), list: async () => [] } as unknown as AssessmentPhotosService, { removeAssessment: vi.fn() } as unknown as PhotoStorageService,
    { compute: async () => ({ available: false, missing: ['area'] }) } as unknown as EstimateService);
  return { priority, assets, assessments, tables };
}
const request = (who: Actor) => ({ actor: who.email, actorId: who.id, actorRole: who.roles[0].key });
const order = async (priority: PriorityService, who: Actor = admin) => (await priority.list(who, 50)).data.map((row) => row.buildingId);

describe('PriorityService', () => {
  it('scores only buildings with an approved damage value, and stores score, contributions and computedAt', async () => {
    const { priority, tables } = services();
    expect(await priority.recomputeAll()).toBe(2);
    expect(await order(priority)).toEqual([B, A]);
    const a = tables.priorityScore.find((row) => row.buildingId === A)!;
    const weights = ahp(DEFAULT_COMPARISONS).weights;
    const expected = saw(normalize({ damagePercent: 40, use: 'RESIDENTIAL', heritageProtected: false, nearMajorRoad: false, repairCost: 1000 }, DEFAULT_USAGE, 1000)!, weights);
    expect(a.score).toBe(expected.score);
    expect(a.cost).toBe(0); // the only known cost is the maximum
    expect(a.damagePoints).toBe(expected.contributions.damage);
    expect(a.computedAt).toBeInstanceOf(Date);
  });

  it('updates the ranking when an assessment is approved, not before', async () => {
    const { priority, assessments } = services();
    await priority.recomputeAll();
    const submitted = await assessments.create({ entityType: 'building', entityId: C, changes: { damagePercent: 90 }, submit: true }, { ...engineer, districts: ['حي الكلاسة'] }, request(engineer));
    expect(await order(priority)).toEqual([B, A]);

    await assessments.approve(submitted.id, reviewer, request(reviewer));
    const ranking = (await priority.list(admin, 50)).data;
    expect(ranking.map((row) => row.buildingId)).toEqual([C, B, A]);
    const c = ranking[0];
    expect(c.nearMajorRoad).toBe(true); // the primary road is 5 m from its east wall
    expect(c.values).toMatchObject({ damage: 0.9, usage: 1, heritage: 1, collapseRisk: 0.9 });
    const total = Object.values(c.contributions).reduce((sum, value) => sum + value, 0);
    expect(Math.abs(total - c.score)).toBeLessThan(0.06);
  });

  it('asks for a full recompute when a change moves the largest repair cost', async () => {
    const { priority, assets, tables } = services();
    await priority.recomputeAll();
    const schedule = vi.spyOn(priority, 'schedule').mockImplementation(async () => undefined);
    await assets.updateBuilding(B, { repairCost: 500 } as never, admin, request(admin));
    expect(schedule).not.toHaveBeenCalled();
    expect(tables.priorityScore.find((row) => row.buildingId === B)!.cost).toBe(0.5);
    await assets.updateBuilding(B, { repairCost: 3000 } as never, admin, request(admin));
    expect(schedule).toHaveBeenCalledWith('max-cost');
  });

  it('asks for another batch when a building is refreshed while a batch is running', async () => {
    const { priority, assets, tables } = services();
    await priority.recomputeAll();
    // Hold the first batch open until the edit has been refreshed, as a slow batch over many buildings would be.
    const original = priority.recomputeAll.bind(priority);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const batch = vi.spyOn(priority, 'recomputeAll').mockImplementationOnce(async () => { await gate; return original(); });
    const running = priority.schedule('test');
    const refresh = vi.spyOn(priority, 'refreshBuildings');
    await assets.updateBuilding(A, { heritageProtected: true } as never, admin, request(admin));
    expect(await refresh.mock.results[0].value).toBe(true);
    release();
    await running;
    expect(batch).toHaveBeenCalledTimes(2); // the queued run re-read the edited building
    await vi.waitFor(() => expect(priority.jobStatus().running).toBe(false));
    expect(tables.priorityScore.find((row) => row.buildingId === A)!.heritage).toBe(1);
  });

  it('drops the score of a deleted building and of one whose damage was cleared', async () => {
    const { priority, assets, tables } = services();
    await priority.recomputeAll();
    await assets.deleteBuilding(A, admin, request(admin));
    await assets.updateBuilding(B, { damagePercent: null } as never, admin, request(admin));
    expect(tables.priorityScore).toHaveLength(0);
  });

  it('refuses inconsistent comparisons with the pairs to fix, and saves consistent ones with a change-log entry', async () => {
    const { priority, tables } = services();
    await priority.recomputeAll();
    const error = await priority.saveConfig({ comparisons: [9, 1 / 9, 1, 1, 9, 1, 1, 1, 1, 1] }, admin, ctx).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as { code: string; consistencyRatio: number; pairs: unknown[] };
    expect(body.code).toBe('INCONSISTENT');
    expect(body.consistencyRatio).toBeGreaterThanOrEqual(0.1);
    expect(body.pairs.length).toBeGreaterThan(0);
    await expect(priority.saveConfig({ comparisons: [10, 1, 1, 1, 1, 1, 1, 1, 1, 1] }, admin, ctx)).rejects.toBeInstanceOf(BadRequestException);
    await expect(priority.saveConfig({ comparisons: Array(10).fill(1), usage: { OTHER: 2 } }, admin, ctx)).rejects.toBeInstanceOf(BadRequestException);
    expect(tables.priorityConfig).toHaveLength(0);

    const before = tables.priorityScore.find((row) => row.buildingId === A)!.score;
    const saved = await priority.saveConfig({ comparisons: Array(10).fill(1), usage: { RESIDENTIAL: 1 } }, admin, ctx);
    await priority.schedule('test');
    expect(saved.config.weights.damage).toBeCloseTo(0.2);
    expect(saved.config.changedByEmail).toBe('adm@aleppo.local');
    expect(tables.auditEvent.at(-1)).toMatchObject({ entityType: 'priority_config', action: 'UPDATE', actorId: 'adm' });
    expect(tables.priorityScore.find((row) => row.buildingId === A)!.score).not.toBe(before);
    expect(priority.jobStatus()).toMatchObject({ running: false, error: null, scored: 2 });
  });

  it('keeps every read inside the actor\'s neighbourhoods', async () => {
    const { priority, tables } = services();
    tables.building.find((row) => row.id === C)!.damagePercent = 70;
    await priority.recomputeAll();
    // C's 4,000 becomes the largest cost, so A's 1,000 now scores 0.75 on cost efficiency and passes B.
    const visible = await order(priority, limited);
    expect(visible).toEqual([A, B]);
    expect(await order(priority)).toEqual([C, A, B]);
    expect((await priority.mapScores(limited)).data.map((row) => row.id).sort()).toEqual([A, B]);
    await expect(priority.forBuilding(C, limited)).rejects.toBeInstanceOf(NotFoundException);
    expect(await priority.forBuilding(D, limited)).toMatchObject({ scored: false });
    expect(await priority.forBuilding(B, limited)).toMatchObject({ scored: true, rank: 2, total: 2 });
    expect(await priority.forBuilding(B, admin)).toMatchObject({ rank: 3, total: 3 });
    expect(await priority.exportCsv(limited)).not.toContain(C);
  });

  it('computes and saves Precision@10 against the system ranking within the sample', async () => {
    const { priority, tables } = services();
    for (let n = 0; n < 12; n++) tables.building.push({ id: `9${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`, district: 'القلعة', use: 'OTHER', damagePercent: 10 + n * 5, heritageProtected: false, repairCost: null, costCurrency: null, deletedAt: null, ...footprint(1000 + n * 50) });
    await priority.recomputeAll();
    const sample = await priority.sample(admin, 30);
    expect(sample.data).toHaveLength(14);
    expect(sample.data[0]).not.toHaveProperty('score');
    const ranked = (await priority.list(admin, 50)).data.map((row) => row.buildingId);
    const expert = [...ranked.slice(0, 7), ...ranked.slice(-3)];
    const saved = await priority.evaluate({ sampleIds: sample.data.map((row) => row.id), expertIds: expert }, admin, ctx);
    expect(saved.precision).toBe(0.7);
    expect(tables.priorityEvaluation).toHaveLength(1);
    await expect(priority.evaluate({ sampleIds: sample.data.map((row) => row.id).slice(1), expertIds: [sample.data[0].id, ...expert.slice(1)] }, admin, ctx)).rejects.toBeInstanceOf(BadRequestException);
  });
});
