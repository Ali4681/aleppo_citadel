/**
 * What an export may contain, read once from the database with the same rules as the rest of the API:
 * - every record is limited to the person's neighbourhoods (a chosen district must be one of them);
 * - buildings need buildings.view, roads roads.view, networks networks.view and only the person's utility types,
 *   towers towers.view and the telecommunications network (canSeeTowers);
 * - pending values (the newest submitted assessment) only with includePending and assessments.approve;
 * - repair costs only with export.costs, internal notes only with notes.view, and who created or changed a tower
 *   only with audit.view.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { can, canSeeTowers, inScope, type Actor } from '../access/access.js';
import { partWhere, scoped } from '../assets/assets.service.js';

export const LAYERS = ['buildings', 'ground', 'green', 'roads', 'citadel', 'mosque', 'networks', 'towers'] as const;
export type Layer = (typeof LAYERS)[number];
export type ExportArea = { kind: 'all' } | { kind: 'bbox'; bbox: [number, number, number, number] } | { kind: 'district'; district: string };

export type ExportBuilding = {
  id: string;
  externalId: string | null;
  name: string | null;
  nameAr: string | null;
  use: string;
  status: string;
  condition: string;
  heritageProtected: boolean;
  damagePercent: number | null;
  displayColor: string | null;
  levels: number | null;
  heightMeters: number | null;
  district: string | null;
  geometry: unknown;
  /** The source's OSM tags (bookkeeping keys removed). */
  tags: Record<string, string>;
  pending: boolean;
  repairCost?: number | null;
  costCurrency?: string | null;
  note?: string | null;
};
export type ExportRoad = {
  id: string;
  externalId: string | null;
  name: string | null;
  nameAr: string | null;
  roadClass: string;
  surface: string;
  widthMeters: number | null;
  lanes: number | null;
  oneWay: boolean;
  status: string;
  condition: string;
  district: string | null;
  /** Which end has no exit (NONE, START, END, BOTH): written as noexit=yes on that end's node in the OSM file. */
  deadEnd: string;
  deadEndNote: string | null;
  /** Set when a line change left the dead end needing a check (MOVED or CONNECTED). */
  deadEndReview?: string | null;
  /** Active closures (distances along the line): the OSM file splits the way there and tags the closed part access=no. */
  closures: {
    id: string;
    fromMeters: number;
    toMeters: number;
    reason: string;
    note: string | null;
    closedSince: string;
    reopenExpected: string | null;
    needsReview?: string | null;
  }[];
  geometry: unknown;
  tags: Record<string, string>;
};
export type ExportSegment = {
  id: string;
  externalId: string | null;
  utilityType: string;
  networkName: string;
  assetKind: string;
  status: string;
  condition: string;
  district: string | null;
  geometry: unknown;
  depthMeters: number | null;
  diameterMm: number | null;
  voltageKv: number | null;
  material: string | null;
  attributes: Record<string, unknown>;
  sample: boolean;
};
export type ExportNode = {
  id: string;
  externalId: string | null;
  utilityType: string;
  nodeKind: string;
  status: string;
  district: string | null;
  geometry: unknown;
  elevationM: number | null;
  sample: boolean;
};
export type ExportTower = {
  id: string;
  name: string;
  nameAr: string | null;
  operator: { name: string; code: string; color: string };
  longitude: number;
  latitude: number;
  groundElevationM: number | null;
  antennaHeightM: number;
  technologies: string[];
  status: string;
  district: string | null;
  sample: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
};

export type ExportData = {
  layers: Layer[];
  /** Layers asked for but left out, with the reason (shown in the file's notes). */
  skipped: { layer: Layer; reason: string }[];
  buildings: ExportBuilding[];
  roads: ExportRoad[];
  segments: ExportSegment[];
  nodes: ExportNode[];
  towers: ExportTower[];
  pendingApplied: boolean;
  fields: { costs: boolean; notes: boolean; people: boolean };
};

const BOOKKEEPING = /^(fid|full_id|osm_id|osm_type|_.*)$/;
/** OSM tags kept from a record's stored source properties. */
export function sourceTags(properties: unknown): Record<string, string> {
  if (!properties || typeof properties !== 'object') return {};
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties as Record<string, unknown>))
    if (!BOOKKEEPING.test(key) && value != null && value !== '' && typeof value !== 'object') tags[key] = String(value as string | number | boolean);
  return tags;
}

const num = (value: unknown) => (value == null ? null : Number(value));
type Where = Record<string, unknown>;

@Injectable()
export class ExportDataService {
  constructor(private readonly prisma: PrismaService) {}

