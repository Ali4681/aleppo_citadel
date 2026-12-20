import { ForbiddenException } from '@nestjs/common';
import { PERMISSION_KEYS, SYSTEM_ROLES, utilityTypesOf, type Permission } from './catalog.js';
import { canSeeTowers, canSeeUtility, demandUtility, visibleUtilityTypes, type Actor } from './access.js';
import { networkScope } from '../assets/assets.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { NetworksService } from '../networks/networks.service.js';
import { OutageService } from '../networks/outage/outage.service.js';
import { TowersService } from '../telecom/towers.service.js';
import { CoverageService } from '../telecom/coverage.service.js';
import { syncAccessCatalog } from './sync.js';

const role = (key: string) => SYSTEM_ROLES.find((item) => item.key === key)!;
const actorOf = (permissions: Permission[], extra: Partial<Actor> = {}): Actor => ({
  id: 'u',
  email: 'u@x',
  name: 'U',
  roles: [],
  permissions,
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  landing: 'dashboard',
  ...extra,
});
const company = (key: string, extra: Partial<Actor> = {}) => actorOf(role(key).permissions, extra);

describe('utility scope (from permission keys, fail closed)', () => {
  it('maps each company role to its own networks only', () => {
    expect(utilityTypesOf(role('water_company').permissions)).toEqual(['WATER']);
    expect(utilityTypesOf(role('electricity_company').permissions)).toEqual(['ELECTRICITY']);
    expect(utilityTypesOf(role('wastewater_company').permissions)).toEqual(['WASTEWATER', 'STORMWATER']);
    expect(utilityTypesOf(role('telecom_company').permissions)).toEqual(['TELECOMMUNICATIONS']);
    expect(utilityTypesOf(['networks.view'])).toEqual([]);
    expect(utilityTypesOf(['utilities.all'])).toHaveLength(5);
  });

  it('gives the company roles no building, damage, cost, heritage or user permissions', () => {
    for (const key of ['water_company', 'electricity_company', 'wastewater_company', 'telecom_company']) {
      const permissions = role(key).permissions;
      expect(permissions.filter((p) => /^(buildings|assessments|costs|heritage|users|roles|notes|export|records)\b/.test(p))).toEqual([]);
      expect(permissions).toEqual(expect.arrayContaining(['networks.view', 'networks.edit', 'map.view', 'dashboard.view']));
    }
    expect(canSeeTowers(company('telecom_company'))).toBe(true);
    expect(canSeeTowers(company('water_company'))).toBe(false);
    // Directors see towers through their own grant; a role with towers.view but no telecom network does not.
    expect(canSeeTowers(actorOf(['towers.view']))).toBe(false);
  });

  it('refuses another network with 403 and filters requested types', () => {
    const water = company('water_company');
    expect(canSeeUtility(water, 'WATER')).toBe(true);
    expect(() => demandUtility(water, 'ELECTRICITY')).toThrow(ForbiddenException);
    expect(visibleUtilityTypes(water, ['WATER', 'ELECTRICITY'] as const)).toEqual(['WATER']);
    expect(networkScope(water)).toEqual({ utilityType: { in: ['WATER'] } });
    // Area scoping still applies on top.
    expect(JSON.stringify(networkScope(company('water_company', { allAreas: false, districts: ['القلعة'] })))).toContain('"AND"');
  });
});

