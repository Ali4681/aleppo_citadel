import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UtilityType } from '../../generated/prisma/enums.js';
import { canSeeUtility, demandUtility, inScope, roleKeys, type Actor } from '../../access/access.js';
import { computeLinks } from './links.js';
import { bridges, buildGraph, causes, reach, type Broken, type Graph, type Reach } from './graph.js';
import { FLOWS_TO_SOURCE, LINK_MAX_DISTANCE_M, NOT_BUILT_STATUSES, OUT_OF_SERVICE_CONDITIONS, OUT_OF_SERVICE_STATUSES, SOURCE_KINDS } from './outage.config.js';

const TYPES = Object.values(UtilityType) as UtilityType[];
type Point = [number, number];

/** One utility type's network as a graph, with what the analysis needs per node and segment. Rebuilt when data changes. */
type Network = {
  type: UtilityType;
  graph: Graph;
  sampleData: boolean;
  nodeId: string[];
  nodeIndex: Map<string, number>;
  nodeExternal: (string | null)[];
  nodeKind: string[];
  nodeDistrict: (string | null)[];
  nodePoint: (Point | null)[];
  isSource: Uint8Array;
  marked: Uint8Array;
  segId: string[];
  segIndex: Map<string, number>;
  segExternal: (string | null)[];
  segDistrict: (string | null)[];
  segLength: Float64Array;
  segMid: (Point | null)[];
  /** Out of service now (status/condition), the base of every analysis. */
  current: Broken;
  /** The current-state result, computed once per version. */
  now: Reach;
};
type BuildingRows = { id: string[]; index: Map<string, number>; externalId: (string | null)[]; district: (string | null)[]; geometry: unknown[] };
type Buildings = BuildingRows & {
  /** Per type: [building index, node id, distance] links. */
  links: Map<UtilityType, { building: number; nodeId: string; distanceM: number }[]>;
  computedAt: Date | null;
};
export type Breaks = { segmentIds?: string[]; nodeIds?: string[]; includeCurrent?: boolean };

const lengthOf = (coordinates: number[][]) => {
  let total = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const [lon1, lat1] = coordinates[i - 1],
      [lon2, lat2] = coordinates[i];
    const x = (((lon2 - lon1) * Math.PI) / 180) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180),
      y = ((lat2 - lat1) * Math.PI) / 180;
    total += Math.hypot(x, y) * 6_371_008.8;
  }
  return total;
};
const midpoint = (coordinates: number[][]): Point | null => {
  if (!coordinates.length) return null;
  const half = lengthOf(coordinates) / 2;
  let walked = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const piece = lengthOf([coordinates[i - 1], coordinates[i]]);
    if (walked + piece >= half && piece > 0) {
      const t = (half - walked) / piece;
      return [coordinates[i - 1][0] + (coordinates[i][0] - coordinates[i - 1][0]) * t, coordinates[i - 1][1] + (coordinates[i][1] - coordinates[i - 1][1]) * t];
    }
    walked += piece;
  }
  return [coordinates[0][0], coordinates[0][1]];
};
const out = (status: string, condition: string) =>
  (OUT_OF_SERVICE_STATUSES as readonly string[]).includes(status) || (OUT_OF_SERVICE_CONDITIONS as readonly string[]).includes(condition);

/**
 * Network outage analysis: which nodes and buildings lose service when segments or nodes are out of service, now
 * (current state) or with parts the user breaks (what-if, nothing saved), and which segments are critical (bridges).
 * The graphs are cached and rebuilt when nodes, segments, networks, source marks or buildings change; building links
 * are computed here and follow new or moved buildings and nodes without a restart. Results
 * are limited to the actor's neighbourhoods: nodes, segments and buildings outside them are counted out.
 */
