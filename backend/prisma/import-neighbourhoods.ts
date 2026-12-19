/**
 * Imports neighbourhood boundaries from a GeoJSON FeatureCollection of Polygon / MultiPolygon features (WGS84):
 * each feature is matched to a neighbourhood by name (created when there is none) and its boundary is stored.
 * Changes nothing else; run npm run db:assign-districts afterwards to place the network data.
 *
 *   npm run db:import-neighbourhoods -- --file path/to/neighbourhoods.geojson
 *        [--name-property name]     the Arabic name (default: the first of name:ar, name, NAME, nameAr)
 *        [--name-en-property name]  the English name (default: name:en, nameEn, NAME_EN); fills nameEn only when empty
 *        [--dry-run]                show what would change, write nothing
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { polygonsOf } from '../src/networks/districts.js';

const option = (name: string) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const file = option('--file'),
  dryRun = process.argv.includes('--dry-run');
if (!file) throw new Error('Give the boundary file: npm run db:import-neighbourhoods -- --file neighbourhoods.geojson');
const nameKeys = option('--name-property') ? [option('--name-property')!] : ['name:ar', 'name', 'NAME', 'nameAr'];
const nameEnKeys = option('--name-en-property') ? [option('--name-en-property')!] : ['name:en', 'nameEn', 'NAME_EN'];

type Feature = { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } | null };
const collection = JSON.parse(await readFile(file, 'utf8')) as { type?: string; features?: Feature[] };
if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error(`${file} is not a GeoJSON FeatureCollection.`);
const pick = (properties: Feature['properties'], keys: string[]) => {
  for (const key of keys) {
    const value = properties?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
};

const rows = collection.features.flatMap((feature, index) => {
  const name = pick(feature.properties, nameKeys);
  if (!name || !polygonsOf(feature.geometry).length) {
    console.warn(`Skipped feature ${index}: ${name ? 'not a polygon' : `no name in ${nameKeys.join(', ')}`}.`);
    return [];
  }
  return [{ name, nameEn: pick(feature.properties, nameEnKeys), boundary: feature.geometry! }];
});
const names = rows.map((row) => row.name);
if (new Set(names).size !== names.length)
  throw new Error(
    `Some names appear more than once: ${[...new Set(names.filter((name, i) => names.indexOf(name) !== i))].join(', ')}. Merge them into one MultiPolygon first.`,
  );

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
try {
  const existing = new Map((await prisma.neighborhood.findMany({ select: { name: true, nameEn: true } })).map((row) => [row.name, row]));
  for (const row of rows) console.log(`${existing.has(row.name) ? 'update' : 'create'}  ${row.name}${row.nameEn ? ` (${row.nameEn})` : ''}`);
  if (!dryRun) {
    await prisma.$transaction(
      rows.map((row) =>
        prisma.neighborhood.upsert({
          where: { name: row.name },
          create: { name: row.name, nameEn: row.nameEn, boundary: row.boundary as object },
          update: { boundary: row.boundary as object, ...(row.nameEn && !existing.get(row.name)?.nameEn ? { nameEn: row.nameEn } : {}) },
        }),
      ),
    );
  }
  console.log(`${dryRun ? 'Would import' : 'Imported'} ${rows.length} boundaries. Next: npm run db:assign-districts`);
} finally {
  await prisma.$disconnect();
}
