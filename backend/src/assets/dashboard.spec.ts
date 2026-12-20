import { AssetsService } from './assets.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Actor } from '../access/access.js';

const person = (permissions: string[]): Actor => ({
  id: 'u',
  email: 'u@aleppo.local',
  name: 'U',
  roles: [],
  permissions: permissions as Actor['permissions'],
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  landing: 'dashboard',
});
const EDITOR = person(['dashboard.view', 'notes.view', 'buildings.view', 'roads.view', 'networks.view', 'utilities.all']);
const ADMIN = person([
  'dashboard.view',
  'audit.view',
  'notes.view',
  'export',
  'assessments.approve',
  'buildings.view',
  'roads.view',
  'networks.view',
  'utilities.all',
]);

/**
 * GET /assets/dashboard and GET /assets/export/buildings.csv: how the service assembles what PostgreSQL counted.
 * $queryRaw is answered by the SQL it receives (the statements themselves were checked against the real database).
 */
type Raw = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>;

function service(answers: (sql: string) => unknown[], recent: unknown[] = []) {
  const queryRaw: Raw = async (strings, ...values) => {
    const sql = Prisma.sql(strings, ...values).sql.replace(/\s+/g, ' ');
    return answers(sql);
  };
  const prisma = {
    $queryRaw: queryRaw,
    auditEvent: { findMany: vi.fn(async () => recent) },
    assessment: { count: vi.fn(async () => 2) },
    user: { findMany: vi.fn(async () => [{ email: 'admin@aleppo.local', name: 'مدير النظام' }]) },
  };
  return { assets: new AssetsService(prisma as unknown as PrismaService), prisma };
}

const STATS = { total: 10, assessed: 4, damaged: 3, severe: 2, destroyed: 1, heritage: 0, withDistrict: 2, withUse: 5, withCost: 1, averageDamage: 52.5 };

function dashboardAnswers(sql: string): unknown[] {
  if (sql.includes('AS "withDistrict"')) return [STATS];
  if (sql.includes('AS tone'))
    return [
      { tone: 'none', count: 1 },
      { tone: 'severe', count: 1 },
      { tone: 'destroyed', count: 1 },
      { tone: 'moderate', count: 1 },
    ];
  if (sql.includes('btrim(district) AS key')) return [{ key: 'باب النيرب', total: 2, assessed: 1, damaged: 1, averageDamage: 80 }];
  if (sql.includes('"use"::text AS key'))
    return [
      { key: 'OTHER', total: 9, assessed: 4, damaged: 3, averageDamage: 52.5 },
      { key: 'RESIDENTIAL', total: 1, assessed: 0, damaged: 0, averageDamage: null },
    ];
  if (sql.includes('AS currency')) return [{ currency: 'USD', total: 1200, buildings: 1 }];
  if (sql.includes('LIMIT 10')) return [{ id: 'b1', damagePercent: 100, externalId: 'way/1' }];
  if (sql.includes('AS "utilityType"')) return [{ utilityType: 'WATER', networks: 1, nodes: 4567, segments: 4754, simulated: true }];
  if (sql.includes('AS "roadsAttention"')) return [{ roads: 5, roadsAttention: 1, roadsClosed: 2, closedMeters: 1234.5, networks: 2, nodes: 0, segments: 0 }];
  if (sql.includes('max("createdAt")')) return [{ at: new Date('2026-11-27T20:40:50Z') }];
  if (sql.includes('percentile_cont')) return [{ west: 37.14, east: 37.18, south: 36.19, north: 36.21 }];
  if (sql.includes('width_bucket'))
    return [
      { col: 0, row: 0, count: 3 },
      { col: 95, row: 5, count: 7 },
      { col: 96, row: 5, count: 1 },
    ];
  if (sql.includes('LIMIT 1000')) return [{ id: 'b1', longitude: 37.15, latitude: 36.2, damagePercent: 100 }];
  throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
}

