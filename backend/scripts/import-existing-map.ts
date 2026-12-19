import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required.');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
const mapData = path.resolve(import.meta.dirname, '..', '..', 'frontend', 'public', 'old');

/** The GeoJSON this script reads: OpenStreetMap tags as free-form properties. */
type Position = number[];
type Properties = Record<string, any>;
type Shape = { type: string; coordinates: any };
type Feature = { id?: unknown; properties?: Properties | null; geometry?: Shape | null };
type CreateMany = { createMany: (args: { data: any[]; skipDuplicates: boolean }) => Promise<{ count: number }> };

const optionalText = (value: unknown) =>
  typeof value === 'string' && value.trim() && value.trim().toLowerCase() !== 'unknown' ? value.trim().slice(0, 240) : undefined;
const enumValue = (value: string, values: string[], fallback: string) => (values.includes(value) ? value : fallback);
const parseNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const match = value.match(/\d+(?:\.\d+)?/);
  if (!match) return undefined;
  const number = Number(match[0]);
  return Number.isFinite(number) && number > 0 ? number : undefined;
};
const positions = (coordinates: unknown, result: Position[] = []): Position[] => {
  if (!Array.isArray(coordinates)) return result;
  if (coordinates.length >= 2 && coordinates.every((value: unknown) => typeof value === 'number')) {
    const [longitude, latitude] = coordinates;
    if (Number.isFinite(longitude) && Number.isFinite(latitude) && longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90)
      result.push([longitude, latitude]);
  } else coordinates.forEach((child) => positions(child, result));
  return result;
};
const boundsFor = (geometry: Shape) => {
  const coords = positions(geometry.coordinates);
  if (!coords.length) return undefined;
  const longitudes = coords.map(([longitude]) => longitude);
  const latitudes = coords.map(([, latitude]) => latitude);
  return {
    minLongitude: Math.min(...longitudes),
    minLatitude: Math.min(...latitudes),
    maxLongitude: Math.max(...longitudes),
    maxLatitude: Math.max(...latitudes),
  };
};
const earthRadius = 6_378_137;
const ringArea = (ring: Position[]) => {
  let total = 0;
  for (let index = 0; index < ring.length - 1; index++) {
    const [lon1, lat1] = ring[index];
    const [lon2, lat2] = ring[index + 1];
    total += (((lon2 - lon1) * Math.PI) / 180) * (2 + Math.sin((lat1 * Math.PI) / 180) + Math.sin((lat2 * Math.PI) / 180));
  }
  return Math.abs((total * earthRadius ** 2) / 2);
};
const polygonArea = (geometry: Shape): number => {
  const polygons: Position[][][] = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce(
    (total, polygon) => total + (polygon.length ? Math.max(0, ringArea(polygon[0]) - polygon.slice(1).reduce((sum, ring) => sum + ringArea(ring), 0)) : 0),
    0,
  );
};
const lineLength = (geometry: Shape): number => {
  const lines: Position[][] = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  return lines.reduce(
    (total, line) =>
      total +
      line.slice(1).reduce((sum, [lon2, lat2], index) => {
        const [lon1, lat1] = line[index];
        const dLat = ((lat2 - lat1) * Math.PI) / 180;
        const dLon = ((lon2 - lon1) * Math.PI) / 180;
        const haversine = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
        return sum + 2 * earthRadius * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
      }, 0),
    0,
  );
};
const array = (value: unknown): Feature[] => (Array.isArray(value) ? value : []);
const batches = async (model: CreateMany, records: object[]) => {
  let created = 0;
  for (let start = 0; start < records.length; start += 500) {
    const result = await model.createMany({ data: records.slice(start, start + 500), skipDuplicates: true });
    created += result.count;
    if ((start + 500) % 5000 === 0 || start + 500 >= records.length)
      console.log(`Processed ${Math.min(start + 500, records.length).toLocaleString()} of ${records.length.toLocaleString()} map features.`);
  }
  return created;
};