@Injectable()
export class OutageService {
  private networks: { version: string; value: Promise<Map<UtilityType, Network>> } | null = null;
  private buildingCache: { version: string; value: Promise<BuildingRows> } | null = null;
  /** Building ↔ node links, computed here from the cached buildings and built nodes, so new or moved ones count at once. */
  private linkCache: { rows: BuildingRows; key: string; value: Buildings } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /* ---------------- caches ---------------- */

  private async versions() {
    const [row] = await this.prisma.$queryRawUnsafe<{ network: string; buildings: string }[]>(`
      SELECT (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "NetworkNode") || '|' ||
             (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "NetworkSegment") || '|' ||
             (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "UtilityNetwork") || '|' ||
             (SELECT count(*) || ':' || coalesce(max("createdAt")::text, '') FROM "network_sources") AS network,
             (SELECT count(*) || ':' || coalesce(max("updatedAt")::text, '') FROM "Building") AS buildings`);
    return row;
  }

  private async load(): Promise<{ networks: Map<UtilityType, Network>; buildings: Buildings }> {
    const version = await this.versions();
    if (this.networks?.version !== version.network) {
      const value = this.loadNetworks();
      this.networks = { version: version.network, value };
      value.catch(() => {
        if (this.networks?.value === value) this.networks = null;
      });
    }
    if (this.buildingCache?.version !== version.buildings) {
      const value = this.loadBuildings();
      this.buildingCache = { version: version.buildings, value };
      value.catch(() => {
        if (this.buildingCache?.value === value) this.buildingCache = null;
      });
    }
    const [networks, rows] = await Promise.all([this.networks!.value, this.buildingCache!.value]);
    return { networks, buildings: this.linked(rows, networks) };
  }

  /** Links each building to the nearest built node of each type within LINK_MAX_DISTANCE_M; recomputed only when buildings or node positions change. */
  private linked(rows: BuildingRows, networks: Map<UtilityType, Network>): Buildings {
    const nodes = [...networks.values()].flatMap((network) =>
      network.nodeId.flatMap((id, index) => {
        const point = network.nodePoint[index];
        return point ? [{ id, type: network.type, lon: point[0], lat: point[1] }] : [];
      }),
    );
    const key = nodes.map((node) => `${node.id}:${node.lon}:${node.lat}`).join('|');
    if (this.linkCache?.rows === rows && this.linkCache.key === key) return this.linkCache.value;
    const links = new Map<UtilityType, { building: number; nodeId: string; distanceM: number }[]>();
    for (const link of computeLinks(
      rows.id.map((id, position) => ({ id, geometry: rows.geometry[position] as never })),
      nodes,
      LINK_MAX_DISTANCE_M,
    )) {
      const list = links.get(link.utilityType as UtilityType) ?? [];
      links.set(link.utilityType as UtilityType, list);
      list.push({ building: rows.index.get(link.buildingId)!, nodeId: link.nodeId, distanceM: link.distanceM });
    }
    const value: Buildings = { ...rows, links, computedAt: new Date() };
    this.linkCache = { rows, key, value };
    return value;
  }