describe('AssetsService.dashboard', () => {
  it('returns every damage level (zero where PostgreSQL returned none) and the coverage of district and use', async () => {
    const { assets } = service(dashboardAnswers);
    const result = await assets.dashboard(EDITOR);
    expect(result.buildings).toMatchObject({
      total: 10,
      assessed: 4,
      unassessed: 6,
      damaged: 3,
      severe: 2,
      destroyed: 1,
      averageDamage: 52.5,
      coverage: { district: 2, use: 5, cost: 1 },
    });
    expect(result.buildings!.distribution).toEqual({ none: 1, light: 0, moderate: 1, heavy: 0, severe: 1, destroyed: 1 });
    expect(result.byDistrict[0].key).toBe('باب النيرب');
    expect(result.roads).toEqual({ total: 5, attention: 1, closed: 2, closedKm: 1.23 });
    expect(result.networks).toMatchObject({ total: 2, nodes: 0, segments: 0, byType: [{ utilityType: 'WATER', segments: 4754, simulated: true }] });
    expect(result.pendingReview).toBe(0);
  });

  it('builds the footprint grid from SQL buckets, clamping the top edge bucket into the last cell', async () => {
    const { assets } = service(dashboardAnswers);
    const { footprint, damagedPoints } = await assets.dashboard(EDITOR);
    expect(footprint).not.toBeNull();
    expect(footprint!.columns).toBe(96);
    expect(footprint!.cells).toHaveLength(footprint!.columns * footprint!.rows);
    expect(footprint!.cells[0]).toBe(3);
    expect(footprint!.cells[5 * 96 + 95]).toBe(8); // width_bucket returns columns + 1 for the east edge itself
    expect(footprint!.max).toBe(8);
    expect(damagedPoints).toHaveLength(1);
  });

  it('counts pending approvals for approvers', async () => {
    const { assets } = service(dashboardAnswers);
    expect((await assets.dashboard(ADMIN)).pendingReview).toBe(2);
  });

  it('shows recent changes only to roles that may read the change log', async () => {
    const recent = [{ id: 'e1', action: 'UPDATE', entityType: 'building', actor: 'admin@aleppo.local', createdAt: new Date() }];
    const editor = service(dashboardAnswers, recent);
    expect((await editor.assets.dashboard(EDITOR)).recentChanges).toBeNull();
    expect(editor.prisma.auditEvent.findMany).not.toHaveBeenCalled();
    const admin = service(dashboardAnswers, recent);
    const changes = (await admin.assets.dashboard(ADMIN)).recentChanges as { actorName: string }[];
    expect(changes[0].actorName).toBe('مدير النظام');
    expect(admin.prisma.auditEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 10 }));
  });

  it('has no footprint when there are no buildings', async () => {
    const { assets } = service((sql) =>
      sql.includes('percentile_cont')
        ? [{ west: null, east: null, south: null, north: null }]
        : sql.includes('AS "withDistrict"')
          ? [{ ...STATS, total: 0, assessed: 0 }]
          : sql.includes('max("createdAt")')
            ? [{ at: null }]
            : sql.includes('AS "roadsAttention"')
              ? [{ roads: 0, roadsAttention: 0, networks: 0, nodes: 0, segments: 0 }]
              : [],
    );
    const result = await assets.dashboard(EDITOR);
    expect(result.footprint).toBeNull();
    expect(result.mostDamaged).toEqual([]);
    expect(result.buildings!.distribution).toEqual({ none: 0, light: 0, moderate: 0, heavy: 0, severe: 0, destroyed: 0 });
  });
});

describe('AssetsService.exportBuildingsCsv', () => {
  it('writes UTF-8 CSV with a BOM, quotes separators and neutralises spreadsheet formulas', async () => {
    const { assets } = service(() => [
      {
        id: 'b1',
        externalId: 'way/1',
        nameAr: 'خان الوزير',
        name: 'Khan al-Wazir, north wing',
        use: 'OTHER',
        damagePercent: 85,
        repairCost: 2222,
        heritageProtected: true,
        longitude: 37.1617,
        latitude: 36.1999,
      },
      { id: 'b2', externalId: null, nameAr: null, name: '=HYPERLINK("http://example.invalid")', use: 'OTHER', damagePercent: null },
    ]);
    const csv = await assets.exportBuildingsCsv(EDITOR);
    expect(csv.startsWith('﻿id,externalId,nameAr,name,')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('خان الوزير,"Khan al-Wazir, north wing",OTHER');
    expect(lines[1]).toContain(',85,2222,');
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://example.invalid"")"`);
  });
});
