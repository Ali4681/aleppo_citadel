/**
 * Colours of the 3D map, so an exported model looks like the map. Each mirrors its source; change both together:
 * - shade(): frontend/processing/build_reference_overlays.py shade() (the baked building colours);
 * - damage scale: frontend/src/lib/damage.ts (DAMAGE_STOPS, HISTORIC_DAMAGE_COLOR);
 * - layers: frontend/src/lib/map/scene-palette.ts (VOXEL, VOXEL_SCENE) and networks.ts (NETWORKS);
 * - operators: frontend/src/app/tokens.css --operator-* (light theme) and --telecom-mast.
 */
const DAMAGE_STOPS: readonly (readonly [number, string])[] = [
  [1, '#F4A6A0'],
  [25, '#E8675C'],
  [50, '#CC2F2A'],
  [75, '#961B1B'],
  [100, '#5C0B0B'],
];
/** Buildings the old source data tags as ruined, without a recorded percentage (the map repaints them this gray). */
export const HISTORIC_DAMAGE_COLOR = '#5B5F66';

export const LAYER_COLORS = {
  ground: '#b4a88c',
  roads: '#7fc7d3',
  green: '#568a6b',
  mast: '#8a8f98',
} as const;

/** Utility network colours and default levels (m): negative is below the street. */
export const NETWORK_STYLE: Record<string, { color: string; level: number; overhead: boolean }> = {
  WATER: { color: '#4f9fae', level: -1.35, overhead: false },
  WASTEWATER: { color: '#ba7952', level: -2.6, overhead: false },
  STORMWATER: { color: '#ba7952', level: -2.6, overhead: false },
  ELECTRICITY: { color: '#e8b946', level: 8.8, overhead: true },
  TELECOMMUNICATIONS: { color: '#a899c2', level: 6.2, overhead: true },
};

export const OPERATOR_HEX: Record<string, string> = {
  blue: '#2563eb',
  orange: '#d9700f',
  teal: '#0f7f7a',
  cyan: '#0784a8',
  brown: '#8a5a2b',
  slate: '#5b6575',
  navy: '#23408e',
};

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** A continuous red for 1–100 % (darker is more damage), as the map paints it. */
export function damageShade(percent: number): string {
  const p = Math.min(100, Math.max(DAMAGE_STOPS[0][0], percent));
  let index = 1;
  while (index < DAMAGE_STOPS.length - 1 && p > DAMAGE_STOPS[index][0]) index++;
  const [fromAt, fromHex] = DAMAGE_STOPS[index - 1],
    [toAt, toHex] = DAMAGE_STOPS[index];
  const t = (p - fromAt) / (toAt - fromAt),
    from = rgb(fromHex),
    to = rgb(toHex);
  return (
    '#' +
    from
      .map((channel, i) =>
        Math.round(channel + (to[i] - channel) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** The map colour for a recorded percentage, or null at 0 % or when unassessed. */
export function damageColor(percent: number | null | undefined): string | null {
  return percent == null || Math.round(percent) <= 0 ? null : damageShade(Math.round(Math.min(100, percent)));
}

const SOURCE_DAMAGE_KEYS = ['ruins:building', 'razed:building', 'destroyed:building'];
/** OSM tags that mark a building as ruined in the old source data (shade()'s "damaged"). */
export function taggedAsRuin(tags: Record<string, unknown>): boolean {
  const set = (key: string) => tags[key] != null && tags[key] !== '' && tags[key] !== 'no';
  return set('damage') || tags.ruins === 'yes' || SOURCE_DAMAGE_KEYS.some((key) => Boolean(tags[key])) || set('destroyed') || tags.building === 'ruins';
}

/** A tag value as text (tags hold strings and numbers). */
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** The baked palette colour of a building from its source tags (osm_id picks one of four sand tones). */
export function shade(tags: Record<string, unknown>): string {
  let identifier = Number((text(tags.osm_id) || text(tags.source_id) || '0').replace(/\D/g, '') || '0') >>> 0;
  // (x ^ x>>16) * 0x45d9f3b, twice, in 32 bits; Math.imul keeps the low 32 bits exactly as the Python & 0xffffffff.
  for (let i = 0; i < 2; i++) identifier = Math.imul(identifier ^ (identifier >>> 16), 0x45d9f3b) >>> 0;
  const r = ((identifier ^ (identifier >>> 16)) >>> 0) / 4294967296;
  let color = r < 0.45 ? '#d9cdb3' : r < 0.8 ? '#cdbb98' : r < 0.95 ? '#bda781' : '#a68c73';
  const building = text(tags.building);
  if (['castle', 'citadel', 'citywalls'].includes(text(tags.historic)) || ['city_wall', 'wall', 'fence'].includes(text(tags.barrier))) color = '#b9b2a2';
  else if (
    tags.amenity === 'place_of_worship' ||
    ['mosque', 'church', 'religious', 'cathedral', 'chapel'].includes(building) ||
    tags['tower:type'] === 'minaret'
  )
    color = '#ece7d9';
  else if (tags.shop || tags.amenity === 'marketplace' || ['retail', 'commercial'].includes(building)) color = '#c5b28d';
  const supplied = text(tags['building:colour']) || text(tags.colour);
  if (taggedAsRuin(tags)) color = HISTORIC_DAMAGE_COLOR;
  else if (/^#[0-9a-fA-F]{6}$/.test(supplied)) color = supplied;
  return color.toLowerCase();
}

/**
 * A building's colour on the map: with damage colours, a recorded percentage wins; then the colour an editor chose;
 * then the baked palette.
 */
export function buildingColor(
  input: { tags: Record<string, unknown>; damagePercent: number | null; displayColor: string | null },
  damageColors: boolean,
): string {
  const damage = damageColors ? damageColor(input.damagePercent) : null;
  if (damage) return damage;
  if (input.displayColor && /^#[0-9a-fA-F]{6}$/.test(input.displayColor)) return input.displayColor.toLowerCase();
  return shade(input.tags);
}

/** sRGB hex → linear RGBA (glTF colour factors are linear). */
export function linearColor(hex: string, alpha = 1): [number, number, number, number] {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return [r, g, b, alpha];
}
