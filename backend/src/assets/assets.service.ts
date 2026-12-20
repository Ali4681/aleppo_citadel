import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { around, assertDeadEnds, connects, endsMarked, endsOf, reprojectDeadEnd, type RoadEnd } from './road-ends.js';
import { MIN_CLOSURE_METRES, cutGeometry, lengthOf, overlap, rangeOf, reprojectClosures, todayInAleppo } from './closures.js';
import { areaScope, can, canAny, decidableBy, demandUtility, inScope, utilityScope, type Actor, type RequestActor } from '../access/access.js';
import { ALL_UTILITY_TYPES, COST_FIELDS, HERITAGE_FIELDS } from '../access/catalog.js';
import {
  CreateBuildingDto,
  CreateNetworkDto,
  CreateNetworkNodeDto,
  CreateNetworkSegmentDto,
  CreateRoadDto,
  AuditQueryDto,
  PageQueryDto,
  type QuickFilter,
  type SortKey,
  UpdateBuildingDto,
  UpdateNetworkDto,
  UpdateNetworkNodeDto,
  UpdateNetworkSegmentDto,
  UpdateRoadDto,
} from './assets.dto.js';

export type GeometryKind = 'Polygon' | 'MultiPolygon' | 'LineString' | 'MultiLineString' | 'Point';
type GeometryValue = { type: GeometryKind; coordinates: unknown };
type GeometryBounds = { minLongitude: number; minLatitude: number; maxLongitude: number; maxLatitude: number };
const importedMapSource = 'OpenStreetMap features from the project’s existing local GeoJSON';

export function geometry(value: unknown, allowed: GeometryKind[]): { shape: GeometryValue; bounds: GeometryBounds } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('geometry must be a GeoJSON geometry object.');
  }
  const candidate = value as Record<string, unknown>;
  if (!allowed.includes(candidate.type as GeometryKind)) {
    throw new BadRequestException(`geometry.type must be one of: ${allowed.join(', ')}.`);
  }
  const coords = candidate.coordinates;
  const positions: number[][] = [];
  const collect = (node: unknown): void => {
    if (!Array.isArray(node)) throw new BadRequestException('geometry.coordinates has an invalid GeoJSON structure.');
    if (node.length >= 2 && node.every((part) => typeof part === 'number')) {
      const [longitude, latitude, ...rest] = node as number[];
      if (
        !Number.isFinite(longitude) ||
        !Number.isFinite(latitude) ||
        longitude < -180 ||
        longitude > 180 ||
        latitude < -90 ||
        latitude > 90 ||
        rest.some((part) => !Number.isFinite(part))
      ) {
        throw new BadRequestException('GeoJSON coordinates must be finite WGS84 longitude/latitude values in [longitude, latitude] order.');
      }
      positions.push(node as number[]);
      return;
    }
    if (node.length === 0) throw new BadRequestException('GeoJSON coordinate arrays cannot be empty.');
    node.forEach(collect);
  };
  collect(coords);
  if (candidate.type === 'Point' && positions.length !== 1) throw new BadRequestException('A Point must have exactly one coordinate pair.');
  if (candidate.type === 'LineString' && positions.length < 2) throw new BadRequestException('A LineString must contain at least two positions.');
  if (candidate.type === 'Polygon' || candidate.type === 'MultiPolygon') {
    if (candidate.type === 'Polygon' && !Array.isArray(coords)) throw new BadRequestException('Polygon coordinates are invalid.');
    const polygons = candidate.type === 'Polygon' ? [coords] : coords;
    if (!Array.isArray(polygons)) throw new BadRequestException('MultiPolygon coordinates are invalid.');
    for (const polygon of polygons) {
      if (!Array.isArray(polygon) || polygon.length === 0) throw new BadRequestException('Each polygon must contain an exterior ring.');
      for (const ring of polygon) {
        if (!Array.isArray(ring) || ring.length < 4) throw new BadRequestException('Polygon rings need at least four positions.');
        const first = ring[0] as number[];
        const last = ring[ring.length - 1] as number[];
        if (!Array.isArray(first) || !Array.isArray(last) || first[0] !== last[0] || first[1] !== last[1])
          throw new BadRequestException('Polygon rings must be closed.');
      }
    }
  }
  if (candidate.type === 'MultiLineString' && (!Array.isArray(coords) || coords.some((line) => !Array.isArray(line) || line.length < 2))) {
    throw new BadRequestException('Each MultiLineString part must contain at least two positions.');
  }
  const longitudes = positions.map(([longitude]) => longitude);
  const latitudes = positions.map(([, latitude]) => latitude);
  return {
    shape: { type: candidate.type as GeometryKind, coordinates: coords },
    bounds: {
      minLongitude: Math.min(...longitudes),
      minLatitude: Math.min(...latitudes),
      maxLongitude: Math.max(...longitudes),
      maxLatitude: Math.max(...latitudes),
    },
  };
}

const decimalKeys = new Set([
  'heightMeters',
  'footprintAreaSqm',
  'widthMeters',
  'elevationM',
  'diameterMm',
  'lengthMeters',
  'depthMeters',
  'slopePercent',
  'pressureBar',
  'capacity',
  'voltageKv',
  'bandwidthMbps',
  'repairCost',
]);
const dateKeys = new Set(['inspectionDate', 'nextInspectionDate', 'lastInspectedAt', 'installDate']);

