/**
 * OSM XML (API 0.6) from the export data, in WGS84.
 *
 * IDs: a building or road that came from OSM keeps its way (or relation) ID, written with version="1" because JOSM
 * refuses a positive ID without a version; the real OSM version is not known here. Every other way, relation and node
 * gets a stable negative ID, hashed from the record's ID (or, for nodes, from the coordinate rounded to 1e-7°), so
 * the same feature has the same ID in every export. Points shared by several ways are written once.
 * The file carries upload="never" and a notice: networks and towers are simulated sample data, and the file must not
 * be uploaded to the public OpenStreetMap.
 */
import { linesOf, pointOf, polygonsOf, type Position } from './geo.js';
import type { ExportBuilding, ExportData, ExportNode, ExportRoad, ExportSegment, ExportTower } from './export-data.js';
import { endsMarked, endsOf } from '../assets/road-ends.js';
import { splitAt } from '../assets/closures.js';

/** OSM-readable reason of a closure (note=…), in English like the other OSM values. */
const CLOSURE_NOTE: Record<string, string> = {
  RUBBLE: 'Closed: rubble',
  BARRIER: 'Closed: barrier',
  MAINTENANCE: 'Closed: maintenance',
  BUILDING_COLLAPSE: 'Closed: building collapse',
  OTHER: 'Closed',
};

export const SAMPLE_NOTICE =
  'Utility networks and telecom towers in this file are SIMULATED SAMPLE DATA, not surveyed assets. Do not upload this file or any part of it to the public OpenStreetMap.';
export const OSM_ATTRIBUTION = 'Building and road geometry and source tags: © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).';

type Tags = Record<string, string | number | boolean | null | undefined>;

/** 52-bit FNV-1a style hash (two 32-bit lanes), positive and below 2^52. */
export function hash52(text: string): number {
  let a = 0x811c9dc5,
    b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return (a & 0xfffff) * 0x100000000 + b || 1;
}

