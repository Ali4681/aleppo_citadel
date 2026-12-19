/**
 * Mobile coverage ESTIMATE: propagation formulas, antenna pattern and coverage levels. Pure functions, no I/O.
 * This is a model, not a field measurement; every input is configurable in the "coverage" setting.
 *
 *  - 2G, 3G, 4G (bands up to about 2 GHz): COST-231 Hata, urban (COST Action 231 final report, 1999, §4.4.1).
 *  - 5G (3.5 GHz): 3GPP TR 38.901 v17, Table 7.4.1-1, Urban Macro (UMa): LOS when the ray is clear, otherwise
 *    max(LOS, NLOS).
 *  - Sector antennas: the horizontal pattern of 3GPP TR 36.814 Table A.2.1.1-2, A(θ) = −min(12 (θ/θ3dB)², Am);
 *    omnidirectional antennas have 0 dB everywhere.
 *  - The power a phone reports, from the sector EIRP (total power): RxLev = carrier power (2G), RSCP = CPICH ≈ 10 %
 *    of the power (3G, −10 dB), RSRP = one of 1200 subcarriers (4G, 20 MHz, −30.8 dB), SS-RSRP = one of 3276
 *    subcarriers (5G, 100 MHz at 30 kHz, −35.2 dB).
 */

export const TECHNOLOGIES = ['2G', '3G', '4G', '5G'] as const;
export type Technology = (typeof TECHNOLOGIES)[number];
/** Operators are rows of telecom_operators: an operator is its id. */
export type Operator = string;
/** 3 excellent, 2 good, 1 weak, 0 no coverage. */
export type Level = 0 | 1 | 2 | 3;
export const LEVEL_NAMES = ['none', 'weak', 'good', 'excellent'] as const;
export type LevelName = (typeof LEVEL_NAMES)[number];

export type TechnologySettings = {
  model: 'cost231-hata' | '3gpp-uma';
  /** What the levels are measured in (RxLev, RSCP, RSRP, SS-RSRP). */
  metric: string;
  /** dB between the sector's total EIRP and the measured signal (see above). */
  referenceOffsetDb: number;
  /** Lower bounds in dBm: excellent ≥ excellent, good ≥ good, weak ≥ weak, otherwise no coverage. */
  thresholds: { excellent: number; good: number; weak: number };
};

export type CoverageSettings = {
  /** Side of a grid cell in metres (10–50). */
  gridSizeM: number;
  /** Phone height above the street (m). */
  receiverHeightM: number;
  /** Cells farther than this from a tower get nothing from it (m). */
  maxRangeM: number;
  /** COST-231 Hata Cm: 3 dB for dense urban centres, 0 for medium cities and suburbs. */
  hataCityCorrectionDb: number;
  /** Extra loss per building between the tower and the cell, and the most it can add (dB). */
  obstructionPerBuildingDb: number;
  obstructionMaxDb: number;
  /** Am of the sector pattern: the most a sector loses away from its boresight (dB). */
  sectorFrontToBackDb: number;
  technologies: Record<Technology, TechnologySettings>;
};

export const DEFAULT_COVERAGE_SETTINGS: CoverageSettings = {
  gridSizeM: 15,
  receiverHeightM: 1.5,
  maxRangeM: 5000,
  hataCityCorrectionDb: 3,
  obstructionPerBuildingDb: 4,
  obstructionMaxDb: 20,
  sectorFrontToBackDb: 25,
  technologies: {
    '2G': { model: 'cost231-hata', metric: 'RxLev', referenceOffsetDb: 0, thresholds: { excellent: -70, good: -85, weak: -100 } },
    '3G': { model: 'cost231-hata', metric: 'RSCP', referenceOffsetDb: 10, thresholds: { excellent: -75, good: -90, weak: -105 } },
    '4G': { model: 'cost231-hata', metric: 'RSRP', referenceOffsetDb: 30.8, thresholds: { excellent: -80, good: -95, weak: -110 } },
    '5G': { model: '3gpp-uma', metric: 'SS-RSRP', referenceOffsetDb: 35.2, thresholds: { excellent: -80, good: -95, weak: -110 } },
  },
};