  /** The area as a where-clause on records with bounds and a district; a district outside the person's areas is 404. */
  private areaWhere(area: ExportArea, actor: Actor): Where {
    if (area.kind === 'district') {
      if (!inScope(actor, area.district)) throw new NotFoundException({ message: 'No such neighbourhood in your areas.', code: 'DISTRICT_NOT_FOUND' });
      return { district: area.district };
    }
    if (area.kind === 'bbox') {
      const [minLon, minLat, maxLon, maxLat] = area.bbox;
      return { maxLongitude: { gte: minLon }, minLongitude: { lte: maxLon }, maxLatitude: { gte: minLat }, minLatitude: { lte: maxLat } };
    }
    return {};
  }

  /** The layers this person may export, from those requested. */
  allowedLayers(requested: readonly Layer[], actor: Actor) {
    const layers: Layer[] = [],
      skipped: ExportData['skipped'] = [];
    for (const layer of requested) {
      const reason =
        (layer === 'buildings' || layer === 'citadel' || layer === 'mosque') && !can(actor, 'buildings.view')
          ? 'buildings.view'
          : layer === 'roads' && !can(actor, 'roads.view')
            ? 'roads.view'
            : layer === 'networks' && !can(actor, 'networks.view')
              ? 'networks.view'
              : layer === 'towers' && !canSeeTowers(actor)
                ? 'towers.view'
                : null;
      if (reason) skipped.push({ layer, reason: `needs the ${reason} permission` });
      else layers.push(layer);
    }
    return { layers, skipped };
  }

  /** Where-clauses per record type for this person and area (shared by load and count). */
  private wheres(actor: Actor, area: ExportArea) {
    const live = { deletedAt: null, ...this.areaWhere(area, actor) };
    return { record: scoped(live, actor), part: scoped({ AND: [live, ...partWhere(actor)] }, actor), tower: this.towerWhere(actor, area) };
  }

  /** How many records an export would hold (for the size estimate), without reading geometry. */
  async count(actor: Actor, options: { layers: readonly Layer[]; area: ExportArea }) {
    const { layers } = this.allowedLayers(options.layers, actor);
    const where = this.wheres(actor, options.area);
    const zero = Promise.resolve(0);
    const [buildings, roads, segments, towers] = await Promise.all([
      layers.some((layer) => layer === 'buildings' || layer === 'citadel' || layer === 'mosque') ? this.prisma.building.count({ where: where.record }) : zero,
      layers.includes('roads') ? this.prisma.road.count({ where: where.record }) : zero,
      layers.includes('networks') ? this.prisma.networkSegment.count({ where: where.part }) : zero,
      layers.includes('towers') ? this.prisma.telecomTower.count({ where: where.tower }) : zero,
    ]);
    return { buildings, roads, segments, towers };
  }

