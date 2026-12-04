/**
 * Intervention priority, shared by the console and the 3D map. The API computes and stores every score
 * (backend src/priority/priority.math.ts); this file mirrors only what the browser needs: the criteria, the AHP maths
 * for the live preview in settings (the API checks again and is authoritative), the sequential colour ramp, and the
 * words of the one-line reason. The score suggests an order; people decide.
 */
import type { MessageKey } from '@/i18n/translate';
import { DAMAGE_LABEL, damageLevel } from './damage';

export const CRITERIA = ['damage', 'usage', 'heritage', 'collapseRisk', 'cost'] as const;
export type Criterion = (typeof CRITERIA)[number];
export type Weights = Record<Criterion, number>;

export const CRITERION_LABEL: Record<Criterion, MessageKey> = { damage: 'priority.criterion.damage', usage: 'priority.criterion.usage', heritage: 'priority.criterion.heritage', collapseRisk: 'priority.criterion.collapseRisk', cost: 'priority.criterion.cost' };
export const CRITERION_HELP: Record<Criterion, MessageKey> = { damage: 'priority.criterionHelp.damage', usage: 'priority.criterionHelp.usage', heritage: 'priority.criterionHelp.heritage', collapseRisk: 'priority.criterionHelp.collapseRisk', cost: 'priority.criterionHelp.cost' };

export const BUILDING_USES = ['HEALTHCARE', 'EDUCATIONAL', 'RELIGIOUS', 'GOVERNMENT', 'CULTURAL', 'RESIDENTIAL', 'MIXED_USE', 'COMMERCIAL', 'INDUSTRIAL', 'STORAGE', 'OTHER'] as const;
export type UsageTable = Record<(typeof BUILDING_USES)[number], number>;

/** One building in the ranking, as GET /priorities returns it. */
export type PriorityRow = {
  rank?: number; buildingId: string; score: number; values: Record<Criterion, number>; contributions: Record<Criterion, number>;
  nearMajorRoad: boolean; costKnown: boolean; computedAt: string;
  building: { id: string; name: string | null; nameAr: string | null; externalId: string | null; district: string | null; use: string; damagePercent: number | null; heritageProtected: boolean; repairCost: number | null; costCurrency: string | null; longitude: number; latitude: number };
};
export type JobStatus = { running: boolean; queued: boolean; reason: string | null; startedAt: string | null; finishedAt: string | null; scored: number | null; error: string | null };
export type PriorityConfig = { id: string | null; comparisons: number[]; weights: Weights; lambdaMax: number; consistencyRatio: number; usage: UsageTable; changedByEmail: string | null; changedByName: string | null; createdAt: string | null; job: JobStatus };

// ---- AHP (mirror of the backend, for the live preview) ---------------------------------------------------------

export const CR_LIMIT = 0.1;
const RANDOM_INDEX_5 = 1.12;
/** The ten upper-triangle cells in the order the API stores them: (0,1) (0,2) (0,3) (0,4) (1,2) … (3,4). */
export const PAIRS: ReadonlyArray<readonly [number, number]> = CRITERIA.flatMap((_, i) => CRITERIA.slice(i + 1).map((__, k) => [i, i + 1 + k] as const));
/** The Saaty scale as the form offers it: 9 … 2, 1, 1/2 … 1/9. */
export const SAATY = [9, 8, 7, 6, 5, 4, 3, 2, 1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8, 1 / 9] as const;

export function ahp(upper: readonly number[]) {
  const n = CRITERIA.length;
  const matrix = Array.from({ length: n }, () => Array.from({ length: n }, () => 1));
  PAIRS.forEach(([i, j], index) => { matrix[i][j] = upper[index]; matrix[j][i] = 1 / upper[index]; });
  const times = (vector: number[]) => matrix.map((row) => row.reduce((sum, value, j) => sum + value * vector[j], 0));
  let vector = Array.from({ length: n }, () => 1 / n);
  for (let iteration = 0; iteration < 1000; iteration++) {
    const product = times(vector), total = product.reduce((sum, value) => sum + value, 0), next = product.map((value) => value / total);
    const change = Math.max(...next.map((value, i) => Math.abs(value - vector[i])));
    vector = next;
    if (change < 1e-12) break;
  }
  const lambdaMax = times(vector).reduce((sum, value, i) => sum + value / vector[i], 0) / n;
  const consistencyRatio = Math.max(0, (lambdaMax - n) / (n - 1)) / RANDOM_INDEX_5;
  return { weights: Object.fromEntries(CRITERIA.map((criterion, i) => [criterion, vector[i]])) as Weights, lambdaMax, consistencyRatio, consistent: consistencyRatio < CR_LIMIT };
}