const log10 = Math.log10;

/**
 * COST-231 Hata, urban (dB). f in MHz (nominal 1500–2000), base station height hb 30–200 m, mobile height hm 1–10 m,
 * distance d in km (nominal 1–20). Outside those ranges (900 MHz, masts under 30 m, cells under 1 km in the Old
 * City) the formula is extrapolated: an estimate. d is clamped to at least 20 m and hb to at least 1 m.
 */
export function cost231Hata(fMhz: number, hbM: number, hmM: number, dKm: number, cityCorrectionDb: number) {
  const f = log10(fMhz),
    hb = Math.max(1, hbM),
    d = Math.max(0.02, dKm);
  const mobile = (1.1 * f - 0.7) * hmM - (1.56 * f - 0.8);
  return 46.3 + 33.9 * f - 13.82 * log10(hb) - mobile + (44.9 - 6.55 * log10(hb)) * log10(d) + cityCorrectionDb;
}

/**
 * 3GPP TR 38.901 Table 7.4.1-1, UMa (dB). fGhz 0.5–100, hBS 25 m nominal, hUT 1.5–22.5 m, d2D ≥ 10 m (clamped).
 * The breakpoint uses effective heights h − hE with hE = 1 m. NLOS is max(PL_LOS, PL'_NLOS).
 */
export function umaPathLoss(fGhz: number, hBsM: number, hUtM: number, d2dM: number, lineOfSight: boolean) {
  const d2d = Math.max(10, d2dM),
    hBs = Math.max(hUtM + 1, hBsM);
  const d3d = Math.hypot(d2d, hBs - hUtM);
  const breakpoint = (4 * (hBs - 1) * Math.max(0.01, hUtM - 1) * fGhz * 1e9) / 299_792_458;
  const los =
    d2d <= breakpoint ? 28 + 22 * log10(d3d) + 20 * log10(fGhz) : 28 + 40 * log10(d3d) + 20 * log10(fGhz) - 9 * log10(breakpoint ** 2 + (hBs - hUtM) ** 2);
  if (lineOfSight) return los;
  const nlos = 13.54 + 39.08 * log10(d3d) + 20 * log10(fGhz) - 0.6 * (hUtM - 1.5);
  return Math.max(los, nlos);
}

/** Smallest angle between two bearings, in degrees (0–180). */
export function angleBetween(a: number, b: number) {
  const difference = Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  return difference;
}

/** Horizontal sector gain relative to boresight (dB, ≤ 0). TR 36.814 A.2.1.1-2. */
export function sectorGain(bearingDeg: number, azimuthDeg: number, beamwidthDeg: number, frontToBackDb: number) {
  const offset = angleBetween(bearingDeg, azimuthDeg);
  return -Math.min(12 * (offset / Math.max(1, beamwidthDeg)) ** 2, frontToBackDb);
}

/** The best sector toward a bearing: 0 dB for an omnidirectional antenna (no sectors). */
export function bestSectorGain(bearingDeg: number, sectors: readonly { azimuthDeg: number; beamwidthDeg: number }[], frontToBackDb: number) {
  if (!sectors.length) return 0;
  let best = -Infinity;
  for (const sector of sectors) best = Math.max(best, sectorGain(bearingDeg, sector.azimuthDeg, sector.beamwidthDeg, frontToBackDb));
  return best;
}

export function obstructionLoss(buildings: number, settings: Pick<CoverageSettings, 'obstructionPerBuildingDb' | 'obstructionMaxDb'>) {
  return Math.min(settings.obstructionMaxDb, buildings * settings.obstructionPerBuildingDb);
}

/**
 * The measured signal (dBm) one tower gives a cell for one technology: EIRP + sector gain − path loss − obstruction
 * − the reference-signal offset.
 */
