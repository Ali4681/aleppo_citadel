/**
 * The automatic repair-cost ESTIMATE, in one place. It is advice for the cost estimator, never the official cost:
 *
 *   estimate = footprint area (m²) × floors × damage ratio × unit cost per m² × usage factor × heritage factor
 *
 * The damage ratio comes from the register's damage levels (the same bins as the dashboard and the field app). Each
 * level has a ratio range that gives the low and high estimate; the point estimate uses the entered percentage
 * (as a ratio) kept inside its level's range. Inputs that were not known are marked `assumed`.
 */
export const FORMULA_VERSION = 1;

export const BUILDING_USES = [
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'RELIGIOUS',
  'EDUCATIONAL',
  'HEALTHCARE',
  'INDUSTRIAL',
  'GOVERNMENT',
  'CULTURAL',
  'STORAGE',
  'OTHER',
] as const;
export type BuildingUse = (typeof BUILDING_USES)[number];

export type DamageLevel = 'none' | 'light' | 'moderate' | 'heavy' | 'severe' | 'destroyed';
/** Register bins 0 · 1–24 · 25–49 · 50–74 · 75–99 · 100 and the share of the building to rebuild at each level. */
export const DAMAGE_RATIOS: { level: DamageLevel; min: number; max: number; low: number; high: number }[] = [
  { level: 'none', min: 0, max: 0, low: 0, high: 0 },
  { level: 'light', min: 1, max: 24, low: 0.05, high: 0.2 },
  { level: 'moderate', min: 25, max: 49, low: 0.2, high: 0.45 },
  { level: 'heavy', min: 50, max: 74, low: 0.45, high: 0.7 },
  { level: 'severe', min: 75, max: 99, low: 0.7, high: 0.9 },
  { level: 'destroyed', min: 100, max: 100, low: 0.9, high: 1 },
];

export type EstimateConfig = {
  /** Raised on every save; stored with each estimate as estimateVersion. */
  version: number;
  /** True until someone saves real values: the seeded numbers are placeholders. */
  placeholder: boolean;
  currency: string;
  unitCostPerSqm: number;
  usageFactors: Record<BuildingUse, number>;
  heritageFactor: number;
  normalFactor: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
};

/** PLACEHOLDER values, seeded by migration 20261205160000_repair_cost_estimate (keep both in step). */
export const DEFAULT_ESTIMATE_CONFIG: EstimateConfig = {
  version: 1,
  placeholder: true,
  currency: 'USD',
  unitCostPerSqm: 300,
  usageFactors: {
    RESIDENTIAL: 1,
    COMMERCIAL: 1.1,
    MIXED_USE: 1.05,
    RELIGIOUS: 1.3,
    EDUCATIONAL: 1.2,
    HEALTHCARE: 1.5,
    INDUSTRIAL: 0.9,
    GOVERNMENT: 1.2,
    CULTURAL: 1.3,
    STORAGE: 0.7,
    OTHER: 1,
  },
  heritageFactor: 1.6,
  normalFactor: 1,
  updatedAt: null,
  updatedBy: null,
};

export const LIMITS = { unitCostPerSqm: { min: 1, max: 100_000 }, factor: { min: 0.1, max: 10 }, floors: { min: 1, max: 200 } } as const;

export function damageLevelOf(percent: number): (typeof DAMAGE_RATIOS)[number] {
  const rounded = Math.round(Math.min(100, Math.max(0, percent)));
  return DAMAGE_RATIOS.find((level) => rounded >= level.min && rounded <= level.max) ?? DAMAGE_RATIOS[0];
}

/* ---------------- footprint area ---------------- */

type Position = number[];
const EARTH_RADIUS = 6_371_008.8;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Area of one ring on the sphere (m², unsigned), by the spherical excess formula used by Turf and OpenLayers. */
function ringArea(ring: Position[]): number {
  if (ring.length < 4) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon1, lat1] = ring[i],
      [lon2, lat2] = ring[i + 1];
    total += radians(lon2 - lon1) * (2 + Math.sin(radians(lat1)) + Math.sin(radians(lat2)));
  }
  return Math.abs((total * EARTH_RADIUS * EARTH_RADIUS) / 2);
}

/** Geodesic area of a Polygon or MultiPolygon footprint in m² (outer rings minus holes); null for any other shape. */
export function footprintArea(geometry: unknown): number | null {
  const shape = geometry as { type?: string; coordinates?: unknown } | null;
  if (!shape?.coordinates) return null;
  const polygons =
    shape.type === 'Polygon' ? [shape.coordinates as Position[][]] : shape.type === 'MultiPolygon' ? (shape.coordinates as Position[][][]) : null;
  if (!polygons) return null;
  const area = polygons.reduce((sum, rings) => sum + rings.reduce((inner, ring, index) => inner + (index === 0 ? 1 : -1) * ringArea(ring), 0), 0);
  return area > 0 ? Math.round(area * 100) / 100 : null;
}

