import { DAMAGE_RATIOS, DEFAULT_ESTIMATE_CONFIG, damageLevelOf, estimate, footprintArea } from './estimate.math.js';

/** Bin edges of the damage ratio table and the footprint shapes the estimate refuses. */
describe('damage ratio bins', () => {
  it.each([
    [-5, 'none'],
    [0, 'none'],
    [0.4, 'none'],
    [0.5, 'light'],
    [1, 'light'],
    [24, 'light'],
    [24.6, 'moderate'],
    [25, 'moderate'],
    [49, 'moderate'],
    [50, 'heavy'],
    [74, 'heavy'],
    [75, 'severe'],
    [99, 'severe'],
    [99.6, 'destroyed'],
    [100, 'destroyed'],
    [140, 'destroyed'],
  ])('%s %% is %s', (percent, level) => {
    expect(damageLevelOf(percent).level).toBe(level);
  });

  it('covers 0–100 with no gap or overlap, ratios rising with the level', () => {
    for (let percent = 0; percent <= 100; percent += 1) expect(DAMAGE_RATIOS.filter((bin) => percent >= bin.min && percent <= bin.max)).toHaveLength(1);
    for (let i = 1; i < DAMAGE_RATIOS.length; i += 1) {
      expect(DAMAGE_RATIOS[i].low).toBeGreaterThanOrEqual(DAMAGE_RATIOS[i - 1].low);
      expect(DAMAGE_RATIOS[i].high).toBeGreaterThanOrEqual(DAMAGE_RATIOS[i - 1].high);
      expect(DAMAGE_RATIOS[i].low).toBeLessThanOrEqual(DAMAGE_RATIOS[i].high);
    }
  });
});

describe('footprint area', () => {
  const square = [
    [37.16, 36.2],
    [37.1601, 36.2],
    [37.1601, 36.2001],
    [37.16, 36.2001],
    [37.16, 36.2],
  ];
  it('refuses missing, point, line and degenerate shapes', () => {
    expect(footprintArea(null)).toBeNull();
    expect(footprintArea({ type: 'Point', coordinates: [37.16, 36.2] })).toBeNull();
    expect(footprintArea({ type: 'LineString', coordinates: square })).toBeNull();
    expect(footprintArea({ type: 'Polygon', coordinates: [square.slice(0, 3)] })).toBeNull();
  });
  it('sums MultiPolygon parts and subtracts holes', () => {
    const one = footprintArea({ type: 'Polygon', coordinates: [square] })!;
    expect(one).toBeGreaterThan(80);
    expect(one).toBeLessThan(110);
    expect(footprintArea({ type: 'MultiPolygon', coordinates: [[square], [square]] })).toBeCloseTo(one * 2, 0);
    expect(footprintArea({ type: 'Polygon', coordinates: [square, square] })).toBeNull();
  });
});

describe('estimate reads its prices from the configuration (no hard-coded unit cost)', () => {
  const subject = { footprintAreaSqm: 100, geometry: null, levels: 2, damagePercent: 60, use: 'RESIDENTIAL', heritageProtected: false };
  it('scales linearly with the unit cost and the usage factor', () => {
    const base = estimate(subject, DEFAULT_ESTIMATE_CONFIG);
    const doubled = estimate(subject, { ...DEFAULT_ESTIMATE_CONFIG, unitCostPerSqm: DEFAULT_ESTIMATE_CONFIG.unitCostPerSqm * 2 });
    const factored = estimate(subject, { ...DEFAULT_ESTIMATE_CONFIG, usageFactors: { ...DEFAULT_ESTIMATE_CONFIG.usageFactors, RESIDENTIAL: 3 } });
    expect(base.available && doubled.available && factored.available).toBe(true);
    if (!base.available || !doubled.available || !factored.available) return;
    expect(doubled.estimate.high).toBeCloseTo(base.estimate.high * 2, 0);
    expect(factored.estimate.high).toBeCloseTo(base.estimate.high * 3, 0);
    expect(doubled.estimate.currency).toBe(DEFAULT_ESTIMATE_CONFIG.currency);
    const heritage = estimate({ ...subject, heritageProtected: true }, DEFAULT_ESTIMATE_CONFIG);
    if (heritage.available) expect(heritage.estimate.high).toBeCloseTo(base.estimate.high * DEFAULT_ESTIMATE_CONFIG.heritageFactor, 0);
    expect(estimate({ ...subject, footprintAreaSqm: null, damagePercent: null }, DEFAULT_ESTIMATE_CONFIG)).toEqual({
      available: false,
      missing: ['area', 'damage'],
    });
  });
});