describe('utility scope on the endpoints', () => {
  it('GET /networks/geojson only returns the company network', async () => {
    const wheres: unknown[] = [];
    const prisma = {
      utilityNetwork: {
        findMany: async ({ where }: { where: unknown }) => {
          wheres.push(where);
          return [];
        },
      },
      networkNode: {
        findMany: async ({ where }: { where: unknown }) => {
          wheres.push(where);
          return [];
        },
        count: async () => 0,
      },
      networkSegment: {
        findMany: async ({ where }: { where: unknown }) => {
          wheres.push(where);
          return [];
        },
        count: async () => 0,
      },
      networkSourceMark: { findMany: async () => [] },
    };
    await new NetworksService(prisma as never).geojson(company('electricity_company'), { bbox: '37.14,36.18,37.2,36.22' });
    for (const where of wheres) expect(JSON.stringify(where)).toContain('"utilityType":{"in":["ELECTRICITY"]}');
  });

  it('outage analysis, what-if and critical refuse another network; the summary lists only the own one', async () => {
    const point = (x: number) => ({ type: 'Point', coordinates: [x, 0] });
    const node = (id: string, type: string, x: number, kind = 'JUNCTION') => ({
      id,
      externalId: id,
      nodeKind: kind,
      status: 'ACTIVE',
      condition: 'UNKNOWN',
      district: null,
      geometry: point(x),
      source: 'simulated',
      network: { utilityType: type, source: 'simulated' },
    });
    const prisma = {
      $queryRawUnsafe: async () => [{ network: 'v1', buildings: 'v1' }],
      networkNode: { findMany: async () => [node('w', 'WATER', 0, 'TANK'), node('e', 'ELECTRICITY', 1, 'SUBSTATION')] },
      networkSegment: { findMany: async () => [] },
      networkSourceMark: { findMany: async () => [] },
      building: { findMany: async () => [] },
    };
    const outage = new OutageService(prisma as never);
    const water = company('water_company');
    await expect(outage.analyse('ELECTRICITY', water)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(outage.analyse('ELECTRICITY', water, { segmentIds: [] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(outage.critical('ELECTRICITY', water)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await outage.analyse('WATER', water)).utilityType).toBe('WATER');
    expect((await outage.summary(water)).networks.map((row) => row.utilityType)).toEqual(['WATER']);
    expect((await outage.config(water)).networks.map((row) => row.utilityType)).toEqual(['WATER']);
  });

  it('network CRUD refuses a network of another type', async () => {
    const assets = new AssetsService({} as never);
    await expect(assets.createNetwork({ utilityType: 'ELECTRICITY', name: 'x' } as never, company('water_company'), {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('the dashboard hides building, damage and road figures from a utility company', async () => {
    const answers: unknown[][] = [
      [{ total: 3, assessed: 1, damaged: 1, severe: 0, destroyed: 0, heritage: 1, withDistrict: 0, withUse: 0, withCost: 1, averageDamage: 40 }],
      [{ tone: 'moderate', count: 1 }],
      [{ key: 'x', total: 3 }],
      [{ key: 'HOUSING', total: 3 }],
      [{ currency: 'USD', total: 10, buildings: 1 }],
      [{ id: 'b' }],
      [{ roads: 4, roadsAttention: 1, networks: 1, nodes: 2, segments: 3 }],
      [{ at: null }],
      [{ west: null, east: null, south: null, north: null }],
      [{ utilityType: 'WATER', networks: 1, nodes: 2, segments: 3, simulated: true }],
    ];
    let call = 0;
    const prisma = {
      $queryRaw: async () => answers[call++] ?? [],
      assessment: { count: async () => 0 },
      auditEvent: { findMany: async () => [] },
      user: { findMany: async () => [] },
    };
    const result = await new AssetsService(prisma as never).dashboard(company('water_company'));
    expect(result.buildings).toBeNull();
    expect(result.roads).toBeNull();
    expect(result.mostDamaged).toEqual([]);
    expect(result.byUse).toEqual([]);
    expect(result.networks).toMatchObject({ total: 1, byType: [{ utilityType: 'WATER' }] });
  });

  it('towers: only telecom (and directors); editing needs towers.edit; deleting also needs records.delete', async () => {
    const prisma = { telecomTower: { findMany: async () => [] } };
    const towers = new TowersService(prisma as never, { refresh: async () => undefined } as unknown as CoverageService);
    await expect(towers.list({}, company('water_company'))).rejects.toBeInstanceOf(ForbiddenException);
    expect((await towers.list({}, company('telecom_company'))).total).toBe(0);
    await expect(towers.remove('t', company('telecom_company'), {})).rejects.toBeInstanceOf(ForbiddenException);
    const coverage = new CoverageService({} as never);
    await expect(coverage.coverage(company('electricity_company'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(coverage.whatIf([], company('wastewater_company'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('access catalog sync', () => {
  it('applies each one-time grant once and records it, so a removed permission is not put back', async () => {
    const markers = new Set<string>();
    const granted: { roleId: string; permissionKey: string }[] = [];
    const roleQueries: unknown[] = [];
    const events: { type: string; details: { change: { cause: string; added: { key: string }[] } } }[] = [];
    const tx = {
      permission: { count: async () => 0, upsert: async () => undefined, deleteMany: async () => undefined, findMany: async () => [] },
      securityEvent: {
        create: async ({ data }: { data: (typeof events)[number] }) => {
          events.push(data);
        },
      },
      role: {
        findUnique: async ({ where }: { where: { key: string } }) => ({ id: SYSTEM_ROLES.find((item) => item.key === where.key)?.id ?? 'exists' }),
        update: async () => undefined,
        create: async () => undefined,
        findMany: async (args: { where: Record<string, unknown> }) => {
          // The first query looks for roles holding a permission dropped from the catalog: none here.
          if (JSON.stringify(args.where).includes('notIn')) return [];
          roleQueries.push(args);
          return [{ id: 'r1', key: 'custom', nameAr: 'دور', nameEn: 'Role', permissions: [] }];
        },
      },
      rolePermission: {
        findMany: async () => PERMISSION_KEYS.map((permissionKey) => ({ permissionKey })),
        createMany: async ({ data }: { data: typeof granted }) => {
          granted.push(...data);
        },
      },
      seedMarker: {
        findMany: async () => [...markers].map((recordId) => ({ recordId })),
        create: async ({ data }: { data: { recordId: string } }) => {
          markers.add(data.recordId);
        },
      },
    };
    const prisma = { $transaction: async (run: (client: typeof tx) => unknown) => run(tx) };
    const first = await syncAccessCatalog(prisma as never);
    expect(first.rolesAdded).toEqual([]);
    expect(first.grantsApplied).toHaveLength(3);
    expect(granted.filter((row) => row.roleId === 'r1' && row.permissionKey === 'utilities.all')).toHaveLength(1);
    // The utilities.all grant skips roles that already have a utility.* scope (the companies).
    expect(JSON.stringify(roleQueries[0])).toContain('utility.water');
    // Each grant that gave a role a permission is in the security log, with no actor and its cause.
    const grants = events.filter((event) => event.details.change.cause === 'ACCESS_GRANT');
    expect(grants).toHaveLength(3);
    expect(grants.every((event) => event.type === 'ROLE_PERMISSIONS_CHANGED' && event.details.change.added.length === 1)).toBe(true);
    // The administrator role already holds every permission: no catalog top-up to log.
    expect(events.filter((event) => event.details.change.cause === 'CATALOG_SYNC')).toEqual([]);
    const second = await syncAccessCatalog(prisma as never);
    expect(second.grantsApplied).toEqual([]);
    expect(events).toHaveLength(3);
  });
});