/* ---------------- the estimate ---------------- */

export type EstimateSubject = {
  /** The record's cached area (m²) and its footprint; the proposed footprint wins when the assessment moves it. */
  footprintAreaSqm: number | null;
  geometry: unknown;
  proposedGeometry?: unknown;
  levels: number | null;
  proposedLevels?: number | null;
  damagePercent: number | null;
  proposedDamagePercent?: number | null;
  use: string;
  heritageProtected: boolean;
};

export type EstimateInputs = {
  formulaVersion: number;
  configVersion: number;
  currency: string;
  placeholder: boolean;
  area: { value: number; source: 'record' | 'geometry' | 'proposedGeometry'; assumed: false };
  floors: { value: number; source: 'assessment' | 'record' | 'default'; assumed: boolean };
  damage: { percent: number; level: DamageLevel; source: 'assessment' | 'record'; ratio: number; ratioLow: number; ratioHigh: number; assumed: boolean };
  unitCost: { value: number; assumed: boolean };
  usage: { use: string; factor: number; assumed: boolean };
  heritage: { protected: boolean; factor: number };
};

export type Estimate = { low: number; high: number; point: number; currency: string; version: number; inputs: EstimateInputs };
export type EstimateResult = { available: true; estimate: Estimate } | { available: false; missing: ('area' | 'damage')[] };

const money = (value: number) => Math.round(value);

export function estimate(subject: EstimateSubject, config: EstimateConfig): EstimateResult {
  const proposedArea = subject.proposedGeometry ? footprintArea(subject.proposedGeometry) : null;
  const recordArea = subject.footprintAreaSqm != null && subject.footprintAreaSqm > 0 ? subject.footprintAreaSqm : null;
  const area =
    proposedArea != null
      ? { value: proposedArea, source: 'proposedGeometry' as const }
      : recordArea != null
        ? { value: recordArea, source: 'record' as const }
        : (() => {
            const value = footprintArea(subject.geometry);
            return value != null ? { value, source: 'geometry' as const } : null;
          })();

  const percent = subject.proposedDamagePercent ?? subject.damagePercent;
  const missing: ('area' | 'damage')[] = [];
  if (!area) missing.push('area');
  if (percent == null || !Number.isFinite(percent)) missing.push('damage');
  if (!area || percent == null || !Number.isFinite(percent)) return { available: false, missing };

  const floors =
    subject.proposedLevels != null && subject.proposedLevels >= 1
      ? { value: subject.proposedLevels, source: 'assessment' as const, assumed: false }
      : subject.levels != null && subject.levels >= 1
        ? { value: subject.levels, source: 'record' as const, assumed: false }
        : { value: 1, source: 'default' as const, assumed: true };

  const level = damageLevelOf(percent);
  const ratio = Math.min(level.high, Math.max(level.low, percent / 100));
  const known = (BUILDING_USES as readonly string[]).includes(subject.use);
  const usageFactor = config.usageFactors[(known ? subject.use : 'OTHER') as BuildingUse] ?? 1;
  const heritageFactor = subject.heritageProtected ? config.heritageFactor : config.normalFactor;

  const base = area.value * floors.value * config.unitCostPerSqm * usageFactor * heritageFactor;
  const inputs: EstimateInputs = {
    formulaVersion: FORMULA_VERSION,
    configVersion: config.version,
    currency: config.currency,
    placeholder: config.placeholder,
    area: { ...area, assumed: false },
    floors,
    damage: {
      percent,
      level: level.level,
      source: subject.proposedDamagePercent != null ? 'assessment' : 'record',
      ratio,
      ratioLow: level.low,
      ratioHigh: level.high,
      assumed: subject.proposedDamagePercent == null,
    },
    unitCost: { value: config.unitCostPerSqm, assumed: config.placeholder },
    usage: { use: subject.use, factor: usageFactor, assumed: config.placeholder || !known || subject.use === 'OTHER' },
    heritage: { protected: subject.heritageProtected, factor: heritageFactor },
  };
  return {
    available: true,
    estimate: {
      low: money(base * level.low),
      high: money(base * level.high),
      point: money(base * ratio),
      currency: config.currency,
      version: config.version,
      inputs,
    },
  };
}
