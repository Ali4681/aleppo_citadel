/**
 * Intervention priority, the pure part: AHP weights from a pairwise comparison matrix, the five criteria normalized
 * to 0..1, the SAW score, and Precision@k for the evaluation tool. No database, no Nest: everything here is unit tested
 * (priority.math.spec.ts) and mirrored in the frontend for the live preview (the API stays authoritative).
 *
 * The score suggests an order; people decide.
 */

export const CRITERIA = ['damage', 'usage', 'heritage', 'collapseRisk', 'cost'] as const;
export type Criterion = (typeof CRITERIA)[number];
export type Weights = Record<Criterion, number>;

/** Saaty's Random Index for n = 5. */
export const RANDOM_INDEX_5 = 1.12;
export const CR_LIMIT = 0.1;

/** The 1–9 scale with reciprocals: the only values a comparison may take. */
export const SAATY_VALUES = [1 / 9, 1 / 8, 1 / 7, 1 / 6, 1 / 5, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** The ten upper-triangle cells, in the order the matrix is stored and sent: (0,1) (0,2) (0,3) (0,4) (1,2) … (3,4). */
export const PAIRS: ReadonlyArray<readonly [number, number]> = CRITERIA.flatMap((_, i) => CRITERIA.slice(i + 1).map((__, k) => [i, i + 1 + k] as const));

/**
 * Default comparisons: damage is 3× usage, 2× heritage, 2× collapse risk, 5× cost; usage 2× heritage, 2× collapse
 * risk, equal to cost; heritage equal to collapse risk, both 2× cost. Weights ≈ 0.398 / 0.197 / 0.152 / 0.152 / 0.100,
 * CR ≈ 0.061 (found by searching the Saaty scale near the target 0.40 / 0.20 / 0.15 / 0.15 / 0.10).
 */
export const DEFAULT_COMPARISONS = [3, 2, 2, 5, 2, 2, 1, 1, 2, 2];

export const BUILDING_USES = ['RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'RELIGIOUS', 'EDUCATIONAL', 'HEALTHCARE', 'INDUSTRIAL', 'GOVERNMENT', 'CULTURAL', 'STORAGE', 'OTHER'] as const;
export type BuildingUseKey = (typeof BUILDING_USES)[number];
export type UsageTable = Record<BuildingUseKey, number>;

/** Usage importance (editable in settings). Hospital 1.0, school 0.9, religious 0.8, residential 0.6, commercial 0.5, warehouse/other 0.2. */
export const DEFAULT_USAGE: UsageTable = {
  HEALTHCARE: 1, EDUCATIONAL: 0.9, RELIGIOUS: 0.8, GOVERNMENT: 0.7, CULTURAL: 0.7, RESIDENTIAL: 0.6, MIXED_USE: 0.55, COMMERCIAL: 0.5, INDUSTRIAL: 0.3, STORAGE: 0.2, OTHER: 0.2,
};

/** Road classes that count as a "main road" for collapse risk, and the distance that counts as "near". */
export const MAJOR_ROAD_CLASSES = ['PRIMARY', 'SECONDARY', 'TERTIARY'] as const;
export const NEAR_ROAD_METERS = 15;

export const isSaaty = (value: number) => SAATY_VALUES.some((allowed) => Math.abs(allowed - value) < 1e-6);

/** The full reciprocal 5×5 matrix from the ten upper-triangle comparisons. */
export function fullMatrix(upper: readonly number[]): number[][] {
  if (upper.length !== PAIRS.length) throw new Error(`Expected ${PAIRS.length} comparisons, got ${upper.length}.`);
  const n = CRITERIA.length;
  const matrix = Array.from({ length: n }, () => Array.from({ length: n }, () => 1));
  PAIRS.forEach(([i, j], index) => { matrix[i][j] = upper[index]; matrix[j][i] = 1 / upper[index]; });
  return matrix;
}

export type AhpResult = { weights: Weights; lambdaMax: number; consistencyIndex: number; consistencyRatio: number; consistent: boolean };

/**
 * Weights from the principal eigenvector (power iteration on a positive reciprocal matrix, which always converges),
 * λmax as the mean of (Aw)ᵢ / wᵢ, CI = (λmax − n) / (n − 1) and CR = CI / RI.
 */
export function ahp(upper: readonly number[]): AhpResult {
  const matrix = fullMatrix(upper);
  const n = matrix.length;
  const times = (vector: number[]) => matrix.map((row) => row.reduce((sum, value, j) => sum + value * vector[j], 0));
  let vector = Array.from({ length: n }, () => 1 / n);
  for (let iteration = 0; iteration < 1000; iteration++) {
    const product = times(vector);
    const total = product.reduce((sum, value) => sum + value, 0);
    const next = product.map((value) => value / total);
    const change = Math.max(...next.map((value, i) => Math.abs(value - vector[i])));
    vector = next;
    if (change < 1e-12) break;
  }
  const product = times(vector);
  const lambdaMax = product.reduce((sum, value, i) => sum + value / vector[i], 0) / n;
  const consistencyIndex = Math.max(0, (lambdaMax - n) / (n - 1));
  const consistencyRatio = consistencyIndex / RANDOM_INDEX_5;
  const weights = Object.fromEntries(CRITERIA.map((criterion, i) => [criterion, vector[i]])) as Weights;
  return { weights, lambdaMax, consistencyIndex, consistencyRatio, consistent: consistencyRatio < CR_LIMIT };
}

export type InconsistentPair = { index: number; a: Criterion; b: Criterion; given: number; implied: number; suggested: number; deviation: number };

/**
 * The comparisons that disagree most with the weights the whole matrix implies: for each upper cell aᵢⱼ the deviation
 * is |ln(aᵢⱼ · wⱼ / wᵢ)| (0 when the cell matches wᵢ / wⱼ exactly). Returns the worst `limit` cells above `threshold`,
 * each with the nearest Saaty value to wᵢ / wⱼ as a suggestion.
 */
export function inconsistentPairs(upper: readonly number[], limit = 3, threshold = Math.log(2)): InconsistentPair[] {
  const { weights } = ahp(upper);
  const w = CRITERIA.map((criterion) => weights[criterion]);
  return PAIRS.map(([i, j], index) => {
    const implied = w[i] / w[j];
    return { index, a: CRITERIA[i], b: CRITERIA[j], given: upper[index], implied, suggested: nearestSaaty(implied), deviation: Math.abs(Math.log(upper[index] / implied)) };
  })
    .filter((pair) => pair.deviation > threshold)
    .sort((x, y) => y.deviation - x.deviation)
    .slice(0, limit);
}

export function nearestSaaty(value: number) {
  return SAATY_VALUES.reduce((best, candidate) => (Math.abs(Math.log(candidate / value)) < Math.abs(Math.log(best / value)) ? candidate : best), 1 as number);
}

/** What a building contributes to the score; null damage means "not scored". */
export type PriorityInput = {
  damagePercent: number | null;
  use: string;
  heritageProtected: boolean;
  /** Within NEAR_ROAD_METERS of a primary, secondary or tertiary road. */
  nearMajorRoad: boolean;
  /** Repair cost in the default currency, or null when unknown (or in another currency). */
  repairCost: number | null;
};
export type Normalized = Record<Criterion, number>;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Each criterion on 0..1:
 * damage = damagePercent / 100 · usage = the usage table · heritage = 1 or 0 · collapse risk = damage × (1 near a main
 * road, else 0.5) · cost efficiency = 1 − cost / max cost (0.5 when the cost is unknown or there is no max).
 */
export function normalize(input: PriorityInput, usage: Partial<UsageTable>, maxCost: number | null): Normalized | null {
  if (input.damagePercent == null) return null;
  const damage = clamp01(input.damagePercent / 100);
  const usageValue = clamp01(usage[input.use as BuildingUseKey] ?? usage.OTHER ?? DEFAULT_USAGE.OTHER);
  const cost = input.repairCost == null || maxCost == null || !(maxCost > 0) ? 0.5 : clamp01(1 - input.repairCost / maxCost);
  return { damage, usage: usageValue, heritage: input.heritageProtected ? 1 : 0, collapseRisk: damage * (input.nearMajorRoad ? 1 : 0.5), cost };
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

export type Scored = { score: number; contributions: Record<Criterion, number> };

/** SAW: priority = Σ(weight × value) × 100, rounded to one decimal. Contributions are in score points (two decimals). */
export function saw(values: Normalized, weights: Weights): Scored {
  const raw = CRITERIA.map((criterion) => weights[criterion] * values[criterion] * 100);
  return {
    score: round(raw.reduce((sum, value) => sum + value, 0), 1),
    contributions: Object.fromEntries(CRITERIA.map((criterion, i) => [criterion, round(raw[i], 2)])) as Record<Criterion, number>,
  };
}

/** Ranks by score (high first), ties by id so the order is stable. */
export function rank<T extends { id: string; score: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((x, y) => y.score - x.score || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/** |expert ∩ system top k| / k. */
export function precisionAtK(expert: readonly string[], systemRanking: readonly string[], k = 10) {
  const top = new Set(systemRanking.slice(0, k));
  const hits = [...new Set(expert.slice(0, k))].filter((id) => top.has(id));
  return { precision: k ? hits.length / k : 0, hits };
}