try {
  const [buildingsFile, roadsFile] = await Promise.all([
    fs.readFile(path.join(mapData, 'details.geojson'), 'utf8'),
    fs.readFile(path.join(mapData, 'roads.geojson'), 'utf8'),
  ]);
  const buildingCollection = JSON.parse(buildingsFile);
  const roadCollection = JSON.parse(roadsFile);
  const damagedTags = (properties: Properties) =>
    ['yes', 'damaged', 'destroyed', 'partial'].includes(String(properties.damage ?? '').toLowerCase()) ||
    properties.destroyed === 'yes' ||
    properties['destroyed:building'] === 'yes' ||
    properties['ruins:building'] === 'yes' ||
    properties.building === 'ruins';

  const buildingRows = array(buildingCollection.features).flatMap((feature) => {
    const properties = feature.properties || {};
    const shape = feature.geometry;
    if (!shape || !['Polygon', 'MultiPolygon'].includes(shape.type) || !(properties.building || properties['building:part'])) return [];
    const bounds = boundsFor(shape);
    if (!bounds) return [];
    const externalId =
      properties.osm_type && properties.osm_id ? `${properties.osm_type}/${properties.osm_id}` : typeof feature.id === 'string' ? feature.id : undefined;
    const damage = damagedTags(properties);
    const isDestroyed =
      properties.destroyed === 'yes' ||
      properties['destroyed:building'] === 'yes' ||
      properties.building === 'ruins' ||
      String(properties.damage || '').toLowerCase() === 'destroyed';
    const material = String(properties['building:material'] || '')
      .toUpperCase()
      .replaceAll('-', '_')
      .replaceAll(' ', '_');
    const use =
      properties.amenity === 'place_of_worship' || properties.building === 'religious' || properties.religion
        ? 'RELIGIOUS'
        : ['commercial', 'retail', 'office'].includes(properties.building)
          ? 'COMMERCIAL'
          : properties.building === 'industrial'
            ? 'INDUSTRIAL'
            : properties.building === 'residential' || properties.building === 'house' || properties.building === 'apartments'
              ? 'RESIDENTIAL'
              : 'OTHER';
    return [
      {
        ...(externalId ? { externalId } : {}),
        source: 'OpenStreetMap features from the project’s existing local GeoJSON',
        name: optionalText(properties['name:en'] || properties.name),
        nameAr: optionalText(properties['name:ar'] || properties.name),
        use,
        status: damage ? (isDestroyed ? 'DESTROYED' : 'DAMAGED') : 'UNKNOWN',
        condition: damage ? 'CRITICAL' : 'UNKNOWN',
        material: enumValue(
          material,
          ['STONE', 'LIMESTONE', 'BASALT', 'BRICK', 'CONCRETE', 'REINFORCED_CONCRETE', 'STEEL', 'MUD_BRICK', 'MIXED', 'OTHER', 'UNKNOWN'],
          'UNKNOWN',
        ),
        levels: parseNumber(properties['building:levels']) ? Math.round(parseNumber(properties['building:levels'])!) : undefined,
        heightMeters: parseNumber(properties.height || properties['building:height']),
        footprintAreaSqm: polygonArea(shape),
        address: optionalText([properties['addr:housenumber'], properties['addr:street']].filter(Boolean).join(' ')),
        district: optionalText(properties['addr:district'] || properties['addr:suburb'] || properties['addr:neighbourhood']),
        heritageProtected: ['yes', 'listed'].includes(String(properties.heritage || '').toLowerCase()),
        damageNotes: damage ? optionalText(properties.damage || properties['destroyed:building'] || properties['ruins:building']) : undefined,
        geometry: shape,
        ...bounds,
        properties: { ...properties, _importSource: 'public/old/details.geojson' },
      },
    ];
  });

  const roadClass: Record<string, string> = {
    motorway: 'MOTORWAY',
    trunk: 'TRUNK',
    primary: 'PRIMARY',
    secondary: 'SECONDARY',
    tertiary: 'TERTIARY',
    residential: 'RESIDENTIAL',
    living_street: 'LIVING_STREET',
    service: 'SERVICE',
    pedestrian: 'PEDESTRIAN',
    footway: 'FOOTWAY',
    track: 'TRACK',
  };
  const roadSurface: Record<string, string> = {
    asphalt: 'ASPHALT',
    concrete: 'CONCRETE',
    paving_stones: 'PAVING_STONES',
    cobblestone: 'COBBLESTONE',
    gravel: 'GRAVEL',
    dirt: 'DIRT',
    sand: 'SAND',
    unpaved: 'UNPAVED',
  };
  const roadRows = array(roadCollection.features).flatMap((feature) => {
    const properties = feature.properties || {};
    const shape = feature.geometry;
    if (!shape || !['LineString', 'MultiLineString'].includes(shape.type)) return [];
    const bounds = boundsFor(shape);
    if (!bounds) return [];
    const externalId =
      properties.osm_type && properties.osm_id ? `${properties.osm_type}/${properties.osm_id}` : typeof feature.id === 'string' ? feature.id : undefined;
    const speed = parseNumber(properties.maxspeed);
    return [
      {
        ...(externalId ? { externalId } : {}),
        source: 'OpenStreetMap features from the project’s existing local GeoJSON',
        name: optionalText(properties['name:en'] || properties.name),
        nameAr: optionalText(properties['name:ar'] || properties.name),
        roadClass: roadClass[properties.highway] || 'OTHER',
        surface: roadSurface[String(properties.surface || '').toLowerCase()] || 'UNKNOWN',
        status: 'UNKNOWN',
        condition: 'UNKNOWN',
        lanes: parseNumber(properties.lanes) ? Math.round(parseNumber(properties.lanes)!) : undefined,
        widthMeters: parseNumber(properties.width),
        lengthMeters: lineLength(shape),
        speedLimitKph: speed,
        oneWay: ['yes', '1', '-1'].includes(String(properties.oneway).toLowerCase()),
        lit: properties.lit === 'yes' ? true : properties.lit === 'no' ? false : undefined,
        addressFrom: optionalText(properties['addr:from']),
        addressTo: optionalText(properties['addr:to']),
        district: optionalText(properties['addr:district'] || properties['addr:suburb']),
        geometry: shape,
        ...bounds,
        properties: { ...properties, _importSource: 'public/old/roads.geojson' },
      },
    ];
  });

  const existingImported = await prisma.auditEvent.findFirst({ where: { entityType: 'initial_map_import' }, select: { id: true } });
  if (existingImported) {
    console.log('The existing map GeoJSON has already been imported. No records were changed.');
    process.exitCode = 0;
  } else {
    console.log(
      `Importing ${buildingRows.length.toLocaleString()} polygon buildings and ${roadRows.length.toLocaleString()} road features from the existing map GeoJSON.`,
    );
    const [buildingsCreated, roadsCreated] = await Promise.all([batches(prisma.building, buildingRows), batches(prisma.road, roadRows)]);
    const damagedBuildings = buildingRows.filter((row) => ['DAMAGED', 'DESTROYED'].includes(row.status)).length;
    await prisma.auditEvent.create({
      data: {
        action: 'CREATE',
        entityType: 'initial_map_import',
        actor: 'system:initial-map-import',
        after: {
          source: 'frontend/public/old/details.geojson and frontend/public/old/roads.geojson',
          buildingsFound: buildingRows.length,
          buildingsCreated,
          roadsFound: roadRows.length,
          roadsCreated,
          damageTaggedBuildings: damagedBuildings,
        },
      },
    });
    console.log(JSON.stringify({ buildingsCreated, roadsCreated, damageTaggedBuildings: damagedBuildings }));
  }
} finally {
  await prisma.$disconnect();
}