export function receivedSignal(input: {
  technology: Technology;
  eirpDbm: number;
  bandMhz: number;
  antennaHeightM: number;
  distanceM: number;
  bearingDeg: number;
  sectors: readonly { azimuthDeg: number; beamwidthDeg: number }[];
  obstructions: number;
  settings: CoverageSettings;
}) {
  const { settings } = input,
    tech = settings.technologies[input.technology];
  const pathLoss =
    tech.model === '3gpp-uma'
      ? umaPathLoss(input.bandMhz / 1000, input.antennaHeightM, settings.receiverHeightM, input.distanceM, input.obstructions === 0)
      : cost231Hata(input.bandMhz, input.antennaHeightM, settings.receiverHeightM, input.distanceM / 1000, settings.hataCityCorrectionDb);
  return (
    input.eirpDbm +
    bestSectorGain(input.bearingDeg, input.sectors, settings.sectorFrontToBackDb) -
    pathLoss -
    obstructionLoss(input.obstructions, settings) -
    tech.referenceOffsetDb
  );
}

export function levelOf(dbm: number, thresholds: TechnologySettings['thresholds']): Level {
  return dbm >= thresholds.excellent ? 3 : dbm >= thresholds.good ? 2 : dbm >= thresholds.weak ? 1 : 0;
}

/** Received signal stored per cell as Int8 dBm; −128 means nothing (out of range or no tower). */
export const NO_SIGNAL = -128;
export const toInt8 = (dbm: number) => (Number.isFinite(dbm) ? Math.max(NO_SIGNAL, Math.min(127, Math.round(dbm))) : NO_SIGNAL);

/** Merges stored settings over the defaults (unknown keys dropped), so a partial or older setting still works. */
export function normaliseSettings(value: unknown): CoverageSettings {
  const stored = (value && typeof value === 'object' ? value : {}) as Partial<CoverageSettings>;
  const number = (input: unknown, fallback: number, min: number, max: number) =>
    typeof input === 'number' && Number.isFinite(input) ? Math.min(max, Math.max(min, input)) : fallback;
  const d = DEFAULT_COVERAGE_SETTINGS;
  const technologies = Object.fromEntries(
    TECHNOLOGIES.map((technology) => {
      const base = d.technologies[technology],
        given = (stored.technologies?.[technology] ?? {}) as Partial<TechnologySettings>;
      const thresholds = {
        excellent: number(given.thresholds?.excellent, base.thresholds.excellent, -140, -20),
        good: number(given.thresholds?.good, base.thresholds.good, -140, -20),
        weak: number(given.thresholds?.weak, base.thresholds.weak, -140, -20),
      };
      return [
        technology,
        {
          model: given.model === '3gpp-uma' || given.model === 'cost231-hata' ? given.model : base.model,
          metric: base.metric,
          referenceOffsetDb: number(given.referenceOffsetDb, base.referenceOffsetDb, 0, 60),
          thresholds,
        },
      ];
    }),
  ) as Record<Technology, TechnologySettings>;
  return {
    gridSizeM: number(stored.gridSizeM, d.gridSizeM, 10, 50),
    receiverHeightM: number(stored.receiverHeightM, d.receiverHeightM, 1, 10),
    maxRangeM: number(stored.maxRangeM, d.maxRangeM, 500, 20_000),
    hataCityCorrectionDb: number(stored.hataCityCorrectionDb, d.hataCityCorrectionDb, 0, 3),
    obstructionPerBuildingDb: number(stored.obstructionPerBuildingDb, d.obstructionPerBuildingDb, 0, 20),
    obstructionMaxDb: number(stored.obstructionMaxDb, d.obstructionMaxDb, 0, 60),
    sectorFrontToBackDb: number(stored.sectorFrontToBackDb, d.sectorFrontToBackDb, 10, 40),
    technologies,
  };
}