  async load(actor: Actor, options: { layers: readonly Layer[]; area: ExportArea; includePending: boolean }): Promise<ExportData> {
    const { layers, skipped } = this.allowedLayers(options.layers, actor);
    const where = this.wheres(actor, options.area);
    const fields = { costs: can(actor, 'export.costs'), notes: can(actor, 'notes.view'), people: can(actor, 'audit.view') };
    const pendingApplied = options.includePending && can(actor, 'assessments.approve');
    const wantBuildings = layers.some((layer) => layer === 'buildings' || layer === 'citadel' || layer === 'mosque');

    const [buildingRows, roadRows, segmentRows, nodeRows, towerRows] = await Promise.all([
      wantBuildings ? this.prisma.building.findMany({ where: where.record, orderBy: { id: 'asc' } }) : [],
      layers.includes('roads')
        ? this.prisma.road.findMany({
            where: where.record,
            orderBy: { id: 'asc' },
            include: { closures: { where: { status: 'ACTIVE' }, orderBy: { fromMeters: 'asc' } } },
          })
        : [],
      layers.includes('networks')
        ? this.prisma.networkSegment.findMany({
            where: where.part,
            include: { network: { select: { utilityType: true, name: true, source: true } } },
            orderBy: { id: 'asc' },
          })
        : [],
      layers.includes('networks')
        ? this.prisma.networkNode.findMany({
            where: where.part,
            include: { network: { select: { utilityType: true, source: true } } },
            orderBy: { id: 'asc' },
          })
        : [],
      layers.includes('towers') ? this.towers(actor, where.tower) : [],
    ]);

    const pending = new Map<string, Record<string, unknown>>();
    if (pendingApplied && buildingRows.length) {
      const submitted = await this.prisma.assessment.findMany({
        where: scoped({ status: 'SUBMITTED', entityType: 'building', buildingId: { not: null } }, actor),
        orderBy: { submittedAt: 'asc' },
        select: { buildingId: true, changes: true },
      });
      // Oldest first, so the newest submission per building wins.
      for (const row of submitted) if (row.buildingId) pending.set(row.buildingId, (row.changes ?? {}) as Record<string, unknown>);
    }

    const buildings = buildingRows.map((row): ExportBuilding => {
      const changes = pending.get(row.id);
      const take = <T>(key: string, value: T): T => (changes && key in changes ? (changes[key] as T) : value);
      return {
        id: row.id,
        externalId: row.externalId,
        name: row.name,
        nameAr: row.nameAr,
        use: row.use,
        status: take('status', row.status),
        condition: take('condition', row.condition),
        heritageProtected: row.heritageProtected,
        damagePercent: num(take('damagePercent', row.damagePercent)),
        displayColor: row.displayColor,
        levels: row.levels,
        heightMeters: num(row.heightMeters),
        district: row.district,
        geometry: take('geometry', row.geometry),
        tags: sourceTags(row.properties),
        pending: Boolean(changes),
        ...(fields.costs ? { repairCost: num(row.repairCost), costCurrency: row.costCurrency } : {}),
        ...(fields.notes ? { note: row.editorNote } : {}),
      };
    });
    const roads = roadRows.map((row): ExportRoad => ({
      id: row.id,
      externalId: row.externalId,
      name: row.name,
      nameAr: row.nameAr,
      roadClass: row.roadClass,
      surface: row.surface,
      widthMeters: num(row.widthMeters),
      lanes: row.lanes,
      oneWay: row.oneWay,
      status: row.status,
      condition: row.condition,
      district: row.district,
      deadEnd: row.deadEnd,
      deadEndNote: row.deadEndNote,
      deadEndReview: row.deadEndReview,
      closures: row.closures.map((closure) => ({
        id: closure.id,
        fromMeters: Number(closure.fromMeters),
        toMeters: Number(closure.toMeters),
        reason: closure.reason,
        note: closure.note,
        closedSince: closure.closedSince.toISOString().slice(0, 10),
        reopenExpected: closure.reopenExpected ? closure.reopenExpected.toISOString().slice(0, 10) : null,
        needsReview: closure.needsReview,
      })),
      geometry: row.geometry,
      tags: sourceTags(row.properties),
    }));
    const props = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
    const segments = segmentRows.map((row): ExportSegment => {
      const properties = props(row.properties);
      return {
        id: row.id,
        externalId: row.externalId,
        utilityType: row.network.utilityType,
        networkName: row.network.name,
        assetKind: row.assetKind,
        status: row.status,
        condition: row.condition,
        district: row.district,
        geometry: row.geometry,
        depthMeters: num(row.depthMeters),
        diameterMm: num(row.diameterMm),
        voltageKv: num(row.voltageKv),
        material: row.material,
        attributes: {
          ...props(properties.attributes),
          ...(properties.fromLevelM != null ? { fromLevelM: properties.fromLevelM } : {}),
          ...(properties.toLevelM != null ? { toLevelM: properties.toLevelM } : {}),
        },
        sample: (row.source ?? row.network.source) === 'simulated',
      };
    });
    const nodes = nodeRows.map((row): ExportNode => ({
      id: row.id,
      externalId: row.externalId,
      utilityType: row.network.utilityType,
      nodeKind: row.nodeKind,
      status: row.status,
      district: row.district,
      geometry: row.geometry,
      elevationM: num(row.elevationM),
      sample: (row.source ?? row.network.source) === 'simulated',
    }));
    return { layers, skipped, buildings, roads, segments, nodes, towers: towerRows, pendingApplied, fields };
  }

  /** Towers have a point (longitude, latitude), not bounds. */
  private towerWhere(actor: Actor, area: ExportArea): Where {
    const where: Where = { deletedAt: null };
    if (area.kind === 'district') where.district = area.district;
    if (area.kind === 'bbox') {
      const [minLon, minLat, maxLon, maxLat] = area.bbox;
      Object.assign(where, { longitude: { gte: minLon, lte: maxLon }, latitude: { gte: minLat, lte: maxLat } });
    }
    return scoped(where, actor);
  }

  private async towers(actor: Actor, where: Where): Promise<ExportTower[]> {
    const people = can(actor, 'audit.view');
    const rows = await this.prisma.telecomTower.findMany({ where, include: { operator: true }, orderBy: { id: 'asc' } });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      nameAr: row.nameAr,
      operator: { name: row.operator.nameEn, code: row.operator.code, color: row.operator.color },
      longitude: Number(row.longitude),
      latitude: Number(row.latitude),
      groundElevationM: num(row.groundElevationM),
      antennaHeightM: Number(row.antennaHeightM),
      technologies: Array.isArray(row.technologies)
        ? (row.technologies as { technology?: string }[]).map((t) => String(t.technology ?? '')).filter(Boolean)
        : [],
      status: row.status,
      district: row.district,
      sample: row.source === 'simulated',
      ...(people ? { createdBy: row.createdBy, updatedBy: row.updatedBy } : {}),
    }));
  }
}
