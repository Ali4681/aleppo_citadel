/**
 * Sample telecom towers (SIMULATED data, source = "simulated"): 8 masts for each sample operator (prisma/seed-operators.ts) around the Old City of
 * Aleppo, with mixed technologies (every tower has 4G; some 3G and 2G; a few 5G), three sectors each, and one tower
 * DOWN and one under MAINTENANCE per operator so the coverage map shows the effect of an outage.
 *
 * Idempotent and add-only: every tower has a fixed id and a row in seed_markers ("towers", id). A tower already
 * marked is never touched again, so a tower someone edited, moved or deleted stays as they left it. A tower whose operator
 * is missing or deleted is not added (nor marked: it is added once the operator exists again). When towers were
 * added, the coverage cache is computed so the map has it at once.
 *
 *   npm run db:seed-towers
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { locateDistrict } from '../src/telecom/locate.js';
import { buildCoverage } from '../src/telecom/coverage.engine.js';
import { SAMPLE_OPERATORS } from './seed-operators.js';

export const TOWER_SEED = 'towers';
export const SAMPLE_SOURCE = 'simulated';

type Tech = '2G' | '3G' | '4G' | '5G';
/** Typical per-sector EIRP (dBm) and band (MHz) per technology for urban macro sites. */
const RADIO: Record<Tech, { eirpDbm: number; bandMhz: number }> = {
  '2G': { eirpDbm: 57, bandMhz: 900 }, // GSM 900: 20 W, 17 dBi, 3 dB feeder loss
  '3G': { eirpDbm: 58, bandMhz: 2100 }, // UMTS 2100: 20 W, 18 dBi, 3 dB feeder loss
  '4G': { eirpDbm: 61, bandMhz: 1800 }, // LTE band 3: 40 W, 18 dBi, 3 dB loss (20 MHz)
  '5G': { eirpDbm: 72, bandMhz: 3500 }, // NR n78: 200 W, 24 dBi massive-MIMO panel (100 MHz)
};
const SECTORS = {
  a: [
    { azimuthDeg: 0, beamwidthDeg: 65 },
    { azimuthDeg: 120, beamwidthDeg: 65 },
    { azimuthDeg: 240, beamwidthDeg: 65 },
  ],
  b: [
    { azimuthDeg: 30, beamwidthDeg: 65 },
    { azimuthDeg: 150, beamwidthDeg: 65 },
    { azimuthDeg: 270, beamwidthDeg: 65 },
  ],
  c: [
    { azimuthDeg: 60, beamwidthDeg: 65 },
    { azimuthDeg: 180, beamwidthDeg: 65 },
    { azimuthDeg: 300, beamwidthDeg: 65 },
  ],
};

const [FIRST, SECOND] = SAMPLE_OPERATORS.map((operator) => operator.id);
type SampleTower = {
  id: string;
  name: string;
  nameAr: string;
  operator: string;
  lon: number;
  lat: number;
  height: number;
  techs: Tech[];
  sectors: keyof typeof SECTORS;
  status?: 'DOWN' | 'MAINTENANCE';
};
const id = (n: number) => `c4a1e7d0-5b2f-4e83-9a61-${String(n).padStart(12, '0')}`;

