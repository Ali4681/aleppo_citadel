/** UTM 37N conversion (src/lib/map/utm37.ts), drawn road length (road-draw lengthOf) and the damage scale (src/lib/damage.ts). */
import { describe, expect, it } from 'vitest';
import { utm37ToWgs84, wgs84ToUtm37 } from '@/lib/map/utm37';
import { lengthOf } from '@/lib/map/road-draw';
import { DAMAGE_LEVELS, damageColor, damageGradientCss, damageLevel, damageShade, parseDamagePercent } from '@/lib/damage';

const CITADEL: [number, number] = [37.1625, 36.1992];

/** Great-circle distance in metres on the WGS84 mean radius. */
function haversine([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]) {
  const rad = Math.PI / 180,
    R = 6371008.8;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

describe('UTM zone 37N', () => {
  it('the central meridian (39°E) is easting 500,000 and the equator is northing 0', () => {
    const [easting, northing] = wgs84ToUtm37(39, 0);
    expect(easting).toBeCloseTo(500_000, 3);
    expect(northing).toBeCloseTo(0, 3);
  });

  it('Aleppo lies west of the central meridian, about 4,000 km north of the equator', () => {
    const [easting, northing] = wgs84ToUtm37(...CITADEL);
    expect(easting).toBeGreaterThan(300_000);
    expect(easting).toBeLessThan(400_000);
    expect(northing).toBeGreaterThan(3_990_000);
    expect(northing).toBeLessThan(4_020_000);
  });

  it('round-trips to within a millimetre across the city', () => {
    for (const [lon, lat] of [CITADEL, [37.1, 36.15], [37.25, 36.27], [39, 36.2]] as [number, number][]) {
      const [back_lon, back_lat] = utm37ToWgs84(...wgs84ToUtm37(lon, lat));
      expect(back_lon).toBeCloseTo(lon, 8);
      expect(back_lat).toBeCloseTo(lat, 8);
    }
  });
});

describe('drawn road length', () => {
  const scene = (lonLat: [number, number]) => {
    const [x, northing] = wgs84ToUtm37(...lonLat);
    return { x, z: -northing };
  };

  it('is zero for no point or one point', () => {
    expect(lengthOf([])).toBe(0);
    expect(lengthOf([{ x: 5, z: 5 }])).toBe(0);
  });

  it('adds the segments of a bent line', () => {
    expect(
      lengthOf([
        { x: 0, z: 0 },
        { x: 3, z: 4 },
        { x: 3, z: 10 },
      ]),
    ).toBe(11);
  });

  // Haversine assumes a sphere, up to ~0.3% off the WGS84 ellipsoid; UTM grid scale here is ~0.9999.
  it('matches the ground distance in Aleppo to within 0.5%', () => {
    const start: [number, number] = [37.155, 36.2],
      bend: [number, number] = [37.158, 36.203],
      end: [number, number] = [37.165, 36.2015];
    const ground = haversine(start, bend) + haversine(bend, end);
    const drawn = lengthOf([start, bend, end].map(scene));
    expect(Math.abs(drawn - ground) / ground).toBeLessThan(0.005);
  });
});

describe('damage scale', () => {
  it('levels cover 0-100 without gaps or overlaps', () => {
    for (let percent = 0; percent <= 100; percent++) expect(DAMAGE_LEVELS.filter((level) => percent >= level.min && percent <= level.max)).toHaveLength(1);
  });

  it.each([
    [0, 'none'],
    [0.4, 'none'],
    [0.5, 'light'],
    [24, 'light'],
    [25, 'moderate'],
    [49.4, 'moderate'],
    [50, 'heavy'],
    [74, 'heavy'],
    [75, 'severe'],
    [99, 'severe'],
    [100, 'destroyed'],
    [140, 'destroyed'],
    [-5, 'none'],
  ])('%s%% is %s', (percent, tone) => expect(damageLevel(percent).tone).toBe(tone));

  it('parses API values and clamps them; unassessed is null', () => {
    expect(parseDamagePercent('42')).toBe(42);
    expect(parseDamagePercent(150)).toBe(100);
    expect(parseDamagePercent(-3)).toBe(0);
    expect(parseDamagePercent(null)).toBeNull();
    expect(parseDamagePercent('')).toBeNull();
    expect(parseDamagePercent('n/a')).toBeNull();
  });

  it('shades darken with damage; the ends are the anchor colours', () => {
    expect(damageShade(1)).toBe('#F4A6A0');
    expect(damageShade(100)).toBe('#5C0B0B');
    expect(damageShade(50)).toBe('#CC2F2A');
    const lightness = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);
    for (let percent = 2; percent <= 100; percent++) expect(lightness(damageShade(percent))).toBeLessThanOrEqual(lightness(damageShade(percent - 1)));
  });

  it('0% and unassessed keep the building colour', () => {
    expect(damageColor(0)).toBeNull();
    expect(damageColor(0.3)).toBeNull();
    expect(damageColor(undefined)).toBeNull();
    expect(damageColor(60)).toBe(damageShade(60));
  });

  it('the gradient starts at 1% on the reading side', () => {
    expect(damageGradientCss('right')).toMatch(/^linear-gradient\(to left, #F4A6A0 1%/);
    expect(damageGradientCss('left')).toMatch(/^linear-gradient\(to right, /);
  });
});
