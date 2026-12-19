/**
 * Single source for the building damage scale (DESIGN.md → "Damage scale").
 * Used by the 3D map, its legend, and the admin slider, meter and badge so they always match.
 * Lightness falls at every step, so the order survives deuteranopia and protanopia.
 */
import type { MessageKey } from '@/i18n/translate';

export type DamageTone = 'none' | 'light' | 'moderate' | 'heavy' | 'severe' | 'destroyed';

export type DamageLevel = { tone: DamageTone; min: number; max: number; color: string | null };

export const DAMAGE_LEVELS: readonly DamageLevel[] = [
  { tone: 'none', min: 0, max: 0, color: null },
  { tone: 'light', min: 1, max: 24, color: '#F4A6A0' },
  { tone: 'moderate', min: 25, max: 49, color: '#E8675C' },
  { tone: 'heavy', min: 50, max: 74, color: '#CC2F2A' },
  { tone: 'severe', min: 75, max: 99, color: '#961B1B' },
  { tone: 'destroyed', min: 100, max: 100, color: '#5C0B0B' },
];

/** Level names live in the message packs (damage.level.*); identical colours in every theme and language. */
export const DAMAGE_LABEL: Record<DamageTone, MessageKey> = {
  none: 'damage.level.none',
  light: 'damage.level.light',
  moderate: 'damage.level.moderate',
  heavy: 'damage.level.heavy',
  severe: 'damage.level.severe',
  destroyed: 'damage.level.destroyed',
};

/** Colour of buildings that old source data (OSM) tags as ruined or damaged, without a recorded percentage. */
export const HISTORIC_DAMAGE_COLOR = '#5B5F66';

/** Parses an API value; returns null when the building has not been assessed. */
export function parseDamagePercent(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const percent = Number(value);
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null;
}

export function damageLevel(percent: number): DamageLevel {
  const rounded = Math.round(Math.min(100, Math.max(0, percent)));
  return DAMAGE_LEVELS.find((level) => rounded >= level.min && rounded <= level.max) ?? DAMAGE_LEVELS[0];
}

/** Gradient anchors: 1% is the palest red and 100% the darkest; shades in between are blended. */
export const DAMAGE_STOPS: readonly (readonly [number, string])[] = [
  [1, '#F4A6A0'],
  [25, '#E8675C'],
  [50, '#CC2F2A'],
  [75, '#961B1B'],
  [100, '#5C0B0B'],
];

const hexToRgb = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));

/** Continuous red for a percentage above 0, so every percent has its own shade (darker = more damage). */
export function damageShade(percent: number): string {
  const p = Math.min(100, Math.max(DAMAGE_STOPS[0][0], percent));
  let index = 1;
  while (index < DAMAGE_STOPS.length - 1 && p > DAMAGE_STOPS[index][0]) index++;
  const [fromAt, fromHex] = DAMAGE_STOPS[index - 1],
    [toAt, toHex] = DAMAGE_STOPS[index];
  const t = (p - fromAt) / (toAt - fromAt),
    from = hexToRgb(fromHex),
    to = hexToRgb(toHex);
  return (
    '#' +
    from
      .map((channel, i) =>
        Math.round(channel + (to[i] - channel) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
      .toUpperCase()
  );
}

/** CSS gradient of the whole scale; `side` is where 1% sits (right for Arabic, left for English). */
export function damageGradientCss(side: 'right' | 'left' = 'right'): string {
  return `linear-gradient(to ${side === 'right' ? 'left' : 'right'}, ${DAMAGE_STOPS.map(([at, hex]) => `${hex} ${at}%`).join(', ')})`;
}

/** Map colour for a recorded percentage, or null when the building keeps its own colour (0% or unassessed). */
export function damageColor(value: unknown): string | null {
  const percent = parseDamagePercent(value);
  return percent === null || Math.round(percent) <= 0 ? null : damageShade(Math.round(percent));
}
