import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { UtilityType } from '../generated/prisma/enums.js';
import { areaScope, visibleUtilityTypes, type Actor } from '../access/access.js';
import { parseBbox, scoped } from '../assets/assets.service.js';
import { SOURCE_KINDS } from './outage/outage.config.js';

export const UTILITY_TYPES = Object.values(UtilityType) as UtilityType[];
const num = (value: unknown) => (value == null ? null : Number(value));

/**
 * Utility networks as GeoJSON for the 3D map and for export: nodes as Points, segments as LineStrings, with the
 * network's type and the fields the map and the export show. Limited to the actor's neighbourhoods; an actor with
 * every area (allAreas) also gets the rows with no neighbourhood. Records written
 * by prisma/seed-networks.ts carry source = "simulated" and sampleData: true.
 */
@Injectable()
export class NetworksService {
  constructor(private readonly prisma: PrismaService) {}

  parseTypes(raw?: string): UtilityType[] {
    if (!raw) return UTILITY_TYPES;
    const types = raw
      .split(',')
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean);
    const unknown = types.filter((value) => !UTILITY_TYPES.includes(value as UtilityType));
    if (unknown.length) throw new BadRequestException(`Unknown utility type: ${unknown.join(', ')}. Use ${UTILITY_TYPES.join(', ')}.`);
    return types as UtilityType[];
  }

  async geojson(actor: Actor, options: { bbox?: string; types?: UtilityType[]; limit?: number }) {
    const box = options.bbox ? parseBbox(options.bbox) : null;
    // Only the networks of the actor's utility scope (a utility company sees its own network only).
    const types = visibleUtilityTypes(actor, options.types ?? UTILITY_TYPES);
    const overlaps = box ? { maxLongitude: { gte: box[0] }, minLongitude: { lte: box[2] }, maxLatitude: { gte: box[1] }, minLatitude: { lte: box[3] } } : {};
    const network = { is: { deletedAt: null, utilityType: { in: types } } };
    const take = options.limit ?? 50_000;
    const include = { network: { select: { id: true, name: true, nameAr: true, utilityType: true, source: true } } } as const;
    const limited = areaScope(actor) !== null;
    // Rows with no neighbourhood yet (db:assign-districts not run) are hidden from an area-limited actor; the count lets the
    // map say so instead of "no networks". Not counted for an actor who sees every area: they get those rows.
    const unassigned = { ...overlaps, deletedAt: null, network, district: null };
    const [networks, nodes, segments, marks, unassignedNodes, unassignedSegments] = await Promise.all([
      this.prisma.utilityNetwork.findMany({
        where: { deletedAt: null, utilityType: { in: types } },
        select: { id: true, name: true, nameAr: true, utilityType: true, operator: true, status: true, source: true, description: true },
        orderBy: { utilityType: 'asc' },
      }),
      this.prisma.networkNode.findMany({ where: scoped({ ...overlaps, deletedAt: null, network }, actor), include, orderBy: { id: 'asc' }, take }),
      this.prisma.networkSegment.findMany({ where: scoped({ ...overlaps, deletedAt: null, network }, actor), include, orderBy: { id: 'asc' }, take }),
      this.prisma.networkSourceMark.findMany({ select: { nodeId: true } }),
      limited ? this.prisma.networkNode.count({ where: unassigned }) : 0,
      limited ? this.prisma.networkSegment.count({ where: unassigned }) : 0,
    ]);
    const marked = new Set(marks.map((mark) => mark.nodeId));
    /** Feeds its network: a configured source kind (outage.config.ts) or marked by an administrator. */
    const isSource = (node: { id: string; nodeKind: string; network: { utilityType: UtilityType } }) =>
      marked.has(node.id) || (SOURCE_KINDS[node.network.utilityType] as readonly string[]).includes(node.nodeKind);
    const used = new Set([...nodes.map((node) => node.networkId), ...segments.map((segment) => segment.networkId)]);
    const sample = (own: string | null, parent: string | null) => (own ?? parent) === 'simulated';
    return {
      type: 'FeatureCollection',
      networks: networks.filter((item) => !limited || used.has(item.id)).map((item) => ({ ...item, sampleData: item.source === 'simulated' })),
      truncated: nodes.length === take || segments.length === take,
      /** Nodes and segments in the box hidden from an area-limited actor because they have no neighbourhood yet (0 otherwise). */
      unassignedHidden: unassignedNodes + unassignedSegments,
      features: [
        ...nodes.map((item) => ({
          type: 'Feature',
          id: item.id,
          geometry: item.geometry,
          properties: {
            kind: 'network-node',
            assetId: item.id,
            externalId: item.externalId,
            networkId: item.networkId,
            networkName: item.network.name,
            networkNameAr: item.network.nameAr,
            utilityType: item.network.utilityType,
            nodeKind: item.nodeKind,
            isSource: isSource(item),
            name: item.name,
            status: item.status,
            condition: item.condition,
            district: item.district,
            elevationM: num(item.elevationM),
            source: item.source ?? item.network.source,
            sampleData: sample(item.source, item.network.source),
            attributes: item.properties ?? null,
          },
        })),
        ...segments.map((item) => ({
          type: 'Feature',
          id: item.id,
          geometry: item.geometry,
          properties: {
            kind: 'network-segment',
            assetId: item.id,
            externalId: item.externalId,
            networkId: item.networkId,
            networkName: item.network.name,
            networkNameAr: item.network.nameAr,
            utilityType: item.network.utilityType,
            assetKind: item.assetKind,
            name: item.name,
            status: item.status,
            condition: item.condition,
            district: item.district,
            fromNodeId: item.fromNodeId,
            toNodeId: item.toNodeId,
            material: item.material,
            diameterMm: num(item.diameterMm),
            lengthMeters: num(item.lengthMeters),
            depthMeters: num(item.depthMeters),
            slopePercent: num(item.slopePercent),
            pressureBar: num(item.pressureBar),
            voltageKv: num(item.voltageKv),
            phases: item.phases,
            fiberCount: item.fiberCount,
            source: item.source ?? item.network.source,
            sampleData: sample(item.source, item.network.source),
            attributes: item.properties ?? null,
          },
        })),
      ],
    };
  }
}
