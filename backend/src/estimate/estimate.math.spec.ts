import { DEFAULT_ESTIMATE_CONFIG, damageLevelOf, estimate, footprintArea, type EstimateSubject } from './estimate.math.js';

/** 0.001° × 0.001° near the citadel: about 89.8 m × 111.2 m. */
const square = {
  type: 'Polygon',
  coordinates: [
    [
      [37.16, 36.199],
      [37.161, 36.199],
      [37.161, 36.2],
      [37.16, 36.2],
      [37.16, 36.199],
    ],
  ],
};
const subject = (extra: Partial<EstimateSubject> = {}): EstimateSubject => ({
  footprintAreaSqm: 200,
  geometry: square,
  levels: 3,
  damagePercent: null,
  proposedDamagePercent: 60,
  use: 'RESIDENTIAL',
  heritageProtected: false,
  ...extra,
});

describe('footprintArea', () => {
  it('measures a footprint near Aleppo geodesically (within 0.5% of the planar value)', () => {
    const planar = 0.001 * (Math.PI / 180) * 6_371_008.8 * Math.cos((36.1995 * Math.PI) / 180) * 0.001 * (Math.PI / 180) * 6_371_008.8;
    const area = footprintArea(square)!;
    expect(Math.abs(area - planar) / planar).toBeLessThan(0.005);
    expect(area).toBeGreaterThan(9900);
    expect(area).toBeLessThan(10100);
  });
  it('subtracts holes, adds the parts of a MultiPolygon, and ignores other shapes', () => {
    const outer = square.coordinates[0];
    const hole = [
      [37.1602, 36.1992],
      [37.1604, 36.1992],
      [37.1604, 36.1994],
      [37.1602, 36.1994],
      [37.1602, 36.1992],
    ];
    const holed = footprintArea({ type: 'Polygon', coordinates: [outer, hole] })!;
    expect(holed).toBeLessThan(footprintArea(square)!);
    expect(footprintArea({ type: 'MultiPolygon', coordinates: [[outer], [outer]] })).toBeCloseTo(2 * footprintArea(square)!, 0);
    expect(footprintArea({ type: 'LineString', coordinates: outer })).toBeNull();
    expect(footprintArea(null)).toBeNull();
  });
});

describe('estimate', () => {
  it('multiplies area × floors × damage ratio × unit cost × usage × heritage, with a range from the level', () => {
    const result = estimate(subject(), DEFAULT_ESTIMATE_CONFIG);
    if (!result.available) throw new Error('expected an estimate');
    // 200 m² × 3 floors × $300 × 1.0 × 1.0 = $180,000 rebuilt; heavy (50–74%) is 0.45–0.70, 60% → 0.60.
    expect(result.estimate).toMatchObject({ low: 81_000, high: 126_000, point: 108_000, currency: 'USD', version: 1 });
    expect(result.estimate.inputs).toMatchObject({
      area: { value: 200, source: 'record' },
      floors: { value: 3, assumed: false },
      damage: { level: 'heavy', ratio: 0.6, source: 'assessment' },
    });
  });
  it('keeps the point inside the level range, applies usage and heritage factors, and gives 0 when intact', () => {
    const light = estimate(subject({ proposedDamagePercent: 2, use: 'HEALTHCARE', heritageProtected: true }), DEFAULT_ESTIMATE_CONFIG);
    if (!light.available) throw new Error('expected an estimate');
    expect(light.estimate.inputs.damage.ratio).toBe(0.05);
    expect(light.estimate.point).toBe(Math.round(200 * 3 * 300 * 1.5 * 1.6 * 0.05));
    const intact = estimate(subject({ proposedDamagePercent: 0 }), DEFAULT_ESTIMATE_CONFIG);
    expect(intact.available && intact.estimate).toMatchObject({ low: 0, high: 0, point: 0 });
  });
  it('flags assumed inputs: 1 floor by default, the record damage, placeholder unit cost, an unknown use', () => {
    const result = estimate(subject({ levels: null, proposedDamagePercent: null, damagePercent: 100, use: 'SOMETHING' }), DEFAULT_ESTIMATE_CONFIG);
    if (!result.available) throw new Error('expected an estimate');
    expect(result.estimate.inputs.floors).toEqual({ value: 1, source: 'default', assumed: true });
    expect(result.estimate.inputs.damage).toMatchObject({ source: 'record', assumed: true, level: 'destroyed' });
    expect(result.estimate.inputs.unitCost.assumed).toBe(true);
    expect(result.estimate.inputs.usage).toMatchObject({ factor: 1, assumed: true });
    const saved = estimate(subject({ levels: null, proposedLevels: 4 }), { ...DEFAULT_ESTIMATE_CONFIG, placeholder: false });
    expect(saved.available && saved.estimate.inputs.floors).toEqual({ value: 4, source: 'assessment', assumed: false });
    expect(saved.available && saved.estimate.inputs.unitCost.assumed).toBe(false);
  });
  it('computes the area from the footprint (or the corrected one) when none is recorded, and says what is missing', () => {
    const fromGeometry = estimate(subject({ footprintAreaSqm: null }), DEFAULT_ESTIMATE_CONFIG);
    expect(fromGeometry.available && fromGeometry.estimate.inputs.area.source).toBe('geometry');
    const moved = estimate(subject({ proposedGeometry: square }), DEFAULT_ESTIMATE_CONFIG);
    expect(moved.available && moved.estimate.inputs.area.source).toBe('proposedGeometry');
    expect(estimate(subject({ footprintAreaSqm: null, geometry: null, proposedDamagePercent: null }), DEFAULT_ESTIMATE_CONFIG)).toEqual({
      available: false,
      missing: ['area', 'damage'],
    });
  });
  it('uses the register damage bins', () => {
    expect([0, 1, 24, 25, 49, 50, 74, 75, 99, 100].map((percent) => damageLevelOf(percent).level)).toEqual([
      'none',
      'light',
      'light',
      'moderate',
      'moderate',
      'heavy',
      'heavy',
      'severe',
      'severe',
      'destroyed',
    ]);
  });
});