export const nearestSaaty = (value: number) => SAATY.reduce((best, candidate) => (Math.abs(Math.log(candidate / value)) < Math.abs(Math.log(best / value)) ? candidate : best), 1 as number);

export type InconsistentPair = { index: number; a: Criterion; b: Criterion; given: number; suggested: number; deviation: number };
/** The comparisons furthest from what the whole matrix implies (|ln(aᵢⱼ·wⱼ/wᵢ)| above ln 2), worst first. */
export function inconsistentPairs(upper: readonly number[], limit = 3): InconsistentPair[] {
  const { weights } = ahp(upper);
  return PAIRS.map(([i, j], index) => {
    const implied = weights[CRITERIA[i]] / weights[CRITERIA[j]];
    return { index, a: CRITERIA[i], b: CRITERIA[j], given: upper[index], suggested: nearestSaaty(implied), deviation: Math.abs(Math.log(upper[index] / implied)) };
  }).filter((pair) => pair.deviation > Math.log(2)).sort((x, y) => y.deviation - x.deviation).slice(0, limit);
}

/** 3 → "3", 1/3 → "1/3" (Western digits, as the scale is written). */
export const saatyText = (value: number) => (value >= 1 ? String(Math.round(value)) : `1/${Math.round(1 / value)}`);

// ---- Colour ---------------------------------------------------------------------------------------------------

/**
 * Sequential ramp for the map's "colour by priority" mode: one violet hue (OKLCH h 300), lightness falling at every
 * step, so the order survives every colour-vision deficiency. Violet keeps clear of the damage reds, the water blue
 * and the greens the map reserves (DESIGN.md: no green inside map data). Low score = light, high = dark.
 */
export const PRIORITY_RAMP = ['#E3D7FB', '#C7AFF5', '#AD87ED', '#9260DA', '#7941C0', '#5E2B9A', '#421A71'] as const;

const hexToRgb = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
/** Colour for a score 0..100, blended between the ramp steps. */
export function priorityColor(score: number): string {
  const position = (Math.min(100, Math.max(0, score)) / 100) * (PRIORITY_RAMP.length - 1);
  const index = Math.min(PRIORITY_RAMP.length - 2, Math.floor(position)), t = position - index;
  const from = hexToRgb(PRIORITY_RAMP[index]), to = hexToRgb(PRIORITY_RAMP[index + 1]);
  return '#' + from.map((channel, i) => Math.round(channel + (to[i] - channel) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
}
/** CSS gradient of the ramp; `side` is where 0 sits (right for Arabic, left for English). */
export const priorityGradientCss = (side: 'right' | 'left' = 'right') => `linear-gradient(to ${side === 'right' ? 'left' : 'right'}, ${PRIORITY_RAMP.map((hex, index) => `${hex} ${Math.round((index / (PRIORITY_RAMP.length - 1)) * 100)}%`).join(', ')})`;

// ---- Reason line ----------------------------------------------------------------------------------------------

const REASON_USE: Partial<Record<string, MessageKey>> = {
  HEALTHCARE: 'priority.reason.use.HEALTHCARE', EDUCATIONAL: 'priority.reason.use.EDUCATIONAL', RELIGIOUS: 'priority.reason.use.RELIGIOUS', GOVERNMENT: 'priority.reason.use.GOVERNMENT',
  CULTURAL: 'priority.reason.use.CULTURAL', RESIDENTIAL: 'priority.reason.use.RESIDENTIAL', MIXED_USE: 'priority.reason.use.MIXED_USE', COMMERCIAL: 'priority.reason.use.COMMERCIAL',
  INDUSTRIAL: 'priority.reason.use.INDUSTRIAL', STORAGE: 'priority.reason.use.STORAGE',
};

/**
 * The words of the one-line reason ("Severe damage · School · Near a main road"): the damage level, the use when it
 * has one, then the first that applies of protected heritage, near a main road and low repair cost; three at most.
 */
export function reasonKeys(row: Pick<PriorityRow, 'nearMajorRoad' | 'costKnown' | 'values'> & { building: Pick<PriorityRow['building'], 'damagePercent' | 'use' | 'heritageProtected'> }): MessageKey[] {
  const keys: MessageKey[] = [];
  if (row.building.damagePercent != null) keys.push(DAMAGE_LABEL[damageLevel(row.building.damagePercent).tone]);
  const use = REASON_USE[row.building.use];
  if (use) keys.push(use);
  if (row.building.heritageProtected) keys.push('priority.reason.heritage');
  if (row.nearMajorRoad) keys.push('priority.reason.nearRoad');
  if (row.costKnown && row.values.cost >= 0.75) keys.push('priority.reason.lowCost');
  return keys.slice(0, 3);
}
