import { OutageService } from './outage.service.js';
import type { Actor } from '../../access/access.js';

const point = (x: number) => ({ type: 'Point', coordinates: [x, 0] });
const line = (a: number, b: number) => ({
  type: 'LineString',
  coordinates: [
    [a, 0],
    [b, 0],
  ],
});
const network = { utilityType: 'WATER', source: 'simulated' };
const node = (id: string, x: number, extra: Record<string, unknown> = {}) => ({
  id,
  externalId: id,
  nodeKind: 'JUNCTION',
  status: 'ACTIVE',
  condition: 'UNKNOWN',
  district: null,
  geometry: point(x),
  source: 'simulated',
  network,
  ...extra,
});
const segment = (id: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({
  id,
  externalId: id,
  fromNodeId: from,
  toNodeId: to,
  status: 'ACTIVE',
  condition: 'UNKNOWN',
  district: null,
  lengthMeters: 100,
  geometry: line(0, 1),
  source: 'simulated',
  network,
  ...extra,
});
const actor = {
  id: 'a',
  email: 'a@x',
  name: 'a',
  roles: [],
  permissions: ['networks.view', 'utilities.all'],
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  landing: 'dashboard',
} as unknown as Actor;

describe('OutageService', () => {
  // tank — a — b ×(maintenance) c — d   and   a — p (PLANNED) — e,  island x — y without a source.
  const nodes = [
    node('tank', 0, { nodeKind: 'TANK' }),
    node('a', 1),
    node('b', 2),
    node('c', 3),
    node('d', 4),
    node('p', 5, { status: 'PLANNED' }),
    node('e', 6),
    node('x', 7),
    node('y', 8),
  ];
  const segments = [
    segment('s1', 'tank', 'a'),
    segment('s2', 'a', 'b'),
    segment('s3', 'b', 'c', { status: 'UNDER_MAINTENANCE' }),
    segment('s4', 'c', 'd'),
    segment('s5', 'a', 'p'),
    segment('s6', 'p', 'e'),
    segment('s7', 'a', 'e', { status: 'PLANNED' }),
    segment('s8', 'x', 'y'),
  ];
  // Each building is a small square beside one node (a, d, y), so the service links it to that node.
  const square = (x: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x + 0.0001, -0.0001],
        [x + 0.0003, -0.0001],
        [x + 0.0003, 0.0001],
        [x + 0.0001, 0.0001],
        [x + 0.0001, -0.0001],
      ],
    ],
  });
  const buildings = [
    { id: 'B-a', x: 1 },
    { id: 'B-d', x: 4 },
    { id: 'B-y', x: 8 },
  ];
  let version = 'v1';
  const prisma = {
    $queryRawUnsafe: async () => [{ network: 'v1', buildings: version }],
    networkNode: { findMany: async () => nodes },
    networkSegment: { findMany: async () => segments },
    networkSourceMark: { findMany: async () => [] },
    building: { findMany: async () => buildings.map(({ id, x }) => ({ id, externalId: id, district: null, geometry: square(x) })) },
  };
  const service = new OutageService(prisma as never);

  it('leaves PLANNED nodes and segments out of the graph, the counts and the km', async () => {
    const result = await service.analyse('WATER', actor);
    expect(result.sourceMode).toBe('sources');
    expect(result.counts.nodes).toBe(8); // p is not built
    expect(result.counts.segments).toBe(5); // s5, s6 (end at p) and s7 (planned) are out
    expect(result.counts.kmTotal).toBe(0.5);
    expect(result.brokenSegmentIds).toEqual(['s3']);
  });

  it('counts only what a source reached before the breaks as without service; islands are not covered', async () => {
    const result = await service['compute']('WATER', actor, null);
    expect(result.cutOffNodeIds).toEqual(['c', 'd']);
    // e is only joined through the planned node, x — y never had a source: a data gap, not an outage.
    expect(result.uncoveredNodeIds.sort()).toEqual(['e', 'x', 'y']);
    expect(result.uncoveredSegmentIds).toEqual(['s8']);
    expect(result.affectedBuildings.map((building) => building.id)).toEqual(['B-d']);
    expect(result.affectedBuildings[0].causes.segmentIds).toEqual(['s3']);
    expect(result.notCoveredBuildingIds).toEqual(['B-y']);
    expect(result.counts.kmWithoutService).toBe(0.2); // s3 broken + s4 cut off; the island's s8 is not counted
    // The public response keeps only the counts of the island parts.
    const response = await service.analyse('WATER', actor);
    expect(response).not.toHaveProperty('notCoveredBuildingIds');
    expect(response).not.toHaveProperty('uncoveredNodeIds');
    expect(response.counts).toMatchObject({ uncoveredNodes: 3, buildingsNotCovered: 1 });
    expect((await service.summary(actor)).buildingsNotCovered).toBe(1);
  });

  it('links a building added while the server runs, with no restart or link rebuild', async () => {
    buildings.push({ id: 'B-c', x: 3 });
    version = 'v2';
    try {
      const result = await service['compute']('WATER', actor, null);
      expect(result.affectedBuildings.map((building) => building.id).sort()).toEqual(['B-c', 'B-d']);
    } finally {
      buildings.pop();
      version = 'v3';
    }
  });

  it("gives each building's status: available, cut off with the cause, or not covered", async () => {
    const status = async (id: string) => (await service.building(id, actor)).services[0];
    expect((await status('B-a')).status).toBe('available');
    expect(await status('B-d')).toMatchObject({ status: 'cutOff', causes: { segments: [{ id: 's3' }] } });
    expect((await status('B-y')).status).toBe('notCovered');
  });

  it('analyses everything with no district for an all-areas actor, and nothing of it for an area-limited one', async () => {
    const limited = { ...actor, allAreas: false, districts: ['القلعة'] } as Actor;
    const all = await service['compute']('WATER', actor, null);
    expect(all.cutOffNodeIds).toEqual(['c', 'd']);
    expect(all.brokenSegmentIds).toEqual(['s3']);
    expect(all.counts.buildingsLinked).toBe(3);
    expect((await service.critical('WATER', actor)).total).toBeGreaterThan(0);
    const scoped = await service['compute']('WATER', limited, null);
    expect(scoped.cutOffNodeIds).toEqual([]);
    expect(scoped.brokenSegmentIds).toEqual([]);
    expect(scoped.counts).toMatchObject({ buildingsLinked: 0, buildingsWithoutService: 0, kmTotal: 0 });
    expect((await service.critical('WATER', limited)).total).toBe(0);
    expect((await service.summary(limited)).buildingsWithoutService).toBe(0);
    await expect(service.building('B-a', limited)).rejects.toThrow('Building not found.');
  });
});
