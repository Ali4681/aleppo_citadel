/**
 * Telecom towers (MTN and Syriatel) and the coverage ESTIMATE from the API (backend src/telecom). Shared by the
 * console's Towers page, the dashboard and the 3D map. Coverage comes as one Int8 raster per operator × technology
 * (received signal in dBm per grid cell, rows from south to north, −128 = nothing); the level of a cell is computed
 * here from the thresholds the API sends, so switching operator or technology needs no new request.
 */

export type Operator = 'MTN' | 'SYRIATEL';
export type Technology = '2G' | '3G' | '4G' | '5G';
export type TowerStatus = 'ACTIVE' | 'DOWN' | 'MAINTENANCE' | 'PLANNED';
export type OperatorChoice = Operator | 'BOTH';
export type TechnologyChoice = Technology | 'BEST';
export type LevelName = 'none' | 'weak' | 'good' | 'excellent';

export const OPERATORS: Operator[] = ['MTN', 'SYRIATEL'];
export const TECHNOLOGIES: Technology[] = ['2G', '3G', '4G', '5G'];
export const STATUSES: TowerStatus[] = ['ACTIVE', 'DOWN', 'MAINTENANCE', 'PLANNED'];
export const LEVELS: LevelName[] = ['excellent', 'good', 'weak', 'none'];

export type Tower = {
  id: string; name: string; nameAr: string | null; operator: Operator; status: TowerStatus;
  longitude: number; latitude: number; groundElevationM: number | null; antennaHeightM: number;
  technologies: { technology: Technology; eirpDbm: number; bandMhz: number }[];
  sectors: { azimuthDeg: number; beamwidthDeg: number }[];
  district: string | null; notes: string | null; source: string;
  createdBy?: string | null; updatedBy?: string | null; updatedAt?: string; deletedAt: string | null;
};
export type TowerList = { data: Tower[]; counts: Record<Operator, number>; total: number };

export type Thresholds = Record<Technology, { metric: string; model: string; excellent: number; good: number; weak: number }>;
export type CoverageGrid = { west: number; south: number; east: number; north: number; columns: number; rows: number; cellM: number };
export type CoverageResponse = {
  estimate: true; computing: boolean; computedAt: string; grid: CoverageGrid; thresholds: Thresholds;
  towers: { active: number; total: number }; rasters: Record<string, string>;
};
export type LevelCounts = Record<LevelName, number>;
export type CountTable = Record<OperatorChoice, Record<TechnologyChoice, LevelCounts>>;
export type WhatIfResponse = CoverageResponse & {
  towersOff: { id: string; name: string; operator: Operator; wasActive: boolean }[];
  before: CountTable; after: CountTable; drops: Record<OperatorChoice, Record<TechnologyChoice, { dropped: number; lostCoverage: number }>>;
  /** The view the list below was made for, and the buildings (in the person's areas) whose level drops in it. */
  view: { operator: OperatorChoice; technology: TechnologyChoice };
  droppedBuildings: { id: string; externalId: string | null; from: LevelName; to: LevelName }[];
};
/** The note the sample towers are seeded with (backend prisma/seed-towers.ts); shown as the translated telecom.towers.sampleNote. */
export const SAMPLE_NOTE = 'Simulated tower for demonstration; not a real site.'; // i18n-ignore
/** Default radio values per technology for a new tower (the sample towers use the same). */
export const RADIO_DEFAULTS: Record<Technology, { eirpDbm: number; bandMhz: number }> = {
  '2G': { eirpDbm: 57, bandMhz: 900 }, '3G': { eirpDbm: 58, bandMhz: 2100 }, '4G': { eirpDbm: 61, bandMhz: 1800 }, '5G': { eirpDbm: 72, bandMhz: 3500 },
};

/** "4G · 5G": technologies in order, for a badge (shown in a left-to-right <bdi>). */
export const technologyLabel = (tower: Pick<Tower, 'technologies'>) => TECHNOLOGIES.filter((technology) => tower.technologies.some((entry) => entry.technology === technology)).join(' · ');
export const towerName = (tower: Pick<Tower, 'name' | 'nameAr'>, language: string) => (language === 'ar' ? tower.nameAr || tower.name : tower.name || tower.nameAr || '');

export const NO_SIGNAL = -128;
export function decodeRaster(base64: string): Int8Array {
  const binary = atob(base64), out = new Int8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = (binary.charCodeAt(i) << 24) >> 24;
  return out;
}
export type DecodedCoverage = { grid: CoverageGrid; thresholds: Thresholds; rasters: Map<string, Int8Array> };
export const decodeCoverage = (response: Pick<CoverageResponse, 'grid' | 'thresholds' | 'rasters'>): DecodedCoverage => ({
  grid: response.grid, thresholds: response.thresholds, rasters: new Map(Object.entries(response.rasters).map(([key, value]) => [key, decodeRaster(value)])),
});

/** 3 excellent, 2 good, 1 weak, 0 none, for one cell and a choice (Both = better operator, Best = best level). */
export function levelAt(coverage: DecodedCoverage, cell: number, operator: OperatorChoice, technology: TechnologyChoice): 0 | 1 | 2 | 3 {
  const operators = operator === 'BOTH' ? OPERATORS : [operator];
  const technologies = technology === 'BEST' ? TECHNOLOGIES : [technology];
  let best: 0 | 1 | 2 | 3 = 0;
  for (const tech of technologies) {
    let signal = NO_SIGNAL;
    for (const op of operators) { const raster = coverage.rasters.get(`${op}:${tech}`); if (raster && raster[cell] > signal) signal = raster[cell]; }
    if (signal <= NO_SIGNAL) continue;
    const t = coverage.thresholds[tech];
    const level = signal >= t.excellent ? 3 : signal >= t.good ? 2 : signal >= t.weak ? 1 : 0;
    if (level > best) best = level;
  }
  return best;
}
export const LEVEL_BY_VALUE: LevelName[] = ['none', 'weak', 'good', 'excellent'];
/** The CSS custom property of a level's colour (design tokens). */
export const levelToken = (level: LevelName) => `--coverage-${level}`;
export const operatorToken = (operator: Operator) => (operator === 'MTN' ? '--telecom-mtn' : '--telecom-syriatel');