  private async loadNetworks() {
    const alive = { deletedAt: null, network: { deletedAt: null } } as const;
    const built = (row: { status: string }) => !(NOT_BUILT_STATUSES as readonly string[]).includes(row.status);
    const [allNodes, allSegments, marks] = await Promise.all([
      this.prisma.networkNode.findMany({
        where: alive,
        select: {
          id: true,
          externalId: true,
          nodeKind: true,
          status: true,
          condition: true,
          district: true,
          geometry: true,
          source: true,
          network: { select: { utilityType: true, source: true } },
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.networkSegment.findMany({
        where: alive,
        select: {
          id: true,
          externalId: true,
          fromNodeId: true,
          toNodeId: true,
          status: true,
          condition: true,
          district: true,
          lengthMeters: true,
          geometry: true,
          source: true,
          network: { select: { utilityType: true, source: true } },
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.networkSourceMark.findMany({ select: { nodeId: true } }),
    ]);
    // Not built yet (PLANNED): out of the graph entirely; a segment ending at such a node goes with it (below).
    const nodes = allNodes.filter(built),
      segments = allSegments.filter(built);
    const markedIds = new Set(marks.map((mark) => mark.nodeId));
    const result = new Map<UtilityType, Network>();
    for (const type of TYPES) {
      const typeNodes = nodes.filter((node) => node.network.utilityType === type);
      if (!typeNodes.length) continue;
      const nodeIndex = new Map(typeNodes.map((node, index) => [node.id, index]));
      const typeSegments = segments.filter(
        (segment) =>
          segment.network.utilityType === type &&
          segment.fromNodeId &&
          segment.toNodeId &&
          nodeIndex.has(segment.fromNodeId) &&
          nodeIndex.has(segment.toNodeId),
      );
      const graph = buildGraph(
        typeNodes.length,
        typeSegments.map((segment) => [nodeIndex.get(segment.fromNodeId!)!, nodeIndex.get(segment.toNodeId!)!] as const),
      );
      const marked = new Uint8Array(typeNodes.map((node) => (markedIds.has(node.id) ? 1 : 0)));
      const isSource = new Uint8Array(
        typeNodes.map((node, index) => (marked[index] || (SOURCE_KINDS[type] as readonly string[]).includes(node.nodeKind) ? 1 : 0)),
      );
      const current: Broken = {
        edges: new Uint8Array(typeSegments.map((segment) => (out(segment.status, segment.condition) ? 1 : 0))),
        nodes: new Uint8Array(typeNodes.map((node) => (out(node.status, node.condition) ? 1 : 0))),
      };
      const coordinatesOf = (geometry: unknown) => {
        const shape = geometry as { type?: string; coordinates?: unknown } | null;
        return shape?.type === 'LineString'
          ? (shape.coordinates as number[][])
          : shape?.type === 'MultiLineString'
            ? (shape.coordinates as number[][][]).flat()
            : [];
      };
      result.set(type, {
        type,
        graph,
        sampleData: [...typeNodes, ...typeSegments].some((item) => (item.source ?? item.network.source) === 'simulated'),
        nodeId: typeNodes.map((node) => node.id),
        nodeIndex,
        nodeExternal: typeNodes.map((node) => node.externalId),
        nodeKind: typeNodes.map((node) => node.nodeKind),
        nodeDistrict: typeNodes.map((node) => node.district),
        nodePoint: typeNodes.map((node) => {
          const shape = node.geometry as { type?: string; coordinates?: number[] } | null;
          return shape?.type === 'Point' && shape.coordinates ? [shape.coordinates[0], shape.coordinates[1]] : null;
        }),
        isSource,
        marked,
        segId: typeSegments.map((segment) => segment.id),
        segIndex: new Map(typeSegments.map((segment, index) => [segment.id, index])),
        segExternal: typeSegments.map((segment) => segment.externalId),
        segDistrict: typeSegments.map((segment) => segment.district),
        segLength: new Float64Array(
          typeSegments.map((segment) => (segment.lengthMeters != null ? Number(segment.lengthMeters) : lengthOf(coordinatesOf(segment.geometry)))),
        ),
        segMid: typeSegments.map((segment) => midpoint(coordinatesOf(segment.geometry))),
        current,
        now: reach(graph, isSource, current),
      });
    }
    return result;
  }

  private async loadBuildings(): Promise<BuildingRows> {
    const rows = await this.prisma.building.findMany({
      where: { deletedAt: null },
      select: { id: true, externalId: true, district: true, geometry: true },
      orderBy: { id: 'asc' },
    });
    return {
      id: rows.map((row) => row.id),
      index: new Map(rows.map((row, position) => [row.id, position])),
      externalId: rows.map((row) => row.externalId),
      district: rows.map((row) => row.district),
      geometry: rows.map((row) => row.geometry),
    };
  }

  private async network(type: string, actor: Actor) {
    if (!TYPES.includes(type as UtilityType)) throw new BadRequestException(`Unknown utility type: ${type}. Use ${TYPES.join(', ')}.`);
    // A utility company only analyses its own network.
    demandUtility(actor, type);
    const { networks, buildings } = await this.load();
    const network = networks.get(type as UtilityType);
    if (!network) throw new NotFoundException({ message: `There is no ${type} network data.`, code: 'NO_NETWORK' });
    return { network, buildings };
  }

  /* ---------------- analysis ---------------- */

  private breaksFor(network: Network, breaks: Breaks | null): Broken {
    const includeCurrent = breaks?.includeCurrent ?? true;
    const broken: Broken = includeCurrent
      ? { edges: network.current.edges.slice(), nodes: network.current.nodes.slice() }
      : { edges: new Uint8Array(network.graph.m), nodes: new Uint8Array(network.graph.n) };
    const unknown: string[] = [];
    for (const id of breaks?.segmentIds ?? []) {
      const index = network.segIndex.get(id);
      if (index === undefined) unknown.push(id);
      else broken.edges[index] = 1;
    }
    for (const id of breaks?.nodeIds ?? []) {
      const index = network.nodeIndex.get(id);
      if (index === undefined) unknown.push(id);
      else broken.nodes[index] = 1;
    }
    if (unknown.length)
      throw new BadRequestException({
        message: `These ids are not ${network.type} segments or nodes: ${unknown.slice(0, 10).join(', ')}.`,
        code: 'UNKNOWN_PARTS',
        ids: unknown,
      });
    return broken;
  }

  /**
   * The analysis of one network: current state (breaks null) or what-if. Nothing is saved. The ids of island nodes
   * and of the buildings linked only to them (thousands on the simulated data) stay on the server: the response
   * carries their counts.
   */
  async analyse(type: string, actor: Actor, breaks: Breaks | null = null) {
    const { notCoveredBuildingIds, uncoveredNodeIds, ...result } = await this.compute(type, actor, breaks);
    void notCoveredBuildingIds;
    void uncoveredNodeIds;
    return result;
  }

  private async compute(type: string, actor: Actor, breaks: Breaks | null) {
    const started = performance.now();
    const { network, buildings } = await this.network(type, actor);
    const whatIf = Boolean(breaks && ((breaks.segmentIds?.length ?? 0) + (breaks.nodeIds?.length ?? 0) > 0 || breaks.includeCurrent === false));
    const broken = whatIf ? this.breaksFor(network, breaks) : network.current;
    const result = whatIf ? reach(network.graph, network.isSource, broken) : network.now;
    const why = causes(network.graph, result.served, broken, 5, result.covered);
    const { graph } = network;
    const nodeVisible = (v: number) => inScope(actor, network.nodeDistrict[v]),
      segVisible = (e: number) => inScope(actor, network.segDistrict[e]);

    const cutOffNodeIds: string[] = [],
      brokenNodeIds: string[] = [],
      uncoveredNodeIds: string[] = [];
    for (let v = 0; v < graph.n; v += 1) {
      if (!nodeVisible(v)) continue;
      if (broken.nodes[v]) brokenNodeIds.push(network.nodeId[v]);
      else if (!result.covered[v]) uncoveredNodeIds.push(network.nodeId[v]);
      else if (!result.served[v]) cutOffNodeIds.push(network.nodeId[v]);
    }
    const brokenSegmentIds: string[] = [],
      cutOffSegmentIds: string[] = [],
      uncoveredSegmentIds: string[] = [],
      reversed: string[] = [];
    let metresOut = 0,
      metresTotal = 0;
    for (let e = 0; e < graph.m; e += 1) {
      if (!segVisible(e)) continue;
      const a = graph.edgeFrom[e],
        b = graph.edgeTo[e];
      metresTotal += network.segLength[e];
      if (broken.edges[e]) {
        brokenSegmentIds.push(network.segId[e]);
        metresOut += network.segLength[e];
        continue;
      }
      // An island no source reaches even intact: a data gap, drawn neutral and not counted as without service.
      if (!result.covered[a] || !result.covered[b]) {
        uncoveredSegmentIds.push(network.segId[e]);
        continue;
      }
      if (!result.served[a] || !result.served[b]) {
        cutOffSegmentIds.push(network.segId[e]);
        metresOut += network.segLength[e];
        continue;
      }
      // Flow runs from the lower BFS depth to the higher one (toward the sources in drainage networks).
      const forward = result.depth[a] <= result.depth[b];
      if (forward === FLOWS_TO_SOURCE[network.type]) reversed.push(network.segId[e]);
    }

    let linked = 0;
    const notCovered: string[] = [];
    const affected: {
      id: string;
      externalId: string | null;
      nodeId: string;
      nodeExternalId: string | null;
      causes: { segmentIds: string[]; nodeIds: string[] };
    }[] = [];
    for (const link of buildings.links.get(network.type) ?? []) {
      if (!inScope(actor, buildings.district[link.building])) continue;
      const v = network.nodeIndex.get(link.nodeId);
      if (v === undefined) continue;
      linked += 1;
      if (!result.covered[v]) {
        notCovered.push(buildings.id[link.building]);
        continue;
      }
      if (result.served[v] && !broken.nodes[v]) continue;
      const cause = why.get(v);
      affected.push({
        id: buildings.id[link.building],
        externalId: buildings.externalId[link.building],
        nodeId: link.nodeId,
        nodeExternalId: network.nodeExternal[v],
        causes: { segmentIds: (cause?.edges ?? []).map((e) => network.segId[e]), nodeIds: (cause?.nodes ?? []).map((n) => network.nodeId[n]) },
      });
    }
    const sources = network.isSource.reduce((sum, value) => sum + value, 0);
    return {
      utilityType: network.type,
      mode: whatIf ? ('whatIf' as const) : ('current' as const),
      sourceMode: result.mode,
      sources,
      sampleData: network.sampleData,
      flowsToSource: FLOWS_TO_SOURCE[network.type],
      counts: {
        nodes: graph.n,
        segments: graph.m,
        cutOffNodes: cutOffNodeIds.length,
        brokenNodes: brokenNodeIds.length,
        brokenSegments: brokenSegmentIds.length,
        cutOffSegments: cutOffSegmentIds.length,
        uncoveredNodes: uncoveredNodeIds.length,
        uncoveredSegments: uncoveredSegmentIds.length,
        buildingsNotCovered: notCovered.length,
        buildingsLinked: linked,
        buildingsWithoutService: affected.length,
        kmWithoutService: Math.round(metresOut) / 1000,
        kmTotal: Math.round(metresTotal) / 1000,
      },
      brokenSegmentIds,
      brokenNodeIds,
      cutOffNodeIds,
      cutOffSegmentIds,
      uncoveredNodeIds,
      uncoveredSegmentIds,
      reversedSegmentIds: reversed,
      affectedBuildings: affected,
      notCoveredBuildingIds: notCovered,
      linksComputedAt: buildings.computedAt,
      tookMs: Math.round(performance.now() - started),
    };
  }

  /** Current state of every network with data: counts only (the dashboard KPI and the panel's overview). */
  async summary(actor: Actor) {
    const { networks, buildings } = await this.load();
    const without = new Set<string>(),
      notCovered = new Set<string>();
    const rows = [];
    for (const type of networks.keys()) {
      if (!canSeeUtility(actor, type)) continue;
      const result = await this.compute(type, actor, null);
      for (const building of result.affectedBuildings) without.add(building.id);
      for (const id of result.notCoveredBuildingIds) notCovered.add(id);
      rows.push({ utilityType: type, sourceMode: result.sourceMode, sources: result.sources, sampleData: result.sampleData, counts: result.counts });
    }
    return {
      networks: rows,
      buildingsWithoutService: without.size,
      buildingsNotCovered: notCovered.size,
      linksComputedAt: buildings.computedAt,
      sampleData: rows.some((row) => row.sampleData),
    };
  }

  /** Bridges ranked by the buildings (in the actor's neighbourhoods) each would cut off alone. */
  async critical(type: string, actor: Actor, limit = 20) {
    const started = performance.now();
    const { network, buildings } = await this.network(type, actor);
    const weight = new Float64Array(network.graph.n);
    for (const link of buildings.links.get(network.type) ?? []) {
      if (!inScope(actor, buildings.district[link.building])) continue;
      const v = network.nodeIndex.get(link.nodeId);
      if (v !== undefined) weight[v] += 1;
    }
    const all = bridges(network.graph, network.isSource, network.current, weight);
    const visible = all.filter((bridge) => inScope(actor, network.segDistrict[bridge.edge]));
    return {
      utilityType: network.type,
      sourceMode: network.now.mode,
      sampleData: network.sampleData,
      total: visible.length,
      segments: visible.slice(0, limit).map((bridge, rank) => {
        const e = bridge.edge;
        return {
          rank: rank + 1,
          segmentId: network.segId[e],
          externalId: network.segExternal[e],
          lengthM: Math.round(network.segLength[e] * 10) / 10,
          midpoint: network.segMid[e],
          fromNodeId: network.nodeId[network.graph.edgeFrom[e]],
          toNodeId: network.nodeId[network.graph.edgeTo[e]],
          cutOffNodes: bridge.cutNodes,
          buildingsCutOff: bridge.cutWeight,
        };
      }),
      tookMs: Math.round(performance.now() - started),
    };
  }

  /** One building's service per network now: available, cut off (with the cause) or not linked. */
  async building(buildingId: string, actor: Actor) {
    const { networks, buildings } = await this.load();
    const position = buildings.index.get(buildingId);
    if (position === undefined || !inScope(actor, buildings.district[position])) throw new NotFoundException('Building not found.');
    const services = [];
    for (const network of networks.values()) {
      if (!canSeeUtility(actor, network.type)) continue;
      const link = (buildings.links.get(network.type) ?? []).find((item) => item.building === position);
      const v = link ? network.nodeIndex.get(link.nodeId) : undefined;
      if (!link || v === undefined) {
        services.push({ utilityType: network.type, status: 'notLinked' as const, sampleData: network.sampleData, sourceMode: network.now.mode });
        continue;
      }
      const covered = network.now.covered[v] === 1,
        served = network.now.served[v] === 1 && !network.current.nodes[v];
      const cause = served || !covered ? null : causes(network.graph, network.now.served, network.current, 5, network.now.covered).get(v);
      services.push({
        utilityType: network.type,
        status: !covered ? ('notCovered' as const) : served ? ('available' as const) : ('cutOff' as const),
        sampleData: network.sampleData,
        sourceMode: network.now.mode,
        nodeId: link.nodeId,
        nodeExternalId: network.nodeExternal[v],
        nodeKind: network.nodeKind[v],
        distanceM: link.distanceM,
        causes: cause
          ? {
              segments: cause.edges.map((e) => ({ id: network.segId[e], externalId: network.segExternal[e] })),
              nodes: cause.nodes.map((n) => ({ id: network.nodeId[n], externalId: network.nodeExternal[n] })),
            }
          : null,
      });
    }
    return { buildingId, externalId: buildings.externalId[position], services, linksComputedAt: buildings.computedAt };
  }

  /**
   * Buildings that lose service on the actor's networks now (or with the given what-if breaks): only what a utility
   * company may see of a building (name, location, use, service status), never damage, costs or heritage.
   */
  async affected(type: string, actor: Actor, breaks: Breaks | null = null, limit = 500) {
    const result = await this.compute(type, actor, breaks);
    const ids = result.affectedBuildings.slice(0, limit).map((item) => item.id);
    const rows = await this.prisma.building.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        externalId: true,
        name: true,
        nameAr: true,
        use: true,
        district: true,
        minLongitude: true,
        maxLongitude: true,
        minLatitude: true,
        maxLatitude: true,
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      utilityType: result.utilityType,
      mode: result.mode,
      sampleData: result.sampleData,
      total: result.affectedBuildings.length,
      buildings: result.affectedBuildings.slice(0, limit).flatMap((item) => {
        const row = byId.get(item.id);
        return row
          ? [
              {
                id: row.id,
                externalId: row.externalId,
                name: row.name,
                nameAr: row.nameAr,
                use: row.use,
                district: row.district,
                status: 'cutOff' as const,
                centroid: [(Number(row.minLongitude) + Number(row.maxLongitude)) / 2, (Number(row.minLatitude) + Number(row.maxLatitude)) / 2] as Point,
              },
            ]
          : [];
      }),
    };
  }

  /** What is configured and found per network: source kinds, sources, out-of-service values, links. */
  async config(actor: Actor) {
    const { networks, buildings } = await this.load();
    return {
      outOfServiceStatuses: OUT_OF_SERVICE_STATUSES,
      notBuiltStatuses: NOT_BUILT_STATUSES,
      outOfServiceConditions: OUT_OF_SERVICE_CONDITIONS,
      linkMaxDistanceM: LINK_MAX_DISTANCE_M,
      linksComputedAt: buildings.computedAt,
      networks: [...networks.values()]
        .filter((network) => canSeeUtility(actor, network.type))
        .map((network) => ({
          utilityType: network.type,
          sourceKinds: SOURCE_KINDS[network.type],
          flowsToSource: FLOWS_TO_SOURCE[network.type],
          sampleData: network.sampleData,
          nodes: network.graph.n,
          segments: network.graph.m,
          sources: network.isSource.reduce((sum, value) => sum + value, 0),
          markedSources: network.marked.reduce((sum, value) => sum + value, 0),
          sourceMode: network.now.mode,
          buildingsLinked: buildings.links.get(network.type)?.length ?? 0,
          sourceNodeIds: network.nodeId.filter((_, v) => network.isSource[v]),
        })),
    };
  }

  /** An administrator marks (or unmarks) a node as a service source; written to the change log. */
  async markSource(nodeId: string, source: boolean, actor: Actor, context: { ipAddress?: string; userAgent?: string }) {
    const node = await this.prisma.networkNode.findFirst({
      where: { id: nodeId, deletedAt: null },
      select: { id: true, district: true, sourceMark: { select: { nodeId: true } }, network: { select: { utilityType: true } } },
    });
    if (!node || !inScope(actor, node.district) || !canSeeUtility(actor, node.network.utilityType)) throw new NotFoundException('Network node not found.');
    const before = Boolean(node.sourceMark);
    if (before !== source) {
      await this.prisma.$transaction(async (tx) => {
        if (source) await tx.networkSourceMark.create({ data: { nodeId, markedById: actor.id, markedByEmail: actor.email } });
        else await tx.networkSourceMark.delete({ where: { nodeId } });
        await tx.auditEvent.create({
          data: {
            action: 'UPDATE',
            entityType: 'networkNode',
            entityId: nodeId,
            actor: actor.email,
            actorId: actor.id,
            actorRole: roleKeys(actor),
            ipAddress: context.ipAddress,
            userAgent: context.userAgent,
            before: { serviceSource: before },
            after: { serviceSource: source },
          },
        });
      });
    }
    return { nodeId, source };
  }

  /** Node ids that feed their network (configured kinds and marks), for the map's source icons. */
  async sourceIds() {
    const { networks } = await this.load();
    return new Set([...networks.values()].flatMap((network) => network.nodeId.filter((_, v) => network.isSource[v])));
  }
}
