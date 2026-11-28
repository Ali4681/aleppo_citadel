import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from '../access/access.js';
import { NetworksService } from './networks.service.js';
import { generateNetworks, NETWORKS, NETWORK_KINDS, type FeatureCollection, type MapMeta } from '../../prisma/network-generator.js';
import { buildRows, digest, SAMPLE_SOURCE } from '../../prisma/seed-networks.js';

const person = (extra: Partial<Actor> = {}): Actor => ({ id: 'u', email: 'u@aleppo.local', name: 'U', roles: [], permissions: ['networks.view'], allAreas: true, districts: [], mustChangePassword: false, landing: 'map', ...extra });

describe('GET /networks/geojson', () => {
  const calls: { model: string; where: unknown }[] = [];
  const network = { id: 'n1', name: 'Water network (sample data)', nameAr: 'شبكة المياه', utilityType: 'WATER', source: SAMPLE_SOURCE };
  const prisma = {
    utilityNetwork: { findMany: async () => [{ ...network, operator: null, status: 'ACTIVE', description: null }] },
    networkNode: { findMany: async ({ where }: { where: unknown }) => { calls.push({ model: 'node', where }); return [{ id: 'p1', networkId: 'n1', externalId: 'SIM-NODE:x', nodeKind: 'VALVE', name: null, status: 'ACTIVE', condition: 'UNKNOWN', district: null, elevationM: -1.35, source: SAMPLE_SOURCE, properties: { connections: 2 }, geometry: { type: 'Point', coordinates: [37.16, 36.2] }, network }]; } },
    networkSegment: { findMany: async ({ where }: { where: unknown }) => { calls.push({ model: 'segment', where }); return [{ id: 's1', networkId: 'n1', externalId: 'SIM-SEGMENT:y', assetKind: 'PIPE', name: 'شارع', status: 'ACTIVE', condition: 'UNKNOWN', district: null, fromNodeId: 'p1', toNodeId: 'p2', material: 'polyethylene', diameterMm: 110, lengthMeters: 31.5, depthMeters: 1.35, slopePercent: null, pressureBar: 3.1, voltageKv: null, phases: null, fiberCount: null, source: SAMPLE_SOURCE, properties: {}, geometry: { type: 'LineString', coordinates: [[37.16, 36.2], [37.161, 36.2]] }, network }]; } },
  };
  const service = new NetworksService(prisma as unknown as PrismaService);
  beforeEach(() => { calls.length = 0; });

  it('returns nodes and segments as GeoJSON, marked as sample data, with endpoints and attributes', async () => {
    const result = await service.geojson(person(), { bbox: '37.14,36.18,37.2,36.22' });
    expect(result.features.map((feature) => feature.geometry.type)).toEqual(['Point', 'LineString']);
    expect(result.features[1].properties).toMatchObject({ kind: 'network-segment', utilityType: 'WATER', sampleData: true, fromNodeId: 'p1', toNodeId: 'p2', diameterMm: 110, pressureBar: 3.1 });
    expect(result.networks[0].sampleData).toBe(true);
    expect(JSON.stringify(calls[0].where)).toContain('"maxLongitude":{"gte":37.14}');
  });

  it('filters by utility type and limits a field engineer to their neighbourhoods', async () => {
    await service.geojson(person({ allAreas: false, districts: ['القلعة'] }), { bbox: '37.14,36.18,37.2,36.22', types: service.parseTypes('water,electricity') });
    for (const call of calls) {
      expect(JSON.stringify(call.where)).toContain('"utilityType":{"in":["WATER","ELECTRICITY"]}');
      expect(JSON.stringify(call.where)).toContain('"district":{"in":["القلعة"]}');
    }
  });

  it('refuses unknown types and oversized or malformed boxes', async () => {
    expect(() => service.parseTypes('WATER,GAS')).toThrow(BadRequestException);
    await expect(service.geojson(person(), { bbox: '30,30,32,32' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.geojson(person(), { bbox: 'a,b,c,d' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('network generator (moved from the browser) and the seed rows', () => {
  const meta: MapMeta = { S: 1, W: 100, H: 100, lon0: 37, lat0: 36, kx: 1000, ky: 1000 };
  const line = (id: string, highway: string, coordinates: number[][], extra: Record<string, string> = {}) => ({ type: 'Feature' as const, id, properties: { highway, ...extra }, geometry: { type: 'LineString', coordinates: coordinates.map(([x, y]) => [meta.lon0 + x / meta.kx, meta.lat0 + y / meta.ky]) } });
  const roads: FeatureCollection = { type: 'FeatureCollection', features: [
    line('crossing', 'residential', [[-20, 20], [50, 20], [120, 20]]), line('branch', 'service', [[50, 20], [50, 80]]),
    line('duplicate', 'residential', [[50, 20], [-20, 20]]), line('bridge', 'primary', [[10, 10], [80, 80]], { bridge: 'yes' }),
  ] };
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

  it('is deterministic and keeps the previous behaviour (spans, duplicates, bridges, the mound)', () => {
    const data = generateNetworks(roads, meta);
    expect(generateNetworks(roads, meta)).toEqual(data);
    expect(data.edges).toHaveLength(24);
    expect(new Set(data.edges.map((edge) => edge.id)).size).toBe(data.edges.length);
    expect(data.nodes.filter((node) => node.connections === 3)).toHaveLength(4);
    expect(generateNetworks(roads, meta, () => 24).edges).toHaveLength(0);
    for (const kind of NETWORK_KINDS) expect(data.edges.some((edge) => edge.kind === kind)).toBe(true);
    for (const edge of data.edges.filter((item) => item.kind === 'sewer')) expect(edge.fromHeight).toBeGreaterThanOrEqual(edge.toHeight);
  });

  it('builds identical seed rows on every run, all marked simulated, with connected endpoints', () => {
    const first = buildRows(roads, empty, meta), second = buildRows(roads, empty, meta);
    expect(second).toEqual(first);
    expect(digest(first.segments as never)).toBe(digest(second.segments as never));
    expect(first.networks.map((network) => network.utilityType).sort()).toEqual(['ELECTRICITY', 'TELECOMMUNICATIONS', 'WASTEWATER', 'WATER']);
    expect([...first.networks, ...first.nodes, ...first.segments].every((row) => row.source === SAMPLE_SOURCE)).toBe(true);
    const nodeIds = new Set(first.nodes.map((node) => node.id));
    for (const segment of first.segments) { expect(nodeIds.has(segment.fromNodeId!)).toBe(true); expect(nodeIds.has(segment.toNodeId!)).toBe(true); }
    const electricity = first.segments.find((segment) => segment.networkId === first.networks.find((network) => network.utilityType === 'ELECTRICITY')!.id)!;
    expect(electricity).toMatchObject({ assetKind: 'OVERHEAD_LINE', voltageKv: 0.4, phases: 3 });
    const water = first.segments.find((segment) => segment.networkId === first.networks.find((network) => network.utilityType === 'WATER')!.id)!;
    expect(water.assetKind).toBe('PIPE');
    expect(Number(water.pressureBar)).toBeGreaterThanOrEqual(2.5);
    expect(NETWORKS.water.overhead).toBe(false);
  });
});
