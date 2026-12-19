/**
 * Damage levels of the register (the same bins as the dashboard: 0 · 1–24 · 25–49 · 50–74 · 75–99 · 100) and the
 * damage model's three classes. Keep in step with backend/src/ai/damage-classes.ts:
 *   intact = 0 %, partial = 1–49 %, severe = 50–100 %; pre-selected percentages 0 / 25 / 75.
 */
import { DAMAGE_COLORS } from './theme';

export type LevelKey = 'none' | 'light' | 'moderate' | 'heavy' | 'severe' | 'destroyed';
export type Level = { key: LevelKey; min: number; max: number; value: number; color: string | null };

/** `value` is what picking the level sets (the stepper then moves within the level). */
export const LEVELS: Level[] = [
  { key: 'none', min: 0, max: 0, value: 0, color: null },
  { key: 'light', min: 1, max: 24, value: 10, color: DAMAGE_COLORS[0] },
  { key: 'moderate', min: 25, max: 49, value: 25, color: DAMAGE_COLORS[1] },
  { key: 'heavy', min: 50, max: 74, value: 60, color: DAMAGE_COLORS[2] },
  { key: 'severe', min: 75, max: 99, value: 75, color: DAMAGE_COLORS[3] },
  { key: 'destroyed', min: 100, max: 100, value: 100, color: DAMAGE_COLORS[4] },
];

export const levelOf = (percent: number) => LEVELS.find((level) => percent >= level.min && percent <= level.max) ?? LEVELS[0];

export const AI_CLASSES = ['intact', 'partial', 'severe'] as const;
export type AiClass = (typeof AI_CLASSES)[number];
export const PRESELECT: Record<AiClass, number> = { intact: 0, partial: 25, severe: 75 };

export function aiClassOf(percent: number): AiClass {
  if (percent <= 0) return 'intact';
  return percent < 50 ? 'partial' : 'severe';
}

export type AiResult = { label: string; confidence: number | null; probabilities?: Record<string, number> | null; modelVersion?: string | null };
/**
 * The combined suggestion for an assessment. `confident` is decided by the server (top-class probability against the
 * model's confidence_threshold); only a confident suggestion pre-selects a damage level. "Severe" is shown when severe
 * is the most likely class, "Not severe" otherwise, always with P(severe).
 */
export type Suggestion = {
  label: AiClass;
  confidence: number;
  probabilities: Record<AiClass, number>;
  severeProbability: number;
  confident: boolean;
  photos: number;
  modelVersion: string | null;
};

/** Used only when the server's threshold is not known yet (model_config.json default). */
export const DEFAULT_THRESHOLD = 0.8;

const isClass = (value: string | null | undefined): value is AiClass => AI_CLASSES.includes(value as AiClass);

/** The suggestion the server stored on an assessment, or null when there is none. */
export function suggestionFromServer(
  server: {
    aiLabel: string | null;
    aiConfidence: number | null;
    aiProbabilities?: Record<string, number> | null;
    aiSevereProbability?: number | null;
    aiConfident?: boolean | null;
    aiModelVersion: string | null;
  },
  photos: number,
): Suggestion | null {
  if (!isClass(server.aiLabel)) return null;
  const probabilities = Object.fromEntries(
    AI_CLASSES.map((name) => [name, server.aiProbabilities?.[name] ?? (name === server.aiLabel ? (server.aiConfidence ?? 0) : 0)]),
  ) as Record<AiClass, number>;
  const confidence = server.aiConfidence ?? probabilities[server.aiLabel];
  return {
    label: server.aiLabel,
    confidence,
    probabilities,
    severeProbability: server.aiSevereProbability ?? probabilities.severe,
    confident: server.aiConfident ?? confidence >= DEFAULT_THRESHOLD,
    photos,
    modelVersion: server.aiModelVersion,
  };
}

/** Averages the photos' probabilities (as the server does) and takes the most likely class. */
export function combine(results: (AiResult | null | undefined)[], threshold = DEFAULT_THRESHOLD): Suggestion | null {
  const scored = results.filter((result): result is AiResult & { probabilities: Record<string, number> } => Boolean(result?.probabilities));
  if (!scored.length) return null;
  const probabilities = Object.fromEntries(
    AI_CLASSES.map((name) => [name, scored.reduce((sum, result) => sum + (result.probabilities[name] ?? 0), 0) / scored.length]),
  ) as Record<AiClass, number>;
  const label = AI_CLASSES.reduce((best, name) => (probabilities[name] > probabilities[best] ? name : best), AI_CLASSES[0]);
  const versions = [...new Set(scored.map((result) => result.modelVersion).filter(Boolean))];
  return {
    label,
    confidence: probabilities[label],
    probabilities,
    severeProbability: probabilities.severe,
    confident: probabilities[label] >= threshold,
    photos: scored.length,
    modelVersion: versions.join(', ') || null,
  };
}

/** Suggested structural condition and status for a damage percentage (the engineer can change both). */
export function defaultsFor(percent: number): { condition: string; status: string } {
  if (percent <= 0) return { condition: 'GOOD', status: 'ACTIVE' };
  if (percent < 25) return { condition: 'FAIR', status: 'DAMAGED' };
  if (percent < 50) return { condition: 'POOR', status: 'DAMAGED' };
  if (percent < 100) return { condition: 'CRITICAL', status: 'DAMAGED' };
  return { condition: 'CRITICAL', status: 'DESTROYED' };
}

export const CONDITIONS = ['GOOD', 'FAIR', 'POOR', 'CRITICAL', 'EXCELLENT', 'UNKNOWN'] as const;
export const STATUSES = ['ACTIVE', 'DAMAGED', 'DESTROYED', 'INACTIVE', 'UNDER_MAINTENANCE', 'UNKNOWN'] as const;
