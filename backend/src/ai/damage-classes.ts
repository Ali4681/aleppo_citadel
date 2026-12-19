/**
 * The damage classifier's three classes and how they relate to the register's damage percentage. The field app keeps a
 * copy of this mapping (mobile/src/lib/damage.ts); change both together.
 *
 *   class    damagePercent   register levels (DAMAGE_BINS)          pre-selected in the app
 *   intact   0               none                                   0
 *   partial  1–49            light, moderate                        25
 *   severe   50–100          heavy, severe, destroyed               75
 *
 * The suggestion is "confident" when its most likely class reaches the model's confidence threshold
 * (model_config.json, default 0.80). Only a confident suggestion is pre-selected in the app, and an assessment is
 * "overridden" only when the engineer's final damagePercent falls in a different class than a confident suggestion.
 */
export const DAMAGE_CLASSES = ['intact', 'partial', 'severe'] as const;
export type DamageClass = (typeof DAMAGE_CLASSES)[number];

export const PRESELECT_PERCENT: Record<DamageClass, number> = { intact: 0, partial: 25, severe: 75 };

export function damageClass(percent: number): DamageClass {
  if (percent <= 0) return 'intact';
  return percent < 50 ? 'partial' : 'severe';
}

export function softmax(logits: ArrayLike<number>): number[] {
  const values = Array.from(logits);
  const max = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - max));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

/** Used when model_config.json does not set confidence_threshold. */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.8;

export type Suggestion = {
  /** The most likely of the three classes and its probability. */
  label: string;
  confidence: number;
  probabilities: Record<string, number>;
  /** P(severe): the main line in the app and dashboard ("Severe" when it is the most likely class). */
  severeProbability: number;
  /** The top-class probability reached the threshold: only then is a level pre-selected. */
  confident: boolean;
  threshold: number;
  modelVersion: string | null;
  photos: number;
};

/**
 * One suggestion from several photos: the class probabilities are averaged, then the most likely class wins. Photos
 * without a result (no model when they were uploaded) are left out; null when none has one.
 */
export function combine(
  results: { probabilities: Record<string, number> | null | undefined; modelVersion?: string | null }[],
  threshold = DEFAULT_CONFIDENCE_THRESHOLD,
): Suggestion | null {
  const scored = results.filter((result): result is { probabilities: Record<string, number>; modelVersion?: string | null } =>
    Boolean(result.probabilities && Object.keys(result.probabilities).length),
  );
  if (!scored.length) return null;
  const classes = Object.keys(scored[0].probabilities);
  const probabilities = Object.fromEntries(
    classes.map((name) => [name, round(scored.reduce((total, result) => total + (result.probabilities[name] ?? 0), 0) / scored.length)]),
  );
  const label = classes.reduce((best, name) => (probabilities[name] > probabilities[best] ? name : best), classes[0]);
  const versions = [...new Set(scored.map((result) => result.modelVersion).filter(Boolean))];
  return {
    label,
    confidence: probabilities[label],
    probabilities,
    severeProbability: probabilities.severe ?? 0,
    confident: probabilities[label] >= threshold,
    threshold,
    modelVersion: versions.join(', ') || null,
    photos: scored.length,
  };
}

/**
 * True when the final damagePercent's class differs from a confident AI label, false when it agrees; null when the
 * suggestion was not confident (nothing was pre-selected, so there is nothing to override) or either value is missing.
 */
export function overridden(aiLabel: string | null | undefined, aiConfident: boolean | null | undefined, damagePercent: unknown): boolean | null {
  if (!aiLabel || !aiConfident || typeof damagePercent !== 'number' || !Number.isFinite(damagePercent)) return null;
  return damageClass(damagePercent) !== aiLabel;
}

const round = (value: number) => Math.round(value * 10_000) / 10_000;
