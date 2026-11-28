import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { UtilityType } from '../generated/prisma/enums.js';
import { areaScope, type Actor } from '../access/access.js';
import { parseBbox, scoped } from '../assets/assets.service.js';

export const UTILITY_TYPES = Object.values(UtilityType) as UtilityType[];
const num = (value: unknown) => (value == null ? null : Number(value));

/**
 * Utility networks as GeoJSON for the 3D map and for export: nodes as Points, segments as LineStrings, with the
 * network's type and the fields the map and the export show. Limited to the actor's neighbourhoods. Records written
 * by prisma/seed-networks.ts carry source = "simulated" and sampleData: true.
 */
@Injectable()
export class NetworksService {
  constructor(private readonly prisma: PrismaService) {}

  parseTypes(raw?: string): UtilityType[] {
    if (!raw) return UTILITY_TYPES;
    const types = raw.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean);
    const unknown = types.filter((value) => !UTILITY_TYPES.includes(value as UtilityType));
    if (unknown.length) throw new BadRequestException(`Unknown utility type: ${unknown.join(', ')}. Use ${UTILITY_TYPES.join(', ')}.`);
    return types as UtilityType[];
  }

  async geojson(actor: Actor, options: { bbox?: string; types?: UtilityType[]; limit?: number }) {
    const box = options.bbox ? parseBbox(options.bbox) : null;
    const overlaps = box ? { maxLongitude: { gte: box[0] }, minLongitude: { lte: box[2] }, maxLatitude: { gte: box[1] }, minLatitude: { lte: box[3] } } : {};
    const network = { is: { deletedAt: null, utilityType: { in: options.types ?? UTILITY_TYPES } } };
    const take = options.limit ?? 50_000;
    const include = { network: { select: { id: true, name: true, nameAr: true, utilityType: true, source: true } } } as const;
    const [networks, nodes, segments] = await Promise.all([
      this.prisma.utilityNetwork.findMany({ where: { deletedAt: null, utilityType: { in: options.types ?? UTILITY_TYPES } }, select: { id: true, name: true, nameAr: true, utilityType: true, operator: true, status: true, source: true, description: true }, orderBy: { utilityType: 'asc' } }),
      this.prisma.networkNode.findMany({ where: scoped({ ...overlaps, deletedAt: null, network }, actor), include, orderBy: { id: 'asc' }, take }),
      this.prisma.networkSegment.findMany({ where: scoped({ ...overlaps, deletedAt: null, network }, actor), include, orderBy: { id: 'asc' }, take }),
    ]);
    const used = new Set([...nodes.map((node) => node.networkId), ...segments.map((segment) => segment.networkId)]);
    const sample = (own: string | null, parent: string | null) => (own ?? parent) === 'simulated';
    return {
      type: 'FeatureCollection',
      networks: networks.filter((item) => !areaScope(actor) || used.has(item.id)).map((item) => ({ ...item, sampleData: item.source === 'simulated' })),
      truncated: nodes.length === take || segments.length === take,
      features: [
        ...nodes.map((item) => ({
          type: 'Feature', id: item.id, geometry: item.geometry,
          properties: {
            kind: 'network-node', assetId: item.id, externalId: item.externalId, networkId: item.networkId, networkName: item.network.name, networkNameAr: item.network.nameAr,
            utilityType: item.network.utilityType, nodeKind: item.nodeKind, name: item.name, status: item.status, condition: item.condition, district: item.district,
            elevationM: num(item.elevationM), source: item.source ?? item.network.source, sampleData: sample(item.source, item.network.source), attributes: item.properties ?? null,
          },
        })),
        ...segments.map((item) => ({
          type: 'Feature', id: item.id, geometry: item.geometry,
          properties: {
            kind: 'network-segment', assetId: item.id, externalId: item.externalId, networkId: item.networkId, networkName: item.network.name, networkNameAr: item.network.nameAr,
            utilityType: item.network.utilityType, assetKind: item.assetKind, name: item.name, status: item.status, condition: item.condition, district: item.district,
            fromNodeId: item.fromNodeId, toNodeId: item.toNodeId, material: item.material, diameterMm: num(item.diameterMm), lengthMeters: num(item.lengthMeters),
            depthMeters: num(item.depthMeters), slopePercent: num(item.slopePercent), pressureBar: num(item.pressureBar), voltageKv: num(item.voltageKv), phases: item.phases,
            fiberCount: item.fiberCount, source: item.source ?? item.network.source, sampleData: sample(item.source, item.network.source), attributes: item.properties ?? null,
          },
        })),
      ],
    };
  }
}