// eslint-disable-next-line no-control-regex -- matching control characters is the point: XML 1.0 forbids them.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g;
/** XML attribute text: control characters removed (illegal in XML 1.0) and the five special characters escaped. */
export function escapeXml(value: string): string {
  return value.replace(CONTROL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
/** OSM allows at most 255 characters in a key or value. */
const clip = (value: string) => Array.from(value).slice(0, 255).join('');

const ROAD_HIGHWAY: Record<string, string> = {
  MOTORWAY: 'motorway',
  TRUNK: 'trunk',
  PRIMARY: 'primary',
  SECONDARY: 'secondary',
  TERTIARY: 'tertiary',
  RESIDENTIAL: 'residential',
  LIVING_STREET: 'living_street',
  SERVICE: 'service',
  PEDESTRIAN: 'pedestrian',
  FOOTWAY: 'footway',
  TRACK: 'track',
  OTHER: 'road',
};
const ROAD_SURFACE: Record<string, string> = {
  ASPHALT: 'asphalt',
  CONCRETE: 'concrete',
  PAVING_STONES: 'paving_stones',
  COBBLESTONE: 'cobblestone',
  GRAVEL: 'gravel',
  DIRT: 'dirt',
  SAND: 'sand',
  UNPAVED: 'unpaved',
};
const lower = (value: string) => value.toLowerCase();

/** The numeric OSM ID of a "way/123", "relation/123", "w123" or "r123" external ID. */
export function osmRef(externalId: string | null | undefined): { type: 'way' | 'relation'; id: number } | null {
  const match = /^(way|relation|w|r)\/?(\d+)$/.exec(String(externalId ?? '').trim());
  if (!match) return null;
  return { type: match[1].startsWith('w') ? 'way' : 'relation', id: Number(match[2]) };
}

export function buildingTags(building: ExportBuilding): Tags {
  const ref = osmRef(building.externalId);
  return {
    ...building.tags,
    building: building.tags.building ?? 'yes',
    'building:levels': building.levels ?? building.tags['building:levels'],
    height: building.heightMeters ?? building.tags.height,
    name: building.nameAr ?? building.name ?? building.tags.name,
    'name:ar': building.nameAr ?? building.tags['name:ar'],
    'name:en': building.name ?? building.tags['name:en'],
    'aleppo:id': building.id,
    'aleppo:osm_id': ref ? `${ref.type}/${ref.id}` : undefined,
    'aleppo:damage_percent': building.damagePercent,
    'aleppo:condition': lower(building.condition),
    'aleppo:status': lower(building.status),
    'aleppo:use': lower(building.use),
    'aleppo:heritage': building.heritageProtected ? 'yes' : 'no',
    'aleppo:district': building.district,
    'aleppo:pending': building.pending ? 'yes' : undefined,
    'aleppo:repair_cost': building.repairCost,
    'aleppo:cost_currency': building.repairCost != null ? building.costCurrency : undefined,
    'aleppo:note': building.note,
  };
}

export function roadTags(road: ExportRoad): Tags {
  const ref = osmRef(road.externalId);
  return {
    ...road.tags,
    highway: road.tags.highway ?? ROAD_HIGHWAY[road.roadClass] ?? 'road',
    name: road.nameAr ?? road.name ?? road.tags.name,
    'name:ar': road.nameAr ?? road.tags['name:ar'],
    'name:en': road.name ?? road.tags['name:en'],
    surface: ROAD_SURFACE[road.surface] ?? road.tags.surface,
    width: road.widthMeters ?? road.tags.width,
    lanes: road.lanes ?? road.tags.lanes,
    oneway: road.oneWay ? 'yes' : road.tags.oneway,
    'aleppo:id': road.id,
    'aleppo:osm_id': ref ? `${ref.type}/${ref.id}` : undefined,
    'aleppo:condition': lower(road.condition),
    'aleppo:status': lower(road.status),
    'aleppo:district': road.district,
  };
}

const SUBSTANCE: Record<string, string> = { WATER: 'water', WASTEWATER: 'sewage', STORMWATER: 'rainwater' };
export function segmentTags(segment: ExportSegment): Tags {
  const common: Tags = {
    'aleppo:id': segment.id,
    'aleppo:network': segment.networkName,
    'aleppo:utility': lower(segment.utilityType),
    'aleppo:status': lower(segment.status),
    'aleppo:condition': lower(segment.condition),
    'aleppo:district': segment.district,
    'aleppo:sample': segment.sample ? 'yes' : undefined,
    material: segment.material ?? undefined,
  };
  const overhead = segment.assetKind === 'OVERHEAD_LINE';
  if (segment.utilityType in SUBSTANCE)
    return {
      man_made: 'pipeline',
      substance: SUBSTANCE[segment.utilityType],
      location: 'underground',
      diameter: segment.diameterMm ?? undefined,
      ...common,
    };
  if (segment.utilityType === 'ELECTRICITY') {
    const volts = segment.voltageKv != null ? Math.round(segment.voltageKv * 1000) : Number(segment.attributes.voltageV) || undefined;
    // Distribution (mains to about 45 kV) on poles is a minor_line; anything above is a line; buried is a cable.
    return overhead
      ? { power: volts != null && volts > 45000 ? 'line' : 'minor_line', voltage: volts, ...common }
      : { power: 'cable', location: 'underground', voltage: volts, ...common };
  }
  return { communication: 'line', location: overhead ? 'overhead' : 'underground', ...common };
}

const MANHOLE: Record<string, string> = { WATER: 'water', WASTEWATER: 'sewer', STORMWATER: 'drain', ELECTRICITY: 'power', TELECOMMUNICATIONS: 'telecom' };
export function nodeTags(node: ExportNode): Tags {
  const kind = node.nodeKind;
  const own: Tags =
    kind === 'POLE'
      ? node.utilityType === 'ELECTRICITY'
        ? { power: 'pole' }
        : { man_made: 'utility_pole', utility: 'telecom' }
      : kind === 'TRANSFORMER'
        ? { power: 'transformer' }
        : kind === 'SUBSTATION'
          ? { power: 'substation' }
          : kind === 'EXCHANGE'
            ? { telecom: 'exchange' }
            : kind === 'MANHOLE'
              ? { man_made: 'manhole', manhole: MANHOLE[node.utilityType] }
              : kind === 'VALVE'
                ? { pipeline: 'valve' }
                : kind === 'HYDRANT'
                  ? { emergency: 'fire_hydrant' }
                  : kind === 'TANK'
                    ? { man_made: 'storage_tank', content: 'water' }
                    : {};
  return {
    ...own,
    'aleppo:id': node.id,
    'aleppo:node_kind': lower(kind),
    'aleppo:utility': lower(node.utilityType),
    'aleppo:status': lower(node.status),
    'aleppo:district': node.district,
    'aleppo:sample': node.sample ? 'yes' : undefined,
  };
}

export function towerTags(tower: ExportTower): Tags {
  return {
    man_made: 'mast',
    'tower:type': 'communication',
    'communication:mobile_phone': 'yes',
    operator: tower.operator.name,
    height: tower.antennaHeightM,
    name: tower.nameAr ?? tower.name,
    'name:ar': tower.nameAr,
    'name:en': tower.name,
    'aleppo:id': tower.id,
    'aleppo:operator_code': tower.operator.code,
    'aleppo:technologies': tower.technologies.join(';') || undefined,
    'aleppo:status': lower(tower.status),
    'aleppo:district': tower.district,
    'aleppo:sample': tower.sample ? 'yes' : undefined,
    'aleppo:created_by': tower.createdBy,
    'aleppo:updated_by': tower.updatedBy,
  };
}

type Way = { id: number; positive: boolean; nodes: number[]; tags: Tags };
type Relation = { id: number; positive: boolean; members: { type: 'way'; ref: number; role: string }[]; tags: Tags };
type OsmNode = { id: number; lon: number; lat: number; tags: Tags | null };

export type OsmStats = { nodes: number; ways: number; relations: number; keptOsmIds: number };

/** Builds the document in memory (the city is ~30 MB of XML) and hands it out in chunks. */
export class OsmDocument {
  private nodes = new Map<string, OsmNode>();
  private nodeIds = new Set<number>();
  private ways: Way[] = [];
  private relations: Relation[] = [];
  private wayIds = new Set<number>();
  private relationIds = new Set<number>();
  private bounds = [Infinity, Infinity, -Infinity, -Infinity];

  private negative(used: Set<number>, seed: string) {
    let id = -hash52(seed);
    while (used.has(id)) id = -hash52(`${seed}#${id}`);
    used.add(id);
    return id;
  }
  private claim(used: Set<number>, wanted: number | null, seed: string) {
    if (wanted != null && wanted > 0 && !used.has(wanted)) {
      used.add(wanted);
      return { id: wanted, positive: true };
    }
    return { id: this.negative(used, seed), positive: false };
  }

  /** The node at a coordinate (one per coordinate rounded to 1e-7°). */
  node([lon, lat]: Position): number {
    const key = `${lon.toFixed(7)},${lat.toFixed(7)}`;
    const existing = this.nodes.get(key);
    if (existing) return existing.id;
    const id = this.negative(this.nodeIds, `node:${key}`);
    this.nodes.set(key, { id, lon: Number(lon.toFixed(7)), lat: Number(lat.toFixed(7)), tags: null });
    this.bounds = [Math.min(this.bounds[0], lon), Math.min(this.bounds[1], lat), Math.max(this.bounds[2], lon), Math.max(this.bounds[3], lat)];
    return id;
  }
  /** Adds tags to the node at a coordinate (a road's dead-end node: noexit=yes), creating it if needed. */
  tagNode(position: Position, tags: Tags) {
    this.node(position);
    const node = this.nodes.get(`${position[0].toFixed(7)},${position[1].toFixed(7)}`)!;
    node.tags = { ...(node.tags ?? {}), ...tags };
  }

  /** A tagged point: the coordinate's node when it has no tags yet, otherwise a node of its own at the same place. */
  point(position: Position, tags: Tags, seed: string) {
    const id = this.node(position);
    const key = `${position[0].toFixed(7)},${position[1].toFixed(7)}`;
    const node = this.nodes.get(key)!;
    if (!node.tags) {
      node.tags = tags;
      return;
    }
    const own = this.negative(this.nodeIds, `point:${seed}`);
    this.nodes.set(`${key}#${seed}`, { id: own, lon: node.lon, lat: node.lat, tags });
    void id;
  }

  private ring(points: Position[]): number[] {
    const refs = points.map((p) => this.node(p));
    if (refs.length && refs[0] !== refs[refs.length - 1]) refs.push(refs[0]);
    return refs;
  }

  /** An area: a closed way when it is one ring, else a multipolygon relation with untagged member ways. */
  area(geometry: unknown, tags: Tags, recordId: string, externalId: string | null) {
    const polygons = polygonsOf(geometry).filter((rings) => rings[0]?.length >= 3);
    if (!polygons.length) return;
    const ref = osmRef(externalId);
    if (polygons.length === 1 && polygons[0].length === 1 && ref?.type !== 'relation') {
      const { id, positive } = this.claim(this.wayIds, ref?.id ?? null, `way:${recordId}`);
      this.ways.push({ id, positive, nodes: this.ring(polygons[0][0]), tags });
      return;
    }
    const members: Relation['members'] = [];
    polygons.forEach((rings, p) =>
      rings.forEach((ring, r) => {
        if (ring.length < 3) return;
        const id = this.negative(this.wayIds, `way:${recordId}:${p}:${r}`);
        this.ways.push({ id, positive: false, nodes: this.ring(ring), tags: {} });
        members.push({ type: 'way', ref: id, role: r === 0 ? 'outer' : 'inner' });
      }),
    );
    const { id, positive } = this.claim(this.relationIds, ref?.type === 'relation' ? ref.id : null, `relation:${recordId}`);
    this.relations.push({ id, positive, members, tags: { type: 'multipolygon', ...tags } });
  }

  /** A line (one way per LineString part), keeping an OSM way ID on the first part. */
  line(geometry: unknown, tags: Tags, recordId: string, externalId: string | null) {
    const ref = osmRef(externalId);
    linesOf(geometry).forEach((points, index) => {
      if (points.length < 2) return;
      const { id, positive } = this.claim(this.wayIds, index === 0 && ref?.type === 'way' ? ref.id : null, `way:${recordId}:${index}`);
      this.ways.push({ id, positive, nodes: points.map((p) => this.node(p)), tags });
    });
  }

  stats(): OsmStats {
    return {
      nodes: this.nodes.size,
      ways: this.ways.length,
      relations: this.relations.length,
      keptOsmIds: this.ways.filter((w) => w.positive).length + this.relations.filter((r) => r.positive).length,
    };
  }

  *chunks(header: { generatedAt: string; description: string }): Generator<string> {
    const tag = (tags: Tags | null) =>
      Object.entries(tags ?? {})
        .filter(([, value]) => value != null && value !== '')
        .map(([key, value]) => `    <tag k="${escapeXml(clip(key))}" v="${escapeXml(clip(String(value)))}"/>\n`)
        .join('');
    const version = (positive: boolean) => (positive ? ' version="1"' : '');
    yield '<?xml version="1.0" encoding="UTF-8"?>\n';
    yield '<osm version="0.6" generator="Aleppo city assets export" upload="never">\n';
    // An XML comment may not contain "--".
    const comment = (text: string) => `  <!-- ${text.replace(/-{2,}/g, '-')} -->\n`;
    yield comment(header.description);
    yield comment(SAMPLE_NOTICE);
    yield comment(OSM_ATTRIBUTION);
    yield comment(`Generated ${header.generatedAt}. Positive IDs are the source OSM IDs; their version="1" is a placeholder, not the OSM version.`);
    if (Number.isFinite(this.bounds[0]))
      yield `  <bounds minlat="${this.bounds[1].toFixed(7)}" minlon="${this.bounds[0].toFixed(7)}" maxlat="${this.bounds[3].toFixed(7)}" maxlon="${this.bounds[2].toFixed(7)}"/>\n`;
    const nodes = [...this.nodes.values()].sort((a, b) => b.id - a.id);
    let buffer = '';
    for (const node of nodes) {
      const body = tag(node.tags);
      buffer += body
        ? `  <node id="${node.id}" lat="${node.lat.toFixed(7)}" lon="${node.lon.toFixed(7)}">\n${body}  </node>\n`
        : `  <node id="${node.id}" lat="${node.lat.toFixed(7)}" lon="${node.lon.toFixed(7)}"/>\n`;
      if (buffer.length > 1 << 20) {
        yield buffer;
        buffer = '';
      }
    }
    for (const way of this.ways) {
      buffer += `  <way id="${way.id}"${version(way.positive)}>\n${way.nodes.map((ref) => `    <nd ref="${ref}"/>\n`).join('')}${tag(way.tags)}  </way>\n`;
      if (buffer.length > 1 << 20) {
        yield buffer;
        buffer = '';
      }
    }
    for (const relation of this.relations) {
      buffer += `  <relation id="${relation.id}"${version(relation.positive)}>\n${relation.members
        .map((m) => `    <member type="${m.type}" ref="${m.ref}" role="${m.role}"/>\n`)
        .join('')}${tag(relation.tags)}  </relation>\n`;
      if (buffer.length > 1 << 20) {
        yield buffer;
        buffer = '';
      }
    }
    yield buffer + '</osm>\n';
  }
}

/** Every feature of the export data in one OSM document. */
export function buildOsm(data: ExportData, progress?: (done: number, total: number) => void): OsmDocument {
  const doc = new OsmDocument();
  const total = data.buildings.length + data.roads.length + data.segments.length + data.nodes.length + data.towers.length;
  let done = 0;
  const tick = () => {
    done++;
    if (progress && done % 2000 === 0) progress(done, total);
  };
  if (data.layers.includes('buildings'))
    for (const building of data.buildings) {
      doc.area(building.geometry, buildingTags(building), building.id, building.externalId);
      tick();
    }
  for (const road of data.roads) {
    if (road.closures?.length) {
      // Split at the closure points: the closed parts get access=no and the reason; the first piece keeps the OSM way ID.
      const tags = roadTags(road);
      splitAt(
        road.geometry,
        road.closures.map((closure, index) => ({ from: closure.fromMeters, to: closure.toMeters, tag: index })),
      ).forEach((piece, index) => {
        const closure = piece.closed == null ? null : road.closures[piece.closed];
        const pieceTags = closure
          ? {
              ...tags,
              access: 'no',
              note: [CLOSURE_NOTE[closure.reason] ?? 'Closed', closure.note].filter(Boolean).join('. '),
              'aleppo:closure_reason': lower(closure.reason),
              'aleppo:closed_since': closure.closedSince,
              'aleppo:reopen_expected': closure.reopenExpected ?? undefined,
              // A change to the road's line left this part without a good fit (OSM's fixme convention).
              fixme: closure.needsReview ? 'Closed part needs checking after a change to the road line' : undefined,
            }
          : tags;
        doc.line({ type: 'MultiLineString', coordinates: piece.lines }, pieceTags, `${road.id}:${index}`, index === 0 ? road.externalId : null);
      });
    } else doc.line(road.geometry, roadTags(road), road.id, road.externalId);
    // A dead end is a property of the end node (OSM noexit=yes), not of the way.
    const ends = endsOf(road.geometry);
    if (ends)
      for (const end of endsMarked(road.deadEnd))
        doc.tagNode(ends[end], {
          noexit: 'yes',
          ...(road.deadEndNote ? { note: road.deadEndNote } : {}),
          ...(road.deadEndReview ? { fixme: 'Dead end needs checking after a change to the road line' } : {}),
        });
    tick();
  }
  for (const segment of data.segments) {
    doc.line(segment.geometry, segmentTags(segment), segment.id, null);
    tick();
  }
  for (const node of data.nodes) {
    const point = pointOf(node.geometry);
    if (point) doc.point(point, nodeTags(node), node.id);
    tick();
  }
  for (const tower of data.towers) {
    doc.point([tower.longitude, tower.latitude], towerTags(tower), tower.id);
    tick();
  }
  progress?.(total, total);
  return doc;
}