export function transformData(input: Record<string, unknown>, geometryTypes?: GeometryKind[]) {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (key === 'geometry') {
      const checked = geometry(value, geometryTypes ?? ['Point', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon']);
      data.geometry = checked.shape;
      data.minLongitude = new Prisma.Decimal(checked.bounds.minLongitude);
      data.minLatitude = new Prisma.Decimal(checked.bounds.minLatitude);
      data.maxLongitude = new Prisma.Decimal(checked.bounds.maxLongitude);
      data.maxLatitude = new Prisma.Decimal(checked.bounds.maxLatitude);
    } else if (decimalKeys.has(key)) data[key] = value === null ? null : new Prisma.Decimal(value as number);
    else if (dateKeys.has(key)) data[key] = value === null ? null : new Date(value as string);
    else data[key] = value;
  }
  return data;
}

function filterQuery(query: PageQueryDto) {
  const where: Record<string, unknown> = { deletedAt: query.includeDeleted ? { not: null } : null };
  if (query.status) where.status = query.status;
  if (query.condition) where.condition = query.condition;
  if (query.district) where.district = { contains: query.district, mode: 'insensitive' };
  return where;
}

type ListKind = 'buildings' | 'roads' | 'networks';
type Where = Record<string, unknown>;

/** Roads and segments that need attention: recorded damage or a poor technical condition. */
const NEEDS_ATTENTION: Where = { OR: [{ status: { in: ['DAMAGED', 'DESTROYED'] } }, { condition: { in: ['POOR', 'CRITICAL'] } }] };

/** Quick-filter tabs per list. A value that is not listed for a kind is ignored. */
const QUICK_FILTERS: Record<ListKind, Partial<Record<QuickFilter, Where>>> = {
  buildings: {
    damaged: { damagePercent: { gt: 0 } },
    severe: { damagePercent: { gte: 75 } },
    destroyed: { damagePercent: 100 },
    unassessed: { damagePercent: null },
    heritage: { heritageProtected: true },
  },
  roads: {
    attention: NEEDS_ATTENTION,
    maintenance: { status: 'UNDER_MAINTENANCE' },
    deadEnds: { deadEnd: { not: 'NONE' } },
    closed: { closures: { some: { status: 'ACTIVE' } } },
  },
  networks: { active: { status: 'ACTIVE' }, attention: { status: { in: ['DAMAGED', 'DESTROYED', 'UNDER_MAINTENANCE'] } }, planned: { status: 'PLANNED' } },
};

const SEARCH_FIELDS: Record<ListKind, string[]> = {
  buildings: ['name', 'nameAr', 'externalId', 'address', 'district'],
  roads: ['name', 'nameAr', 'externalId', 'addressFrom', 'addressTo', 'district'],
  networks: ['name', 'nameAr', 'operator', 'district'],
};

/** Sortable columns per list; `nullable` columns sort empty values last in both directions. */
const SORTABLE: Record<ListKind, Partial<Record<SortKey, { nullable: boolean }>>> = {
  buildings: {
    updatedAt: { nullable: false },
    name: { nullable: true },
    nameAr: { nullable: true },
    damagePercent: { nullable: true },
    repairCost: { nullable: true },
    district: { nullable: true },
  },
  roads: {
    updatedAt: { nullable: false },
    name: { nullable: true },
    nameAr: { nullable: true },
    district: { nullable: true },
    lengthMeters: { nullable: true },
  },
  networks: { updatedAt: { nullable: false }, name: { nullable: false }, nameAr: { nullable: true }, district: { nullable: true } },
};

/** Columns the admin tables can show, counted when they carry real information (not empty, not UNKNOWN). */
const notBlank = (field: string): Where => ({ AND: [{ [field]: { not: null } }, { NOT: { [field]: '' } }] });
const INFORMATIVE: Record<ListKind, Record<string, Where>> = {
  buildings: {
    district: notBlank('district'),
    address: notBlank('address'),
    status: { status: { not: 'UNKNOWN' } },
    condition: { condition: { not: 'UNKNOWN' } },
    damagePercent: { damagePercent: { not: null } },
    repairCost: { repairCost: { not: null } },
    inspectionDate: { inspectionDate: { not: null } },
  },
  roads: {
    district: notBlank('district'),
    status: { status: { not: 'UNKNOWN' } },
    condition: { condition: { not: 'UNKNOWN' } },
    surface: { surface: { not: 'UNKNOWN' } },
    lengthMeters: { lengthMeters: { not: null } },
    lastInspectedAt: { lastInspectedAt: { not: null } },
  },
  networks: { district: notBlank('district'), status: { status: { not: 'UNKNOWN' } }, operator: notBlank('operator') },
};

function searchClause(kind: ListKind, search?: string): Where | null {
  const term = search?.trim();
  return term ? { OR: SEARCH_FIELDS[kind].map((field) => ({ [field]: { contains: term, mode: 'insensitive' } })) } : null;
}

/** Filters, search and the quick tab are ANDed so that their OR clauses never overwrite each other. */
function listWhere(kind: ListKind, query: PageQueryDto): Where {
  const where = filterQuery(query);
  const clauses = [searchClause(kind, query.search), query.quick ? (QUICK_FILTERS[kind][query.quick] ?? null) : null].filter(
    (clause): clause is Where => clause !== null,
  );
  return clauses.length ? { ...where, AND: clauses } : where;
}

function listOrder(kind: ListKind, query: PageQueryDto) {
  const key: SortKey = query.sort && SORTABLE[kind][query.sort] ? query.sort : 'updatedAt';
  const descByDefault = key === 'updatedAt' || key === 'damagePercent' || key === 'repairCost' || key === 'lengthMeters';
  const direction = query.order ?? (descByDefault ? 'desc' : 'asc');
  return [{ [key]: SORTABLE[kind][key]!.nullable ? { sort: direction, nulls: 'last' } : direction }, { id: 'asc' as const }];
}

/** Damage bins, identical to damageLevel() in the frontend (0 · 1–24 · 25–49 · 50–74 · 75–99 · 100). */
const DAMAGE_BINS = [
  { tone: 'none', where: { damagePercent: 0 } },
  { tone: 'light', where: { damagePercent: { gte: 1, lte: 24 } } },
  { tone: 'moderate', where: { damagePercent: { gte: 25, lte: 49 } } },
  { tone: 'heavy', where: { damagePercent: { gte: 50, lte: 74 } } },
  { tone: 'severe', where: { damagePercent: { gte: 75, lte: 99 } } },
  { tone: 'destroyed', where: { damagePercent: 100 } },
] as const;

/** A where-clause limited to the actor's neighbourhoods (records without a district are outside every limit). */
export function scoped<T extends Where>(where: T, actor: Actor): Where {
  const scope = areaScope(actor);
  return scope ? { AND: [where, { district: { in: scope } }] } : where;
}

/** The utility types of the actor's networks as a where-clause on UtilityNetwork, or null when they see every type. */
export function utilityWhere(actor: Actor): Where | null {
  const types = utilityScope(actor);
  return types.length >= ALL_UTILITY_TYPES.length ? null : { utilityType: { in: types } };
}

/** Network nodes and segments of the actor's utility types (an AND clause; empty when they see every type). */
export function partWhere(actor: Actor): Where[] {
  const utility = utilityWhere(actor);
  return utility ? [{ network: { is: utility } }] : [];
}

/**
 * Networks are containers: a limited actor sees the ones placed in, or running through, their neighbourhoods; a
 * utility company only the networks of its own type.
 */
export function networkScope(actor: Actor): Where | null {
  const scope = areaScope(actor),
    utility = utilityWhere(actor);
  const inside = { district: { in: scope ?? [] } };
  const area = scope ? { OR: [inside, { segments: { some: { ...inside, deletedAt: null } } }, { nodes: { some: { ...inside, deletedAt: null } } }] } : null;
  if (area && utility) return { AND: [area, utility] };
  return area ?? utility;
}

/** A node or segment where-clause limited to the actor's neighbourhoods and utility types. */
function partScoped(where: Where, actor: Actor): Where {
  const parts = partWhere(actor);
  return scoped(parts.length ? { AND: [where, ...parts] } : where, actor);
}

/** Out-of-area records answer as not found, so a limited actor cannot learn what exists elsewhere. */
function requireInScope<T extends { district?: string | null } | null>(item: T, actor: Actor, message: string): NonNullable<T> {
  if (!item || !inScope(actor, item.district)) throw new NotFoundException(message);
  return item as NonNullable<T>;
}

/** Internal notes (editorNote) are removed for roles without notes.view, everywhere a building leaves the API. */
export function withoutHiddenNotes<T extends Record<string, unknown>>(item: T, actor: Actor): T {
  if (can(actor, 'notes.view') || !('editorNote' in item)) return item;
  const { editorNote: _note, ...rest } = item;
  return rest as T;
}

/**
 * Fields the actor may write on a building: everything with buildings.edit; otherwise the cost fields with
 * costs.edit and the heritage fields with heritage.edit. Anything else in the body is refused with 403.
 */
export function assertBuildingFields(actor: Actor, body: Record<string, unknown>) {
  if (can(actor, 'buildings.edit')) return;
  const allowed = new Set<string>([...(can(actor, 'costs.edit') ? COST_FIELDS : []), ...(can(actor, 'heritage.edit') ? HERITAGE_FIELDS : [])]);
  const refused = Object.keys(body).filter((key) => body[key] !== undefined && !allowed.has(key));
  if (refused.length)
    throw new ForbiddenException({ message: `Your role cannot edit these fields: ${refused.join(', ')}.`, code: 'FIELD_FORBIDDEN', fields: refused });
}

type DashboardStats = {
  total: number;
  assessed: number;
  damaged: number;
  severe: number;
  destroyed: number;
  heritage: number;
  withDistrict: number;
  withUse: number;
  withCost: number;
  averageDamage: number | null;
};
type DashboardGroup = { key: string; total: number; assessed: number; damaged: number; averageDamage: number | null };
type DashboardBuilding = {
  id: string;
  name: string | null;
  nameAr: string | null;
  externalId: string | null;
  district: string | null;
  use: string;
  damagePercent: number;
  repairCost: number | null;
  costCurrency: string | null;
  updatedAt: Date;
  longitude: number | null;
  latitude: number | null;
};

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  private page<T>(rows: Promise<T[]>, count: Promise<number>, query: PageQueryDto) {
    return Promise.all([rows, count]).then(([data, total]) => ({
      data,
      meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
    }));
  }

  /** One change-log entry, with who acted, their roles, and the record before and after. */
  async audit(
    model: 'building' | 'road' | 'network' | 'networkNode' | 'networkSegment',
    id: string,
    action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE' | 'SUBMIT' | 'APPROVE' | 'REJECT',
    before: unknown,
    after: unknown,
    actor: RequestActor,
    tx?: Prisma.TransactionClient,
  ) {
    const eventData = {
      action,
      entityType: model,
      entityId: id,
      before: before as Prisma.InputJsonValue | undefined,
      after: after as Prisma.InputJsonValue | undefined,
      actor: actor.actor,
      actorId: actor.actorId,
      actorRole: actor.actorRole,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    };
    await (tx ?? this.prisma).auditEvent.create({
      data: {
        ...eventData,
        ...(model === 'building' ? { buildingId: id } : model === 'road' ? { roadId: id } : model === 'networkSegment' ? { networkSegmentId: id } : {}),
      },
    });
  }

  private async requireActiveNetwork(networkId: string, actor?: Actor) {
    const network = await this.prisma.utilityNetwork.findFirst({ where: { id: networkId, deletedAt: null, ...(actor ? (networkScope(actor) ?? {}) : {}) } });
    if (!network) throw new NotFoundException('Utility network not found.');
    return network;
  }

  private async requireNetworkNodes(networkId: string, nodeIds: Array<string | undefined>) {
    const requested = [...new Set(nodeIds.filter((id): id is string => Boolean(id)))];
    if (!requested.length) return;
    const nodes = await this.prisma.networkNode.findMany({ where: { id: { in: requested }, networkId, deletedAt: null }, select: { id: true } });
    if (nodes.length !== requested.length) throw new BadRequestException('Segment endpoints must be active nodes in the selected utility network.');
  }

  /** Deleted records are listed only for roles that may restore them. */
  private deletedAllowed(query: PageQueryDto, actor: Actor) {
    if (query.includeDeleted && !can(actor, 'records.delete'))
      throw new ForbiddenException({ message: 'Your role cannot see deleted records.', code: 'FORBIDDEN' });
  }

  /** A new or moved record must stay inside the actor's neighbourhoods. */
  private assertDistrict(actor: Actor, district: string | null | undefined) {
    if (district !== undefined && !inScope(actor, district))
      throw new ForbiddenException({ message: 'This neighbourhood is outside your assigned areas.', code: 'AREA_FORBIDDEN' });
  }

  listBuildings(query: PageQueryDto, actor: Actor) {
    this.deletedAllowed(query, actor);
    const where = scoped(listWhere('buildings', query), actor);
    const rows = this.prisma.building
      .findMany({
        where,
        orderBy: listOrder('buildings', query) as Prisma.BuildingOrderByWithRelationInput[],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      })
      .then((found) => found.map((row) => withoutHiddenNotes(row, actor)));
    return this.page(rows, this.prisma.building.count({ where }), query);
  }

  async getBuilding(id: string, actor: Actor) {
    return withoutHiddenNotes(requireInScope(await this.prisma.building.findFirst({ where: { id, deletedAt: null } }), actor, 'Building not found.'), actor);
  }

  async getBuildingByExternalId(externalId: string, actor: Actor) {
    return withoutHiddenNotes(
      requireInScope(
        await this.prisma.building.findFirst({ where: { externalId, deletedAt: null } }),
        actor,
        'Mapped building is not registered in the city database.',
      ),
      actor,
    );
  }

  async createBuilding(dto: CreateBuildingDto, actor: Actor, request: RequestActor) {
    this.assertDistrict(actor, dto.district ?? null);
    const data = transformData(dto as unknown as Record<string, unknown>, ['Polygon', 'MultiPolygon']) as Prisma.BuildingUncheckedCreateInput;
    if (data.source === importedMapSource) data.source = `${importedMapSource} (editor-added)`;
    const created = await this.prisma.$transaction(async (tx) => {
      const item = await tx.building.create({ data });
      await this.audit('building', item.id, 'CREATE', undefined, item, request, tx);
      return withoutHiddenNotes(item, actor);
    });
    return created;
  }

  /** Field-level permissions apply: a cost estimator may send only cost fields, a heritage specialist only heritage fields. */
  async updateBuilding(id: string, dto: UpdateBuildingDto, actor: Actor, request: RequestActor) {
    assertBuildingFields(actor, dto as unknown as Record<string, unknown>);
    const before = requireInScope(await this.prisma.building.findFirst({ where: { id, deletedAt: null } }), actor, 'Building not found.');
    this.assertDistrict(actor, dto.district);
    const data = transformData(dto as unknown as Record<string, unknown>, ['Polygon', 'MultiPolygon']) as Prisma.BuildingUncheckedUpdateInput;
    if (before.source === importedMapSource) data.source = `${importedMapSource} (editor-updated)`;
    else if (data.source === importedMapSource) data.source = `${importedMapSource} (editor-updated)`;
    const updated = await this.prisma.$transaction(async (tx) => {
      const item = await tx.building.update({ where: { id }, data });
      await this.audit('building', id, 'UPDATE', before, item, request, tx);
      return withoutHiddenNotes(item, actor);
    });
    return updated;
  }

  async deleteBuilding(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(await this.prisma.building.findFirst({ where: { id, deletedAt: null } }), actor, 'Building not found.');
    await this.prisma.$transaction(async (tx) => {
      const item = await tx.building.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit('building', id, 'DELETE', before, item, request, tx);
    });
    return { id, deleted: true };
  }

  async restoreBuilding(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(await this.prisma.building.findFirst({ where: { id, deletedAt: { not: null } } }), actor, 'Deleted building not found.');
    const restored = await this.prisma.$transaction(async (tx) => {
      const item = await tx.building.update({ where: { id }, data: { deletedAt: null } });
      await this.audit('building', id, 'RESTORE', before, item, request, tx);
      return withoutHiddenNotes(item, actor);
    });
    return restored;
  }

  listRoads(query: PageQueryDto, actor: Actor) {
    this.deletedAllowed(query, actor);
    const where = scoped(listWhere('roads', query), actor);
    return this.page(
      this.prisma.road
        .findMany({
          where,
          orderBy: listOrder('roads', query) as Prisma.RoadOrderByWithRelationInput[],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          // Active closures, for the "Closed" badge.
          include: { _count: { select: { closures: { where: { status: 'ACTIVE' } } } } },
        })
        .then((found) => found.map((row) => withoutHiddenNotes(row, actor))),
      this.prisma.road.count({ where }),
      query,
    );
  }

  async getRoad(id: string, actor: Actor) {
    return withoutHiddenNotes(requireInScope(await this.prisma.road.findFirst({ where: { id, deletedAt: null } }), actor, 'Road not found.'), actor);
  }

  /** A road by its external ID (way/123), as the 3D map knows it (data editors start editing its line there). */
  async getRoadByExternalId(externalId: string, actor: Actor) {
    return withoutHiddenNotes(
      requireInScope(
        await this.prisma.road.findFirst({ where: { externalId, deletedAt: null } }),
        actor,
        'Mapped road is not registered in the city database.',
      ),
      actor,
    );
  }

  async createRoad(dto: CreateRoadDto, actor: Actor, request: RequestActor) {
    this.assertDistrict(actor, dto.district ?? null);
    const data = transformData(dto as unknown as Record<string, unknown>, ['LineString', 'MultiLineString']) as Prisma.RoadUncheckedCreateInput;
    if (data.source === importedMapSource) data.source = `${importedMapSource} (editor-added)`;
    const created = await this.prisma.$transaction(async (tx) => {
      const item = await tx.road.create({ data });
      await this.audit('road', item.id, 'CREATE', undefined, item, request, tx);
      return item;
    });
    return created;
  }

  /**
   * Whether each end of a road touches another road (within CONNECT_METRES). Looks only at the roads near each end
   * point (their bounding boxes), so it stays fast on the whole city.
   */
  async endsConnected(roadId: string, geometry: unknown): Promise<Record<RoadEnd, boolean> | null> {
    const ends = endsOf(geometry);
    if (!ends) return null;
    const near = async (point: [number, number]) =>
      connects(
        point,
        (await this.prisma.road.findMany({ where: { id: { not: roadId }, deletedAt: null, ...around(point) }, select: { geometry: true } })).map(
          (row) => row.geometry,
        ),
      );
    return { start: await near(ends.start), end: await near(ends.end) };
  }

  /** 400 DEAD_END_CONNECTED when a dead end would sit on an end that connects to another road. */
  async assertRoadDeadEnd(roadId: string, geometry: unknown, deadEnd: string | null | undefined) {
    if (!endsMarked(deadEnd).length) return;
    assertDeadEnds(String(deadEnd), await this.endsConnected(roadId, geometry));
  }

  /**
   * A proposed closure change, checked and normalised (stored in the change request, applied on approval):
   *  - close: the whole road or a part (distances along the line, clamped to it, at least MIN_CLOSURE_METRES), a
   *    reason, "closed since" (default today in Aleppo) and an optional expected reopening on or after it;
   *  - update: an active closure of this road, with the fields given replacing its own;
   *  - reopen: an active closure of this road, with an optional note.
   * Active closures of the same road never overlap (400 CLOSURE_OVERLAP).
   */
  async prepareClosure(
    road: { id: string; geometry: unknown },
    change: Record<string, unknown>,
    geometry: unknown = road.geometry,
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const fail = (code: string, message: string, extra: Record<string, unknown> = {}) => {
      throw new BadRequestException({ message, code, ...extra });
    };
    const action = change.action as 'close' | 'update' | 'reopen';
    const total = lengthOf(geometry);
    if (!total) fail('CLOSURE_NO_LINE', 'This road has no line to close.');
    const active = await client.roadClosure.findMany({ where: { roadId: road.id, status: 'ACTIVE' } });
    const existing = change.closureId ? active.find((row) => row.id === change.closureId) : undefined;
    if (action !== 'close' && !existing) fail('CLOSURE_NOT_ACTIVE', 'This closure is not active on this road.');
    if (action === 'reopen') return { action, closureId: existing!.id, note: (change.note as string | undefined)?.trim() || null };
    const base = action === 'update' ? existing! : null;
    const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : null);
    const whole = Boolean(change.whole ?? base?.whole ?? false);
    const [from, to] = rangeOf(
      total,
      whole,
      (change.fromMeters as number | undefined) ?? (base ? Number(base.fromMeters) : undefined),
      (change.toMeters as number | undefined) ?? (base ? Number(base.toMeters) : undefined),
    );
    if (to - from < MIN_CLOSURE_METRES) fail('CLOSURE_TOO_SHORT', `A closed part must be at least ${MIN_CLOSURE_METRES} m long.`);
    const reason = (change.reason as string | undefined) ?? base?.reason;
    if (!reason) fail('CLOSURE_REASON_REQUIRED', 'Choose why the road is closed.');
    const closedSince = day(change.closedSince) ?? day(base?.closedSince) ?? todayInAleppo();
    const reopenExpected = change.reopenExpected === undefined ? day(base?.reopenExpected) : day(change.reopenExpected);
    if (reopenExpected && reopenExpected < closedSince) fail('CLOSURE_DATES', 'The expected reopening cannot be before the closing date.');
    const clash = active.find((row) => row.id !== base?.id && overlap([from, to], [Number(row.fromMeters), Number(row.toMeters)]));
    if (clash) fail('CLOSURE_OVERLAP', 'This part overlaps another closure of the same road.', { closureId: clash.id });
    return {
      action,
      ...(base ? { closureId: base.id } : {}),
      whole,
      fromMeters: from,
      toMeters: to,
      lengthMeters: Math.round((to - from) * 100) / 100,
      reason,
      note: change.note === undefined ? (base?.note ?? null) : (change.note as string | null)?.trim() || null,
      closedSince,
      reopenExpected,
    };
  }

  /** Writes an approved closure change (inside the approval's transaction); returns the closure row. */
  async applyClosure(
    tx: Prisma.TransactionClient,
    road: { id: string; geometry: unknown },
    change: Record<string, unknown>,
    authorId: string,
    reviewerId: string,
  ) {
    if (change.action === 'reopen')
      return tx.roadClosure.update({
        where: { id: String(change.closureId) },
        data: { status: 'REOPENED', reopenedAt: new Date(), reopenNote: (change.note as string | null) ?? null },
      });
    const data = {
      whole: Boolean(change.whole),
      fromMeters: new Prisma.Decimal(Number(change.fromMeters)),
      toMeters: new Prisma.Decimal(Number(change.toMeters)),
      geometry: cutGeometry(road.geometry, Number(change.fromMeters), Number(change.toMeters)) as Prisma.InputJsonValue,
      reason: change.reason as 'RUBBLE' | 'BARRIER' | 'MAINTENANCE' | 'BUILDING_COLLAPSE' | 'OTHER',
      note: (change.note as string | null) ?? null,
      closedSince: new Date(String(change.closedSince)),
      reopenExpected: change.reopenExpected ? new Date(String(change.reopenExpected)) : null,
      // Saved again by a person: a flag left by a change to the road's line is resolved.
      needsReview: null,
    };
    if (change.action === 'update') return tx.roadClosure.update({ where: { id: String(change.closureId) }, data: { ...data, approvedById: reviewerId } });
    return tx.roadClosure.create({ data: { ...data, roadId: road.id, createdById: authorId, approvedById: reviewerId } });
  }

  /**
   * Carries a road's active closures and its dead end onto a changed line (inside the transaction that changed it):
   * closures are re-projected and re-cut (reprojectClosures), a dead end follows a reversed line, and the ones that no
   * longer fit are flagged for review (needsReview, deadEndReview) instead of keeping the old geometry. A dead end set in
   * the same change is the person's own choice and is left alone. Returns what changed, for the change log, or null
   * when the line did not change.
   */
  async followLine(
    tx: Prisma.TransactionClient,
    before: { id: string; geometry: unknown; deadEnd: string; deadEndReview?: string | null },
    geometry: unknown,
    deadEndChanged: boolean,
  ) {
    if (JSON.stringify(before.geometry) === JSON.stringify(geometry)) return null;
    const active = await tx.roadClosure.findMany({ where: { roadId: before.id, status: 'ACTIVE' } });
    const closures = reprojectClosures(
      geometry,
      active.map((row) => ({ ...row, fromMeters: Number(row.fromMeters), toMeters: Number(row.toMeters) })),
    );
    for (const closure of closures)
      await tx.roadClosure.update({
        where: { id: closure.id },
        data: {
          whole: closure.whole,
          fromMeters: new Prisma.Decimal(closure.fromMeters),
          toMeters: new Prisma.Decimal(closure.toMeters),
          geometry: closure.geometry as Prisma.InputJsonValue,
          needsReview: closure.needsReview,
        },
      });
    let road: { deadEnd: string; deadEndReview: string | null } | undefined;
    if (!deadEndChanged && before.deadEnd !== 'NONE') {
      const carried = reprojectDeadEnd(before.deadEnd, before.geometry, geometry);
      const connected = await this.endsConnected(before.id, geometry);
      const review = carried.moved.length ? 'MOVED' : endsMarked(carried.value).some((end) => connected?.[end]) ? 'CONNECTED' : null;
      road = { deadEnd: carried.value, deadEndReview: review ?? before.deadEndReview ?? null };
      await tx.road.update({ where: { id: before.id }, data: road as Prisma.RoadUncheckedUpdateInput });
    }
    return {
      road,
      followed: {
        closures: closures.map(({ id, fromMeters, toMeters, needsReview }) => ({ id, fromMeters, toMeters, needsReview })),
        ...(road ? { deadEnd: road } : {}),
      },
    };
  }

  /** A road's closures, active first then history, with who proposed and approved each and whether it is overdue. */
  async roadClosures(id: string, actor: Actor) {
    const road = await this.getRoad(id, actor);
    const rows = await this.prisma.roadClosure.findMany({
      where: { roadId: road.id },
      orderBy: [{ status: 'asc' }, { closedSince: 'desc' }],
      include: { createdBy: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } } },
    });
    const today = todayInAleppo();
    return {
      roadId: road.id,
      lengthMeters: Math.round(lengthOf(road.geometry) * 100) / 100,
      data: rows.map((row) => ({
        ...row,
        fromMeters: Number(row.fromMeters),
        toMeters: Number(row.toMeters),
        lengthMeters: Math.round((Number(row.toMeters) - Number(row.fromMeters)) * 100) / 100,
        // Past its expected reopening and still closed (shown as "Overdue"; nothing reopens by itself).
        overdue: row.status === 'ACTIVE' && Boolean(row.reopenExpected) && row.reopenExpected!.toISOString().slice(0, 10) < today,
      })),
    };
  }

  /** A road's two end points, whether each touches another road, and its dead ends (the map's end menu). */
  async roadEnds(id: string, actor: Actor) {
    const road = await this.getRoad(id, actor);
    const ends = endsOf(road.geometry);
    const connected = await this.endsConnected(road.id, road.geometry);
    const marked = endsMarked(road.deadEnd);
    return {
      id: road.id,
      deadEnd: road.deadEnd,
      deadEndNote: road.deadEndNote,
      deadEndReview: road.deadEndReview,
      ends: ends
        ? (['start', 'end'] as const).map((end) => ({
            end,
            position: ends[end],
            connected: connected?.[end] ?? false,
            deadEnd: marked.includes(end),
            // Touches no other road: probably a dead end (a hint only, never applied by itself).
            suggested: !(connected?.[end] ?? false) && !marked.includes(end),
          }))
        : [],
    };
  }

  /**
   * A direct road edit (roads.edit). It may carry a closure change (`closure`, the same change a data edit proposes),
   * saved at once with the editor as both author and approver, in the same change-log entry. A line change carries
   * the road's closures and dead end onto the new line (followLine). A dead end is checked only when it is set here: a
   * line change alone flags a dead end that no longer fits instead of refusing the edit.
   */
  async updateRoad(id: string, dto: UpdateRoadDto, actor: Actor, request: RequestActor) {
    const before = await this.getRoad(id, actor);
    this.assertDistrict(actor, dto.district);
    const { closure: closureChange, ...fields } = dto;
    const deadEndChanged = fields.deadEnd !== undefined;
    if (deadEndChanged) await this.assertRoadDeadEnd(id, fields.geometry ?? before.geometry, fields.deadEnd);
    const data = transformData(fields as unknown as Record<string, unknown>, ['LineString', 'MultiLineString']) as Prisma.RoadUncheckedUpdateInput;
    if (Object.keys(fields).length) {
      if (before.source === importedMapSource) data.source = `${importedMapSource} (editor-updated)`;
      else if (data.source === importedMapSource) data.source = `${importedMapSource} (editor-updated)`;
    }
    if (deadEndChanged) data.deadEndReview = null;
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.road.update({ where: { id }, data });
      const line = fields.geometry ? await this.followLine(tx, before, item.geometry, deadEndChanged) : null;
      const road = { ...item, ...line?.road };
      let after: Record<string, unknown> = line ? { ...road, lineFollowed: line.followed } : road;
      if (closureChange) {
        // Checked inside the transaction, against the closures as the line change left them (a refusal undoes it all).
        const checked = await this.prepareClosure({ id, geometry: item.geometry }, closureChange as unknown as Record<string, unknown>, item.geometry, tx);
        const row = await this.applyClosure(tx, { id, geometry: item.geometry }, checked, actor.id, actor.id);
        after = { ...after, closure: { ...checked, id: row.id, status: row.status } };
      }
      await this.audit('road', id, 'UPDATE', before, after, request, tx);
      return road;
    });
  }

  async deleteRoad(id: string, actor: Actor, request: RequestActor) {
    const before = await this.getRoad(id, actor);
    await this.prisma.$transaction(async (tx) => {
      const item = await tx.road.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit('road', id, 'DELETE', before, item, request, tx);
    });
    return { id, deleted: true };
  }

  async restoreRoad(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(await this.prisma.road.findFirst({ where: { id, deletedAt: { not: null } } }), actor, 'Deleted road not found.');
    const restored = await this.prisma.$transaction(async (tx) => {
      const item = await tx.road.update({ where: { id }, data: { deletedAt: null } });
      await this.audit('road', id, 'RESTORE', before, item, request, tx);
      return item;
    });
    return restored;
  }

  listNetworks(query: PageQueryDto, actor: Actor) {
    this.deletedAllowed(query, actor);
    const base = listWhere('networks', { ...query, condition: undefined } as PageQueryDto); // networks have no condition column
    const limit = networkScope(actor);
    const where = limit ? { AND: [base, limit] } : base;
    return this.page(
      this.prisma.utilityNetwork.findMany({
        where,
        include: { _count: { select: { nodes: { where: { deletedAt: null } }, segments: { where: { deletedAt: null } } } } },
        orderBy: listOrder('networks', query) as Prisma.UtilityNetworkOrderByWithRelationInput[],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.utilityNetwork.count({ where }),
      query,
    );
  }

  /**
   * Counts for a list's quick-filter tabs (with the current search applied) and, over all active records,
   * how many carry real information per optional column, so the table can hide columns that are empty everywhere.
   * Every count is limited to the actor's neighbourhoods.
   */
  async facets(kind: ListKind, actor: Actor, search?: string) {
    const model = (kind === 'buildings' ? this.prisma.building : kind === 'roads' ? this.prisma.road : this.prisma.utilityNetwork) as unknown as {
      count: (args: { where: Where }) => Promise<number>;
    };
    const limit = kind === 'networks' ? networkScope(actor) : areaScope(actor) ? { district: { in: areaScope(actor) } } : null;
    const searched = searchClause(kind, search);
    const scopedWhere = (extra: Where[] = [], deleted = false): Where => {
      const clauses = [...(searched ? [searched] : []), ...(limit ? [limit] : []), ...extra];
      return { deletedAt: deleted ? { not: null } : null, ...(clauses.length ? { AND: clauses } : {}) };
    };
    const quickKeys = Object.keys(QUICK_FILTERS[kind]) as QuickFilter[];
    const columnKeys = Object.keys(INFORMATIVE[kind]);
    const [all, deleted, total, ...counts] = await Promise.all([
      model.count({ where: scopedWhere() }),
      can(actor, 'records.delete') ? model.count({ where: scopedWhere([], true) }) : Promise.resolve(0),
      model.count({ where: { deletedAt: null, ...(limit ? { AND: [limit] } : {}) } }),
      ...quickKeys.map((key) => model.count({ where: scopedWhere([QUICK_FILTERS[kind][key]!]) })),
      ...columnKeys.map((key) => model.count({ where: { deletedAt: null, AND: [INFORMATIVE[kind][key], ...(limit ? [limit] : [])] } })),
    ]);
    return {
      quick: { all, ...Object.fromEntries(quickKeys.map((key, index) => [key, counts[index]])) },
      deleted,
      total,
      filled: Object.fromEntries(columnKeys.map((key, index) => [key, counts[quickKeys.length + index]])),
    };
  }

  async getNetwork(id: string, actor: Actor) {
    const item = await this.prisma.utilityNetwork.findFirst({
      where: { id, deletedAt: null, ...networkScope(actor) },
      include: { _count: { select: { nodes: { where: { deletedAt: null } }, segments: { where: { deletedAt: null } } } } },
    });
    if (!item) throw new NotFoundException('Utility network not found.');
    return item;
  }

  async createNetwork(dto: CreateNetworkDto, actor: Actor, request: RequestActor) {
    demandUtility(actor, dto.utilityType);
    this.assertDistrict(actor, dto.district ?? null);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.utilityNetwork.create({
        data: transformData(dto as unknown as Record<string, unknown>, ['Point']) as Prisma.UtilityNetworkCreateInput,
      });
      await this.audit('network', item.id, 'CREATE', undefined, item, request, tx);
      return item;
    });
  }

  async updateNetwork(id: string, dto: UpdateNetworkDto, actor: Actor, request: RequestActor) {
    const before = await this.prisma.utilityNetwork.findFirst({ where: { id, deletedAt: null, ...networkScope(actor) } });
    if (!before) throw new NotFoundException('Utility network not found.');
    if (dto.utilityType) demandUtility(actor, dto.utilityType);
    this.assertDistrict(actor, dto.district);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.utilityNetwork.update({
        where: { id },
        data: transformData(dto as unknown as Record<string, unknown>, ['Point']) as Prisma.UtilityNetworkUpdateInput,
      });
      await this.audit('network', id, 'UPDATE', before, item, request, tx);
      return item;
    });
  }

  async deleteNetwork(id: string, actor: Actor, request: RequestActor) {
    const before = await this.prisma.utilityNetwork.findFirst({ where: { id, deletedAt: null, ...networkScope(actor) } });
    if (!before) throw new NotFoundException('Utility network not found.');
    const [nodes, segments] = await Promise.all([
      this.prisma.networkNode.count({ where: { networkId: id, deletedAt: null } }),
      this.prisma.networkSegment.count({ where: { networkId: id, deletedAt: null } }),
    ]);
    if (nodes || segments) throw new ConflictException('Delete or transfer the network nodes and segments before archiving this network.');
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.utilityNetwork.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit('network', id, 'DELETE', before, item, request, tx);
      return item;
    });
  }

  async restoreNetwork(id: string, actor: Actor, request: RequestActor) {
    const before = await this.prisma.utilityNetwork.findFirst({ where: { id, deletedAt: { not: null }, ...networkScope(actor) } });
    if (!before) throw new NotFoundException('Deleted utility network not found.');
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.utilityNetwork.update({ where: { id }, data: { deletedAt: null } });
      await this.audit('network', id, 'RESTORE', before, item, request, tx);
      return item;
    });
  }

  listNodes(query: PageQueryDto, actor: Actor, networkId?: string) {
    this.deletedAllowed(query, actor);
    const where = partScoped(
      {
        ...filterQuery(query),
        network: { is: { deletedAt: null } },
        ...(networkId ? { networkId } : {}),
        ...(query.search ? { OR: ['name', 'externalId'].map((field) => ({ [field]: { contains: query.search, mode: 'insensitive' } })) } : {}),
      },
      actor,
    );
    return this.page(
      this.prisma.networkNode.findMany({
        where,
        include: { network: true },
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.networkNode.count({ where }),
      query,
    );
  }

  async getNode(id: string, actor: Actor) {
    return requireInScope(
      await this.prisma.networkNode.findFirst({
        where: { id, deletedAt: null, AND: partWhere(actor) },
        include: { network: true, fromSegments: { where: { deletedAt: null } }, toSegments: { where: { deletedAt: null } } },
      }),
      actor,
      'Network node not found.',
    );
  }

  async createNode(dto: CreateNetworkNodeDto, actor: Actor, request: RequestActor) {
    this.assertDistrict(actor, dto.district ?? null);
    await this.requireActiveNetwork(dto.networkId, actor);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkNode.create({
        data: transformData(dto as unknown as Record<string, unknown>, ['Point']) as Prisma.NetworkNodeUncheckedCreateInput,
      });
      await this.audit('networkNode', item.id, 'CREATE', undefined, item, request, tx);
      return item;
    });
  }

  async updateNode(id: string, dto: UpdateNetworkNodeDto, actor: Actor, request: RequestActor) {
    const item = requireInScope(
      await this.prisma.networkNode.findFirst({ where: { id, deletedAt: null, AND: partWhere(actor) } }),
      actor,
      'Network node not found.',
    );
    this.assertDistrict(actor, dto.district);
    if (dto.networkId && dto.networkId !== item.networkId) {
      await this.requireActiveNetwork(dto.networkId, actor);
      const [fromCount, toCount] = await Promise.all([
        this.prisma.networkSegment.count({ where: { fromNodeId: id, deletedAt: null } }),
        this.prisma.networkSegment.count({ where: { toNodeId: id, deletedAt: null } }),
      ]);
      if (fromCount || toCount) throw new ConflictException('Disconnect this node from its active segments before moving it to another network.');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.networkNode.update({
        where: { id },
        data: transformData(dto as unknown as Record<string, unknown>, ['Point']) as Prisma.NetworkNodeUncheckedUpdateInput,
      });
      await this.audit('networkNode', id, 'UPDATE', item, updated, request, tx);
      return updated;
    });
  }

  async deleteNode(id: string, actor: Actor, request: RequestActor) {
    const item = requireInScope(
      await this.prisma.networkNode.findFirst({ where: { id, deletedAt: null, AND: partWhere(actor) } }),
      actor,
      'Network node not found.',
    );
    const [fromCount, toCount] = await Promise.all([
      this.prisma.networkSegment.count({ where: { fromNodeId: id, deletedAt: null } }),
      this.prisma.networkSegment.count({ where: { toNodeId: id, deletedAt: null } }),
    ]);
    if (fromCount || toCount) throw new ConflictException('Disconnect this node from its active segments before deleting it.');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.networkNode.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit('networkNode', id, 'DELETE', item, updated, request, tx);
      return updated;
    });
  }

  async restoreNode(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(
      await this.prisma.networkNode.findFirst({ where: { id, deletedAt: { not: null }, network: { is: { deletedAt: null } }, AND: partWhere(actor) } }),
      actor,
      'Deleted network node not found or its network is archived.',
    );
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkNode.update({ where: { id }, data: { deletedAt: null } });
      await this.audit('networkNode', id, 'RESTORE', before, item, request, tx);
      return item;
    });
  }

  listSegments(query: PageQueryDto, actor: Actor, networkId?: string) {
    this.deletedAllowed(query, actor);
    const where = partScoped(
      {
        ...filterQuery(query),
        network: { is: { deletedAt: null } },
        ...(networkId ? { networkId } : {}),
        ...(query.search ? { OR: ['name', 'externalId', 'material'].map((field) => ({ [field]: { contains: query.search, mode: 'insensitive' } })) } : {}),
      },
      actor,
    );
    return this.page(
      this.prisma.networkSegment.findMany({
        where,
        include: { network: true, fromNode: true, toNode: true },
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.networkSegment.count({ where }),
      query,
    );
  }

  async getSegment(id: string, actor: Actor) {
    return requireInScope(
      await this.prisma.networkSegment.findFirst({
        where: { id, deletedAt: null, network: { is: { deletedAt: null } }, AND: partWhere(actor) },
        include: { network: true, fromNode: true, toNode: true },
      }),
      actor,
      'Network segment not found.',
    );
  }

  async createSegment(dto: CreateNetworkSegmentDto, actor: Actor, request: RequestActor) {
    this.assertDistrict(actor, dto.district ?? null);
    await this.requireActiveNetwork(dto.networkId, actor);
    await this.requireNetworkNodes(dto.networkId, [dto.fromNodeId, dto.toNodeId]);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkSegment.create({
        data: transformData(dto as unknown as Record<string, unknown>, ['LineString', 'MultiLineString']) as Prisma.NetworkSegmentUncheckedCreateInput,
      });
      await this.audit('networkSegment', item.id, 'CREATE', undefined, item, request, tx);
      return item;
    });
  }

  async updateSegment(id: string, dto: UpdateNetworkSegmentDto, actor: Actor, request: RequestActor) {
    const before = requireInScope(
      await this.prisma.networkSegment.findFirst({ where: { id, deletedAt: null, AND: partWhere(actor) } }),
      actor,
      'Network segment not found.',
    );
    this.assertDistrict(actor, dto.district);
    if (dto.networkId && dto.networkId !== before.networkId) await this.requireActiveNetwork(dto.networkId, actor);
    await this.requireNetworkNodes(dto.networkId ?? before.networkId, [dto.fromNodeId, dto.toNodeId]);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkSegment.update({
        where: { id },
        data: transformData(dto as unknown as Record<string, unknown>, ['LineString', 'MultiLineString']) as Prisma.NetworkSegmentUncheckedUpdateInput,
      });
      await this.audit('networkSegment', id, 'UPDATE', before, item, request, tx);
      return item;
    });
  }

  async deleteSegment(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(
      await this.prisma.networkSegment.findFirst({ where: { id, deletedAt: null, AND: partWhere(actor) } }),
      actor,
      'Network segment not found.',
    );
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkSegment.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit('networkSegment', id, 'DELETE', before, item, request, tx);
      return { id, deleted: true };
    });
  }

  async restoreSegment(id: string, actor: Actor, request: RequestActor) {
    const before = requireInScope(
      await this.prisma.networkSegment.findFirst({ where: { id, deletedAt: { not: null }, network: { is: { deletedAt: null } }, AND: partWhere(actor) } }),
      actor,
      'Deleted network segment not found or its network is archived.',
    );
    await this.requireNetworkNodes(before.networkId, [before.fromNodeId ?? undefined, before.toNodeId ?? undefined]);
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.networkSegment.update({ where: { id }, data: { deletedAt: null } });
      await this.audit('networkSegment', id, 'RESTORE', before, item, request, tx);
      return item;
    });
  }

  /** Sidebar counts, limited to the actor's neighbourhoods. */
  async summary(actor: Actor) {
    const live = { deletedAt: null };
    const attention = { OR: [{ status: { in: ['DAMAGED', 'DESTROYED'] } }, { condition: { in: ['POOR', 'CRITICAL'] } }] };
    const network = networkScope(actor);
    // Each kind only for the roles that read it (a utility company: its own network parts only).
    const seesBuildings = can(actor, 'buildings.view'),
      seesRoads = can(actor, 'roads.view'),
      seesNetworks = can(actor, 'networks.view');
    const zero = Promise.resolve(0);
    const [buildings, roads, networks, nodes, segments, damagedBuildings, damagedRoads, damagedSegments] = await Promise.all([
      seesBuildings ? this.prisma.building.count({ where: scoped(live, actor) }) : zero,
      seesRoads ? this.prisma.road.count({ where: scoped(live, actor) }) : zero,
      seesNetworks ? this.prisma.utilityNetwork.count({ where: network ? { AND: [live, network] } : live }) : zero,
      seesNetworks ? this.prisma.networkNode.count({ where: partScoped(live, actor) }) : zero,
      seesNetworks ? this.prisma.networkSegment.count({ where: partScoped(live, actor) }) : zero,
      seesBuildings ? this.prisma.building.count({ where: scoped({ ...live, ...attention }, actor) }) : zero,
      seesRoads ? this.prisma.road.count({ where: scoped({ ...live, ...attention }, actor) }) : zero,
      seesNetworks ? this.prisma.networkSegment.count({ where: partScoped({ ...live, ...attention }, actor) }) : zero,
    ]);
    return {
      buildings,
      roads,
      networks,
      nodes,
      segments,
      total: buildings + roads + nodes + segments,
      damaged: damagedBuildings + damagedRoads + damagedSegments,
    };
  }

  /**
   * The change log. audit.view reads every entry; audit.view_own reads only the actor's own. Entries about accounts,
   * roles, neighbourhoods and settings are shown only with security.view.
   */
  async auditHistory(query: AuditQueryDto, actor: Actor) {
    const clauses: Prisma.AuditEventWhereInput[] = [];
    if (!can(actor, 'audit.view')) {
      if (!can(actor, 'audit.view_own')) throw new ForbiddenException({ message: 'Your role cannot read the change log.', code: 'FORBIDDEN' });
      clauses.push({ actorId: actor.id });
    }
    if (!can(actor, 'security.view')) clauses.push({ entityType: { notIn: [...ADMIN_ENTITY_TYPES] } });
    const term = query.search?.trim();
    if (term) {
      const named = {
        OR: [
          { name: { contains: term, mode: 'insensitive' as const } },
          { nameAr: { contains: term, mode: 'insensitive' as const } },
          { externalId: { contains: term, mode: 'insensitive' as const } },
        ],
      };
      clauses.push({ OR: [{ actor: { contains: term, mode: 'insensitive' } }, { building: { is: named } }, { road: { is: named } }] });
    }
    if (query.actor) clauses.push({ actor: query.actor });
    if (query.entityType) clauses.push({ entityType: query.entityType });
    if (query.action) clauses.push({ action: query.action });
    // Dates are whole days in Damascus time (UTC+3), matching the dates the console shows.
    if (query.from) clauses.push({ createdAt: { gte: new Date(`${query.from.slice(0, 10)}T00:00:00+03:00`) } });
    if (query.to) clauses.push({ createdAt: { lte: new Date(`${query.to.slice(0, 10)}T23:59:59.999+03:00`) } });
    const where: Prisma.AuditEventWhereInput = clauses.length ? { AND: clauses } : {};
    const named = { select: { id: true, name: true, nameAr: true, externalId: true, deletedAt: true } };
    const [rows, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        include: { building: named, road: named, networkSegment: { select: { id: true, name: true, network: { select: { name: true, nameAr: true } } } } },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.auditEvent.count({ where }),
    ]);
    const names = await this.actorNames(rows.map((row) => row.actor));
    const notes = can(actor, 'notes.view');
    // IP address and user agent stay in the database; the change log shows who changed what, and when.
    const data = rows.map(({ ipAddress: _ip, userAgent: _agent, ...row }) => ({
      ...row,
      before: notes ? row.before : stripNote(row.before),
      after: notes ? row.after : stripNote(row.after),
      actorName: row.actor ? (names.get(row.actor) ?? null) : null,
    }));
    return { data, meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) } };
  }

  /** Display names for the e-mail addresses stored as audit actors. */
  private async actorNames(actors: Array<string | null>) {
    const emails = [...new Set(actors.filter((actor): actor is string => Boolean(actor)))];
    if (!emails.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true, name: true } });
    return new Map(users.map((user) => [user.email, user.name]));
  }

  /**
   * Buildings as the reports see them: limited to the actor's neighbourhoods and, with includePending, with the
   * damage of the newest submitted (not yet approved) assessment in place of the approved value. Used as
   * `FROM ${source}`, aliased "Building" so the statements read the same either way.
   */
  buildingSource(actor: Actor, includePending: boolean) {
    const scope = areaScope(actor);
    const limit = scope ? Prisma.sql`WHERE btrim(b.district) = ANY(${scope}::text[])` : Prisma.empty;
    if (!includePending) return scope ? Prisma.sql`(SELECT * FROM "Building" b ${limit}) AS "Building"` : Prisma.sql`"Building"`;
    return Prisma.sql`(
      SELECT b.id, b.name, b."nameAr", b."externalId", b.district, b."use", b."heritageProtected", b."costCurrency", b."updatedAt", b."deletedAt",
             b."minLongitude", b."maxLongitude", b."minLatitude", b."maxLatitude",
             CASE WHEN p.changes ? 'damagePercent' THEN (p.changes->>'damagePercent')::int ELSE b."damagePercent" END AS "damagePercent",
             b."repairCost"
      FROM "Building" b
      LEFT JOIN LATERAL (SELECT a.changes FROM "assessments" a WHERE a."buildingId" = b.id AND a.status = 'SUBMITTED' ORDER BY a."submittedAt" DESC LIMIT 1) p ON true
      ${limit}) AS "Building"`;
  }

  /** Approvals waiting for this actor (0 without assessments.approve); their own requests count only for a system admin. */
  async pendingCount(actor: Actor) {
    if (!can(actor, 'assessments.approve')) return 0;
    return this.prisma.assessment.count({ where: scoped({ status: 'SUBMITTED', ...decidableBy(actor) }, actor) });
  }

  /**
   * Admin dashboard: every figure is counted in PostgreSQL (one statement per block, FILTER and GROUP BY), never in
   * the browser, and limited to the actor's neighbourhoods. Damage levels use the same bins as damageLevel() in the
   * frontend. Approved values by default; includePending (assessments.approve only) counts submitted damage too.
   */
  async dashboard(actor: Actor, includePending = false) {
    const pending = includePending && can(actor, 'assessments.approve');
    const B = this.buildingSource(actor, pending);
    const live = Prisma.sql`"deletedAt" IS NULL`;
    const scope = areaScope(actor);
    const inArea = scope ? Prisma.sql`AND btrim(district) = ANY(${scope}::text[])` : Prisma.empty;
    // A utility company counts only its own networks.
    const types = utilityScope(actor) as string[];
    const limitedTypes = types.length < ALL_UTILITY_TYPES.length;
    const netUtility = limitedTypes ? Prisma.sql`AND n."utilityType"::text = ANY(${types}::text[])` : Prisma.empty;
    const partUtility = limitedTypes
      ? Prisma.sql`AND "networkId" IN (SELECT id FROM "UtilityNetwork" WHERE "utilityType"::text = ANY(${types}::text[]))`
      : Prisma.empty;
    const networkInArea = scope
      ? Prisma.sql`AND (btrim(n.district) = ANY(${scope}::text[]) OR EXISTS (SELECT 1 FROM "NetworkSegment" s WHERE s."networkId" = n.id AND s."deletedAt" IS NULL AND btrim(s.district) = ANY(${scope}::text[])) OR EXISTS (SELECT 1 FROM "NetworkNode" o WHERE o."networkId" = n.id AND o."deletedAt" IS NULL AND btrim(o.district) = ANY(${scope}::text[])))`
      : Prisma.empty;
    const [[stats], levels, districts, uses, costs, mostDamaged, [counts], [lastEvent], [bounds], networkTypes, pendingReview] = await Promise.all([
      this.prisma.$queryRaw<DashboardStats[]>`
        SELECT count(*)::int AS total,
               count(*) FILTER (WHERE "damagePercent" IS NOT NULL)::int AS assessed,
               count(*) FILTER (WHERE "damagePercent" > 0)::int AS damaged,
               count(*) FILTER (WHERE "damagePercent" >= 75)::int AS severe,
               count(*) FILTER (WHERE "damagePercent" = 100)::int AS destroyed,
               count(*) FILTER (WHERE "heritageProtected")::int AS heritage,
               count(*) FILTER (WHERE nullif(btrim(district), '') IS NOT NULL)::int AS "withDistrict",
               count(*) FILTER (WHERE "use" <> 'OTHER')::int AS "withUse",
               count(*) FILTER (WHERE "repairCost" IS NOT NULL)::int AS "withCost",
               round(avg("damagePercent"), 1)::float8 AS "averageDamage"
        FROM ${B} WHERE ${live}`,
      this.prisma.$queryRaw<{ tone: string; count: number }[]>`
        SELECT CASE WHEN "damagePercent" = 0 THEN 'none' WHEN "damagePercent" < 25 THEN 'light' WHEN "damagePercent" < 50 THEN 'moderate'
                    WHEN "damagePercent" < 75 THEN 'heavy' WHEN "damagePercent" < 100 THEN 'severe' ELSE 'destroyed' END AS tone,
               count(*)::int AS count
        FROM ${B} WHERE ${live} AND "damagePercent" IS NOT NULL GROUP BY 1`,
      this.prisma.$queryRaw<DashboardGroup[]>`
        SELECT btrim(district) AS key, count(*)::int AS total,
               count(*) FILTER (WHERE "damagePercent" IS NOT NULL)::int AS assessed,
               count(*) FILTER (WHERE "damagePercent" > 0)::int AS damaged,
               round(avg("damagePercent"), 1)::float8 AS "averageDamage"
        FROM ${B} WHERE ${live} AND nullif(btrim(district), '') IS NOT NULL
        GROUP BY 1 ORDER BY total DESC, key LIMIT 10`,
      this.prisma.$queryRaw<DashboardGroup[]>`
        SELECT "use"::text AS key, count(*)::int AS total,
               count(*) FILTER (WHERE "damagePercent" IS NOT NULL)::int AS assessed,
               count(*) FILTER (WHERE "damagePercent" > 0)::int AS damaged,
               round(avg("damagePercent"), 1)::float8 AS "averageDamage"
        FROM ${B} WHERE ${live} GROUP BY 1 ORDER BY total DESC, key`,
      this.prisma.$queryRaw<{ currency: string; total: number; buildings: number }[]>`
        SELECT coalesce("costCurrency", 'USD') AS currency, sum("repairCost")::float8 AS total, count(*)::int AS buildings
        FROM ${B} WHERE ${live} AND "repairCost" IS NOT NULL GROUP BY 1 ORDER BY buildings DESC, currency`,
      this.prisma.$queryRaw<DashboardBuilding[]>`
        SELECT id, name, "nameAr", "externalId", district, "use"::text AS use, "damagePercent", "repairCost"::float8 AS "repairCost", "costCurrency", "updatedAt",
               (("minLongitude" + "maxLongitude") / 2)::float8 AS longitude, (("minLatitude" + "maxLatitude") / 2)::float8 AS latitude
        FROM ${B} WHERE ${live} AND "damagePercent" > 0
        ORDER BY "damagePercent" DESC, "updatedAt" DESC, id LIMIT 10`,
      this.prisma.$queryRaw<
        { roads: number; roadsAttention: number; roadsClosed: number; closedMeters: number; networks: number; nodes: number; segments: number }[]
      >`
        SELECT (SELECT count(*) FROM "Road" WHERE ${live} ${inArea})::int AS roads,
               (SELECT count(*) FROM "Road" WHERE ${live} ${inArea} AND (status::text IN ('DAMAGED', 'DESTROYED') OR condition::text IN ('POOR', 'CRITICAL')))::int AS "roadsAttention",
               (SELECT count(DISTINCT c."roadId") FROM "road_closures" c JOIN "Road" r ON r.id = c."roadId"
                 WHERE c.status = 'ACTIVE' AND r."deletedAt" IS NULL ${scope ? Prisma.sql`AND btrim(r.district) = ANY(${scope}::text[])` : Prisma.empty})::int AS "roadsClosed",
               (SELECT coalesce(sum(c."toMeters" - c."fromMeters"), 0) FROM "road_closures" c JOIN "Road" r ON r.id = c."roadId"
                 WHERE c.status = 'ACTIVE' AND r."deletedAt" IS NULL ${scope ? Prisma.sql`AND btrim(r.district) = ANY(${scope}::text[])` : Prisma.empty})::float8 AS "closedMeters",
               (SELECT count(*) FROM "UtilityNetwork" n WHERE n."deletedAt" IS NULL ${networkInArea} ${netUtility})::int AS networks,
               (SELECT count(*) FROM "NetworkNode" WHERE ${live} ${inArea} ${partUtility})::int AS nodes,
               (SELECT count(*) FROM "NetworkSegment" WHERE ${live} ${inArea} ${partUtility})::int AS segments`,
      this.prisma.$queryRaw<{ at: Date | null }[]>`SELECT max("createdAt") AS at FROM "AuditEvent"`,
      // Trimmed extent (0.2% at each edge) so one stray footprint cannot shrink the city to a corner of the mini map.
      this.prisma.$queryRaw<{ west: number | null; east: number | null; south: number | null; north: number | null }[]>`
        WITH c AS (SELECT ("minLongitude" + "maxLongitude") / 2 AS lon, ("minLatitude" + "maxLatitude") / 2 AS lat FROM ${B} WHERE ${live})
        SELECT percentile_cont(0.002) WITHIN GROUP (ORDER BY lon)::float8 AS west, percentile_cont(0.998) WITHIN GROUP (ORDER BY lon)::float8 AS east,
               percentile_cont(0.002) WITHIN GROUP (ORDER BY lat)::float8 AS south, percentile_cont(0.998) WITHIN GROUP (ORDER BY lat)::float8 AS north FROM c`,
      // Per utility type, from the database (sample networks included, flagged by source).
      this.prisma.$queryRaw<{ utilityType: string; networks: number; nodes: number; segments: number; simulated: boolean }[]>`
        SELECT n."utilityType"::text AS "utilityType", count(DISTINCT n.id)::int AS networks,
               (SELECT count(*) FROM "NetworkNode" o JOIN "UtilityNetwork" x ON x.id = o."networkId" WHERE o."deletedAt" IS NULL AND x."utilityType" = n."utilityType" AND x."deletedAt" IS NULL ${scope ? Prisma.sql`AND btrim(o.district) = ANY(${scope}::text[])` : Prisma.empty})::int AS nodes,
               (SELECT count(*) FROM "NetworkSegment" s JOIN "UtilityNetwork" x ON x.id = s."networkId" WHERE s."deletedAt" IS NULL AND x."utilityType" = n."utilityType" AND x."deletedAt" IS NULL ${scope ? Prisma.sql`AND btrim(s.district) = ANY(${scope}::text[])` : Prisma.empty})::int AS segments,
               coalesce(bool_or(n.source = 'simulated'), false) AS simulated
        FROM "UtilityNetwork" n WHERE n."deletedAt" IS NULL ${networkInArea} ${netUtility} GROUP BY n."utilityType" ORDER BY 1`,
      this.pendingCount(actor),
    ]);

    let footprint: { bounds: [number, number, number, number]; columns: number; rows: number; cells: number[]; max: number } | null = null;
    let damagedPoints: { id: string; longitude: number; latitude: number; damagePercent: number }[] = [];
    if (
      bounds?.west != null &&
      bounds.east != null &&
      bounds.south != null &&
      bounds.north != null &&
      bounds.east > bounds.west &&
      bounds.north > bounds.south
    ) {
      const columns = 96;
      const rows = Math.max(
        24,
        Math.min(
          96,
          Math.round(
            (columns * (bounds.north - bounds.south)) / ((bounds.east - bounds.west) * Math.cos((((bounds.north + bounds.south) / 2) * Math.PI) / 180)),
          ),
        ),
      );
      const [cells, points] = await Promise.all([
        this.prisma.$queryRaw<{ col: number; row: number; count: number }[]>`
          WITH c AS (SELECT (("minLongitude" + "maxLongitude") / 2)::float8 AS lon, (("minLatitude" + "maxLatitude") / 2)::float8 AS lat FROM ${B} WHERE ${live})
          SELECT width_bucket(lon, ${bounds.west}, ${bounds.east}, ${columns}) - 1 AS col, width_bucket(lat, ${bounds.south}, ${bounds.north}, ${rows}) - 1 AS row, count(*)::int AS count
          FROM c WHERE lon BETWEEN ${bounds.west} AND ${bounds.east} AND lat BETWEEN ${bounds.south} AND ${bounds.north}
          GROUP BY 1, 2`,
        this.prisma.$queryRaw<{ id: string; longitude: number; latitude: number; damagePercent: number }[]>`
          SELECT id, (("minLongitude" + "maxLongitude") / 2)::float8 AS longitude, (("minLatitude" + "maxLatitude") / 2)::float8 AS latitude, "damagePercent"
          FROM ${B} WHERE ${live} AND "damagePercent" > 0 ORDER BY "damagePercent" DESC LIMIT 1000`,
      ]);
      const grid = Array.from({ length: columns * rows }, () => 0);
      for (const cell of cells) {
        const col = Math.min(columns - 1, Math.max(0, Number(cell.col))),
          row = Math.min(rows - 1, Math.max(0, Number(cell.row)));
        grid[row * columns + col] += cell.count;
      }
      footprint = { bounds: [bounds.west, bounds.south, bounds.east, bounds.north], columns, rows, cells: grid, max: Math.max(0, ...grid) };
      damagedPoints = points;
    }

    let recentChanges: unknown[] | null = null;
    if (canAny(actor, 'audit.view', 'audit.view_own')) {
      const own = can(actor, 'audit.view') ? {} : { actorId: actor.id };
      const events = await this.prisma.auditEvent.findMany({
        where: { entityType: { notIn: ['initial_map_import', ...ADMIN_ENTITY_TYPES] }, ...own },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          actor: true,
          actorRole: true,
          before: true,
          after: true,
          createdAt: true,
          building: { select: { name: true, nameAr: true, externalId: true } },
          road: { select: { name: true, nameAr: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });
      const names = await this.actorNames(events.map((event) => event.actor));
      const notes = can(actor, 'notes.view');
      recentChanges = events.map((event) => ({
        ...event,
        before: notes ? event.before : stripNote(event.before),
        after: notes ? event.after : stripNote(event.after),
        actorName: event.actor ? (names.get(event.actor) ?? null) : null,
      }));
    }

    const distribution = Object.fromEntries(DAMAGE_BINS.map((bin) => [bin.tone, levels.find((level) => level.tone === bin.tone)?.count ?? 0]));
    // Building figures (damage, costs, heritage, uses) only for roles that read buildings; roads only with roads.view;
    // the network figures follow the utility scope above. A utility company gets its networks and the footprint.
    const seesBuildings = can(actor, 'buildings.view'),
      seesRoads = can(actor, 'roads.view'),
      seesNetworks = can(actor, 'networks.view');
    return {
      buildings: !seesBuildings
        ? null
        : {
            total: stats.total,
            assessed: stats.assessed,
            unassessed: stats.total - stats.assessed,
            damaged: stats.damaged,
            severe: stats.severe,
            destroyed: stats.destroyed,
            heritage: stats.heritage,
            averageDamage: stats.averageDamage,
            distribution,
            coverage: { district: stats.withDistrict, use: stats.withUse, cost: stats.withCost },
            costs,
          },
      byDistrict: seesBuildings ? districts : [],
      byUse: seesBuildings ? uses : [],
      roads: seesRoads
        ? { total: counts.roads, attention: counts.roadsAttention, closed: counts.roadsClosed, closedKm: Math.round(counts.closedMeters / 10) / 100 }
        : null,
      networks: seesNetworks ? { total: counts.networks, nodes: counts.nodes, segments: counts.segments, byType: networkTypes } : null,
      mostDamaged: seesBuildings ? mostDamaged : [],
      recentChanges,
      footprint,
      damagedPoints: seesBuildings ? damagedPoints : [],
      pendingReview,
      includesPending: pending,
      scope: scope ? { limited: true, districts: scope } : { limited: false, districts: [] },
      lastChangeAt: lastEvent?.at ?? null,
      generatedAt: new Date(),
    };
  }

  /** Cost estimator's landing: approved buildings without a repair cost (damage first) and the cost totals. */
  async costWorklist(actor: Actor, page = 1, limit = 25) {
    const where = scoped({ deletedAt: null, damagePercent: { gt: 0 }, repairCost: null }, actor);
    const [rows, total, totals] = await Promise.all([
      this.prisma.building.findMany({
        where,
        orderBy: [{ damagePercent: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.building.count({ where }),
      this.prisma.building.groupBy({
        by: ['costCurrency'],
        where: scoped({ deletedAt: null, repairCost: { not: null } }, actor),
        _sum: { repairCost: true },
        _count: { _all: true },
      }),
    ]);
    return {
      data: rows.map((row) => withoutHiddenNotes(row, actor)),
      meta: { page, limit, total, pages: Math.ceil(total / limit) },
      costs: totals.map((row) => ({ currency: row.costCurrency ?? 'USD', total: Number(row._sum.repairCost ?? 0), buildings: row._count._all })),
    };
  }

  /** Heritage specialist's landing: protected buildings, and buildings missing heritage fields (year, material). */
  async heritageWorklist(actor: Actor, filter: 'protected' | 'missing', page = 1, limit = 25) {
    const missing = { OR: [{ constructionYear: null }, { material: 'UNKNOWN' as const }] };
    const where = scoped({ deletedAt: null, ...(filter === 'protected' ? { heritageProtected: true } : { heritageProtected: true, ...missing }) }, actor);
    const [rows, total, protectedCount, missingCount] = await Promise.all([
      this.prisma.building.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.building.count({ where }),
      this.prisma.building.count({ where: scoped({ deletedAt: null, heritageProtected: true }, actor) }),
      this.prisma.building.count({ where: scoped({ deletedAt: null, heritageProtected: true, ...missing }, actor) }),
    ]);
    return {
      data: rows.map((row) => withoutHiddenNotes(row, actor)),
      meta: { page, limit, total, pages: Math.ceil(total / limit) },
      counts: { protected: protectedCount, missing: missingCount },
    };
  }

  private csv(columns: string[], rows: Record<string, unknown>[]) {
    const cell = (value: unknown) => {
      if (value == null) return '';
      const text = String(value);
      // Quote fields with separators or quotes; prefix formula-like text so spreadsheets never execute it.
      const safe = /^[=+\-@\t\r]/.test(text) && typeof value === 'string' ? `'${text}` : text;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return '﻿' + [columns.join(','), ...rows.map((row) => columns.map((column) => cell(row[column])).join(','))].join('\r\n') + '\r\n';
  }

  /** The buildings register as CSV (UTF-8 with a byte-order mark, so spreadsheet apps read Arabic names correctly). */
  async exportBuildingsCsv(actor: Actor) {
    const scope = areaScope(actor);
    const notes = can(actor, 'notes.view');
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT id, "externalId", "nameAr", name, "use"::text AS use, status::text AS status, condition::text AS condition, district, address,
             "damagePercent", "repairCost"::float8 AS "repairCost", "costCurrency", "heritageProtected", material::text AS material, levels,
             "heightMeters"::float8 AS "heightMeters", "footprintAreaSqm"::float8 AS "footprintAreaSqm", "constructionYear",
             to_char("inspectionDate", 'YYYY-MM-DD') AS "inspectionDate", to_char("nextInspectionDate", 'YYYY-MM-DD') AS "nextInspectionDate",
             round(((("minLongitude" + "maxLongitude") / 2))::numeric, 7)::float8 AS longitude, round(((("minLatitude" + "maxLatitude") / 2))::numeric, 7)::float8 AS latitude,
             "editorNote", to_char("updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"
      FROM "Building" WHERE "deletedAt" IS NULL ${scope ? Prisma.sql`AND btrim(district) = ANY(${scope}::text[])` : Prisma.empty} ORDER BY "externalId" NULLS LAST, id`;
    const columns = [
      'id',
      'externalId',
      'nameAr',
      'name',
      'use',
      'status',
      'condition',
      'district',
      'address',
      'damagePercent',
      'repairCost',
      'costCurrency',
      'heritageProtected',
      'material',
      'levels',
      'heightMeters',
      'footprintAreaSqm',
      'constructionYear',
      'inspectionDate',
      'nextInspectionDate',
      'longitude',
      'latitude',
      ...(notes ? ['editorNote'] : []),
      'updatedAt',
    ];
    return this.csv(columns, rows);
  }

  /** Cost report: every building with damage or a cost, and the totals per currency at the end. */
  async exportCostsCsv(actor: Actor) {
    const scope = areaScope(actor);
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT id, "externalId", "nameAr", name, district, "damagePercent", "repairCost"::float8 AS "repairCost", coalesce("costCurrency", 'USD') AS "costCurrency",
             to_char("inspectionDate", 'YYYY-MM-DD') AS "inspectionDate", to_char("updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"
      FROM "Building" WHERE "deletedAt" IS NULL AND ("repairCost" IS NOT NULL OR "damagePercent" > 0)
      ${scope ? Prisma.sql`AND btrim(district) = ANY(${scope}::text[])` : Prisma.empty}
      ORDER BY "repairCost" DESC NULLS LAST, "damagePercent" DESC NULLS LAST, id`;
    return this.csv(['id', 'externalId', 'nameAr', 'name', 'district', 'damagePercent', 'repairCost', 'costCurrency', 'inspectionDate', 'updatedAt'], rows);
  }

  /** Every active asset in the actor's neighbourhoods as one GeoJSON FeatureCollection (export). */
  async geojson(actor: Actor) {
    const live = { deletedAt: null };
    const [buildings, roads, nodes, segments] = await Promise.all([
      this.prisma.building.findMany({
        where: scoped(live, actor),
        select: {
          id: true,
          externalId: true,
          name: true,
          nameAr: true,
          use: true,
          status: true,
          condition: true,
          district: true,
          damagePercent: true,
          repairCost: true,
          costCurrency: true,
          heritageProtected: true,
          geometry: true,
        },
      }),
      this.prisma.road.findMany({
        where: scoped(live, actor),
        select: {
          id: true,
          externalId: true,
          name: true,
          nameAr: true,
          roadClass: true,
          status: true,
          condition: true,
          district: true,
          deadEnd: true,
          deadEndNote: true,
          deadEndReview: true,
          geometry: true,
          closures: { where: { status: 'ACTIVE' }, select: CLOSURE_SUMMARY },
        },
      }),
      this.prisma.networkNode.findMany({ where: partScoped(live, actor), include: { network: { select: { utilityType: true, name: true, source: true } } } }),
      this.prisma.networkSegment.findMany({
        where: partScoped(live, actor),
        include: { network: { select: { utilityType: true, name: true, source: true } } },
      }),
    ]);
    const feature = (kind: string, item: { id: string; geometry: unknown; [key: string]: unknown }) => {
      const { id, geometry: shape, network, minLongitude: _a, minLatitude: _b, maxLongitude: _c, maxLatitude: _d, ...properties } = item;
      const net = network as { utilityType: string; name: string; source: string | null } | undefined;
      return {
        type: 'Feature',
        id,
        geometry: shape,
        properties: {
          kind,
          ...properties,
          ...(Array.isArray(properties.closures) ? { closures: (properties.closures as Parameters<typeof closureOut>[0][]).map(closureOut) } : {}),
          ...(net ? { utilityType: net.utilityType, networkName: net.name, sampleData: (properties.source ?? net.source) === 'simulated' } : {}),
        },
      };
    };
    return {
      type: 'FeatureCollection',
      features: [
        ...buildings.map((item) => feature('building', item)),
        ...roads.map((item) => feature('road', item)),
        ...nodes.map((item) => feature('network-node', item)),
        ...segments.map((item) => feature('network-segment', item)),
      ],
    };
  }

  /**
   * Map overlay for the 3D map: changed buildings and roads in a bounding box, limited to the actor's
   * neighbourhoods. Utility networks come from GET /networks/geojson. includePending (assessments.approve only)
   * shows the damage of submitted assessments in place of the approved value.
   */
  async mapGeojson(rawBbox: string, actor: Actor, includePending = false) {
    const [minLon, minLat, maxLon, maxLat] = parseBbox(rawBbox);
    const pending = includePending && can(actor, 'assessments.approve');
    const overlaps = { maxLongitude: { gte: minLon }, minLongitude: { lte: maxLon }, maxLatitude: { gte: minLat }, minLatitude: { lte: maxLat } };
    const mapManagedOnly = { OR: [{ source: null }, { source: { not: importedMapSource } }] };
    // Pending damage only: a pending data edit (shape or data) is shown to its author alone, never on everyone's map.
    const pendingIds = pending
      ? (
          await this.prisma.assessment.findMany({
            where: scoped({ status: 'SUBMITTED', entityType: 'building', kind: 'DAMAGE' }, actor),
            select: { buildingId: true },
          })
        )
          .map((row) => row.buildingId)
          .filter((id): id is string => Boolean(id))
      : [];
    // Roles that do not read buildings (utility companies) get no building overlay: no damage, costs or notes.
    const seesBuildings = can(actor, 'buildings.view'),
      seesRoads = can(actor, 'roads.view');
    // Imported records whose data or shape was changed by an approved data edit are sent too, so the map draws the
    // approved shape instead of the one in the local files.
    const edited = await this.prisma.assessment.findMany({
      where: { kind: 'DATA_EDIT', status: 'APPROVED', entityType: { in: ['building', 'road'] } },
      select: { entityType: true, entityId: true },
      distinct: ['entityType', 'entityId'],
    });
    const editedBuildings = edited.filter((row) => row.entityType === 'building').map((row) => row.entityId),
      editedRoads = edited.filter((row) => row.entityType === 'road').map((row) => row.entityId);
    const [buildingIds, roadIds] = await Promise.all([
      !seesBuildings
        ? []
        : // Imported buildings are already drawn from local files; send them only when an editor changed how they look (colour, note, damage).
          this.prisma.building.findMany({
            where: scoped(
              {
                ...overlaps,
                deletedAt: null,
                OR: [
                  ...mapManagedOnly.OR,
                  { displayColor: { not: null } },
                  { editorNote: { not: null } },
                  { damagePercent: { gt: 0 } },
                  { repairCost: { not: null } },
                  ...(pendingIds.length ? [{ id: { in: pendingIds } }] : []),
                  ...(editedBuildings.length ? [{ id: { in: editedBuildings } }] : []),
                ],
              },
              actor,
            ),
            select: { id: true },
            orderBy: { id: 'asc' },
            take: 5000,
          }),
      !seesRoads
        ? []
        : this.prisma.road.findMany({
            where: scoped(
              {
                ...overlaps,
                deletedAt: null,
                OR: [
                  ...mapManagedOnly.OR,
                  { deadEnd: { not: 'NONE' as const } },
                  { closures: { some: { status: 'ACTIVE' as const } } },
                  ...(editedRoads.length ? [{ id: { in: editedRoads } }] : []),
                ],
              },
              actor,
            ),
            select: { id: true },
            orderBy: { id: 'asc' },
            take: 5000,
          }),
    ]);
    const [buildings, roads, submitted] = await Promise.all([
      buildingIds.length
        ? this.prisma.building.findMany({
            where: { id: { in: buildingIds.map(({ id }) => id) }, deletedAt: null },
            select: {
              id: true,
              externalId: true,
              name: true,
              nameAr: true,
              use: true,
              status: true,
              condition: true,
              levels: true,
              heightMeters: true,
              district: true,
              displayColor: true,
              editorNote: true,
              damagePercent: true,
              repairCost: true,
              costCurrency: true,
              geometry: true,
            },
          })
        : [],
      roadIds.length
        ? this.prisma.road.findMany({
            where: { id: { in: roadIds.map(({ id }) => id) }, deletedAt: null },
            select: {
              id: true,
              externalId: true,
              name: true,
              nameAr: true,
              roadClass: true,
              surface: true,
              status: true,
              condition: true,
              district: true,
              lanes: true,
              widthMeters: true,
              oneWay: true,
              deadEnd: true,
              deadEndNote: true,
              deadEndReview: true,
              geometry: true,
              closures: { where: { status: 'ACTIVE' }, select: CLOSURE_SUMMARY },
            },
          })
        : [],
      pendingIds.length
        ? this.prisma.assessment.findMany({
            where: { status: 'SUBMITTED', kind: 'DAMAGE', buildingId: { in: pendingIds } },
            orderBy: { submittedAt: 'asc' },
            select: { buildingId: true, changes: true },
          })
        : [],
    ]);
    const pendingChanges = new Map(submitted.map((row) => [row.buildingId!, row.changes as Record<string, unknown>]));
    const notes = can(actor, 'notes.view');
    const damaged = (status: string, condition: string) => ['DAMAGED', 'DESTROYED'].includes(status) || ['POOR', 'CRITICAL'].includes(condition);
    return {
      type: 'FeatureCollection',
      features: [
        ...buildings.map((approved) => {
          const changes = pendingChanges.get(approved.id);
          const item = changes ? ({ ...approved, ...pick(changes, ['damagePercent', 'status', 'condition', 'geometry']) } as typeof approved) : approved;
          const editorNote = notes ? item.editorNote : null;
          return {
            type: 'Feature',
            id: item.externalId ?? item.id,
            geometry: item.geometry,
            properties: {
              assetId: item.id,
              pending: Boolean(changes),
              edited: editedBuildings.includes(item.id),
              kind: 'building',
              source: 'city-assets-database',
              name: item.name,
              nameAr: item.nameAr,
              district: item.district,
              status: item.status,
              condition: item.condition,
              displayColor: item.displayColor,
              editorNote,
              damagePercent: item.damagePercent,
              repairCost: item.repairCost == null ? null : Number(item.repairCost),
              costCurrency: item.costCurrency,
              tags: {
                ...(item.displayColor ? { 'building:colour': item.displayColor } : {}),
                ...(editorNote ? { 'editor:note': editorNote } : {}),
                osm_id: item.externalId ?? item.id,
                building: item.use === 'COMMERCIAL' ? 'commercial' : item.use === 'RELIGIOUS' ? 'religious' : item.use === 'INDUSTRIAL' ? 'industrial' : 'yes',
                ...(item.levels ? { 'building:levels': String(item.levels) } : {}),
                ...(item.heightMeters ? { height: String(item.heightMeters) } : {}),
                ...(damaged(item.status, item.condition) ? { damage: 'yes' } : {}),
                ...(item.name ? { name: item.name } : {}),
                ...(item.nameAr ? { 'name:ar': item.nameAr } : {}),
              },
            },
          };
        }),
        ...roads.map((item) => ({
          type: 'Feature',
          id: item.externalId ?? item.id,
          geometry: item.geometry,
          properties: {
            kind: 'road',
            assetId: item.id,
            edited: editedRoads.includes(item.id),
            deadEnd: item.deadEnd,
            deadEndNote: item.deadEndNote,
            deadEndReview: item.deadEndReview,
            closures: item.closures.map(closureOut),
            source: 'city-assets-database',
            name: item.name,
            nameAr: item.nameAr,
            district: item.district,
            status: item.status,
            condition: item.condition,
            tags: {
              osm_id: item.externalId ?? item.id,
              highway: item.roadClass.toLowerCase(),
              ...(item.surface !== 'UNKNOWN' ? { surface: item.surface.toLowerCase() } : {}),
              ...(item.name ? { name: item.name } : {}),
              ...(item.nameAr ? { 'name:ar': item.nameAr } : {}),
            },
          },
        })),
      ],
    };
  }
}

/** What the map and the GeoJSON export carry about an active closure. */
const CLOSURE_SUMMARY = {
  id: true,
  whole: true,
  fromMeters: true,
  toMeters: true,
  geometry: true,
  reason: true,
  note: true,
  closedSince: true,
  reopenExpected: true,
  needsReview: true,
} as const;
const closureOut = (
  row: { fromMeters: Prisma.Decimal; toMeters: Prisma.Decimal; closedSince: Date; reopenExpected: Date | null } & Record<string, unknown>,
) => ({
  ...row,
  fromMeters: Number(row.fromMeters),
  toMeters: Number(row.toMeters),
  closedSince: row.closedSince.toISOString().slice(0, 10),
  reopenExpected: row.reopenExpected ? row.reopenExpected.toISOString().slice(0, 10) : null,
});

const pick = (source: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((key) => key in source).map((key) => [key, source[key]]));

/** Change-log snapshots of buildings, without the internal note (for roles without notes.view). */
function stripNote(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('editorNote' in value)) return value;
  const { editorNote: _note, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** Change-log entries about accounts and configuration, readable only with security.view. */
export const ADMIN_ENTITY_TYPES = ['user', 'role', 'neighborhood', 'settings'] as const;

/** minLongitude,minLatitude,maxLongitude,maxLatitude in WGS84, at most one degree on each side. */
export function parseBbox(rawBbox: string) {
  const bbox = String(rawBbox ?? '')
    .split(',')
    .map(Number);
  if (
    bbox.length !== 4 ||
    bbox.some((value) => !Number.isFinite(value)) ||
    bbox[0] < -180 ||
    bbox[2] > 180 ||
    bbox[1] < -90 ||
    bbox[3] > 90 ||
    bbox[0] >= bbox[2] ||
    bbox[1] >= bbox[3]
  ) {
    throw new BadRequestException('bbox must be minLongitude,minLatitude,maxLongitude,maxLatitude in WGS84.');
  }
  if (bbox[2] - bbox[0] > 1 || bbox[3] - bbox[1] > 1) throw new BadRequestException('Map requests are limited to a 1 degree by 1 degree area.');
  return bbox as [number, number, number, number];
}