export const SAMPLE_TOWERS: SampleTower[] = [
  {
    id: id(1),
    name: 'MTN Bab al-Faraj',
    nameAr: 'MTN باب الفرج',
    operator: FIRST,
    lon: 37.1545,
    lat: 36.2035,
    height: 30,
    techs: ['2G', '3G', '4G'],
    sectors: 'a',
  },
  { id: id(2), name: 'MTN al-Jdayde', nameAr: 'MTN الجديدة', operator: FIRST, lon: 37.159, lat: 36.206, height: 28, techs: ['3G', '4G'], sectors: 'b' },
  {
    id: id(3),
    name: 'MTN Souq al-Madina',
    nameAr: 'MTN سوق المدينة',
    operator: FIRST,
    lon: 37.156,
    lat: 36.1985,
    height: 25,
    techs: ['2G', '4G'],
    sectors: 'c',
  },
  {
    id: id(4),
    name: 'MTN Bab al-Hadid',
    nameAr: 'MTN باب الحديد',
    operator: FIRST,
    lon: 37.1675,
    lat: 36.201,
    height: 32,
    techs: ['3G', '4G', '5G'],
    sectors: 'a',
  },
  { id: id(5), name: 'MTN Bab Qinnasrin', nameAr: 'MTN باب قنسرين', operator: FIRST, lon: 37.154, lat: 36.1935, height: 27, techs: ['3G', '4G'], sectors: 'b' },
  {
    id: id(6),
    name: 'MTN Bab al-Nairab',
    nameAr: 'MTN باب النيرب',
    operator: FIRST,
    lon: 37.1665,
    lat: 36.1925,
    height: 30,
    techs: ['2G', '4G'],
    sectors: 'c',
    status: 'DOWN',
  },
  {
    id: id(7),
    name: 'MTN al-Farafira',
    nameAr: 'MTN الفرافرة',
    operator: FIRST,
    lon: 37.1605,
    lat: 36.2025,
    height: 26,
    techs: ['4G', '5G'],
    sectors: 'a',
    status: 'MAINTENANCE',
  },
  {
    id: id(8),
    name: 'MTN Bab al-Maqam',
    nameAr: 'MTN باب المقام',
    operator: FIRST,
    lon: 37.161,
    lat: 36.1905,
    height: 30,
    techs: ['2G', '3G', '4G'],
    sectors: 'b',
  },
  {
    id: id(101),
    name: 'Syriatel Bab Antakya',
    nameAr: 'سيريتل باب أنطاكية',
    operator: SECOND,
    lon: 37.1505,
    lat: 36.1995,
    height: 30,
    techs: ['2G', '3G', '4G'],
    sectors: 'c',
  },
  {
    id: id(102),
    name: 'Syriatel Bab al-Nasr',
    nameAr: 'سيريتل باب النصر',
    operator: SECOND,
    lon: 37.158,
    lat: 36.2045,
    height: 32,
    techs: ['3G', '4G', '5G'],
    sectors: 'a',
  },
  {
    id: id(103),
    name: 'Syriatel al-Aqaba',
    nameAr: 'سيريتل العقبة',
    operator: SECOND,
    lon: 37.1525,
    lat: 36.1965,
    height: 24,
    techs: ['2G', '4G'],
    sectors: 'b',
    status: 'MAINTENANCE',
  },
  {
    id: id(104),
    name: 'Syriatel al-Bayada',
    nameAr: 'سيريتل البياضة',
    operator: SECOND,
    lon: 37.165,
    lat: 36.204,
    height: 28,
    techs: ['3G', '4G'],
    sectors: 'c',
  },
  {
    id: id(105),
    name: 'Syriatel Citadel South',
    nameAr: 'سيريتل جنوب القلعة',
    operator: SECOND,
    lon: 37.1625,
    lat: 36.1955,
    height: 30,
    techs: ['3G', '4G', '5G'],
    sectors: 'a',
  },
  {
    id: id(106),
    name: 'Syriatel Bab al-Ahmar',
    nameAr: 'سيريتل باب الأحمر',
    operator: SECOND,
    lon: 37.17,
    lat: 36.1975,
    height: 27,
    techs: ['2G', '4G'],
    sectors: 'b',
  },
  {
    id: id(107),
    name: 'Syriatel al-Maqamat',
    nameAr: 'سيريتل المقامات',
    operator: SECOND,
    lon: 37.157,
    lat: 36.191,
    height: 29,
    techs: ['3G', '4G'],
    sectors: 'c',
    status: 'DOWN',
  },
  {
    id: id(108),
    name: 'Syriatel Qadi Askar',
    nameAr: 'سيريتل قاضي عسكر',
    operator: SECOND,
    lon: 37.172,
    lat: 36.202,
    height: 30,
    techs: ['2G', '3G', '4G'],
    sectors: 'a',
  },
];

/** Adds the sample towers that were never seeded; recomputes the coverage cache when it added any. */
export async function seedTowers(prisma: PrismaClient, options: { computeCoverage?: boolean } = {}) {
  const marked = new Set((await prisma.seedMarker.findMany({ where: { seed: TOWER_SEED }, select: { recordId: true } })).map((row) => row.recordId));
  const pending = SAMPLE_TOWERS.filter((tower) => !marked.has(tower.id));
  const operators = new Set((await prisma.telecomOperator.findMany({ where: { deletedAt: null }, select: { id: true } })).map((row) => row.id));
  let added = 0,
    adopted = 0,
    waiting = 0;
  for (const tower of pending) {
    const exists = await prisma.telecomTower.findUnique({ where: { id: tower.id }, select: { id: true } });
    if (exists) adopted += 1;
    else if (!operators.has(tower.operator)) {
      waiting += 1;
      continue;
    } else {
      const district = await locateDistrict(prisma, tower.lon, tower.lat);
      await prisma.telecomTower.create({
        data: {
          id: tower.id,
          name: `${tower.name} (sample data)`,
          nameAr: `${tower.nameAr} (بيانات تجريبية)`,
          operatorId: tower.operator,
          longitude: tower.lon,
          latitude: tower.lat,
          groundElevationM: null,
          antennaHeightM: tower.height,
          technologies: tower.techs.map((technology) => ({ technology, ...RADIO[technology] })),
          sectors: SECTORS[tower.sectors],
          status: tower.status ?? 'ACTIVE',
          district,
          source: SAMPLE_SOURCE,
          notes: 'Simulated tower for demonstration; not a real site.',
          createdBy: 'seed',
          updatedBy: 'seed',
        },
      });
      added += 1;
    }
    await prisma.seedMarker.create({ data: { seed: TOWER_SEED, recordId: tower.id } });
  }
  let coverage: Awaited<ReturnType<typeof buildCoverage>> | null = null;
  if (added && options.computeCoverage !== false) coverage = await buildCoverage(prisma);
  return { added, adopted, waiting, alreadyPresent: SAMPLE_TOWERS.length - pending.length, coverage };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Configure backend/.env first.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const result = await seedTowers(prisma);
    console.log(
      `towers: ${result.added} added${result.adopted ? `, ${result.adopted} already in the table` : ''}${result.waiting ? `, ${result.waiting} waiting for their operator` : ''}, ${result.alreadyPresent} already seeded${result.coverage ? `; coverage computed in ${result.coverage.tookMs} ms (${result.coverage.grid.columns}×${result.coverage.grid.rows} cells)` : ''}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();
