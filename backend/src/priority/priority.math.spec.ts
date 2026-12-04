import {
  ahp, CR_LIMIT, DEFAULT_COMPARISONS, DEFAULT_USAGE, fullMatrix, inconsistentPairs, isSaaty, nearestSaaty, normalize, PAIRS, precisionAtK, rank, saw, type Weights,
} from './priority.math.js';

const EQUAL: Weights = { damage: 0.2, usage: 0.2, heritage: 0.2, collapseRisk: 0.2, cost: 0.2 };
const base = { damagePercent: 80, use: 'EDUCATIONAL', heritageProtected: false, nearMajorRoad: false, repairCost: null };

describe('normalization', () => {
  it('maps every criterion to 0..1 as specified', () => {
    expect(normalize({ ...base, heritageProtected: true, nearMajorRoad: true, repairCost: 2500 }, DEFAULT_USAGE, 10000)).toEqual({ damage: 0.8, usage: 0.9, heritage: 1, collapseRisk: 0.8, cost: 0.75 });
  });

  it('halves collapse risk away from main roads', () => {
    expect(normalize(base, DEFAULT_USAGE, null)!.collapseRisk).toBe(0.4);
  });

  it('uses the usage table, falling back to OTHER for an unknown use', () => {
    expect(normalize({ ...base, use: 'HEALTHCARE' }, DEFAULT_USAGE, null)!.usage).toBe(1);
    expect(normalize({ ...base, use: 'STORAGE' }, DEFAULT_USAGE, null)!.usage).toBe(0.2);
    expect(normalize({ ...base, use: 'SOMETHING_NEW' }, { ...DEFAULT_USAGE, OTHER: 0.15 }, null)!.usage).toBe(0.15);
    expect(normalize({ ...base, use: 'RESIDENTIAL' }, { ...DEFAULT_USAGE, RESIDENTIAL: 0.75 }, null)!.usage).toBe(0.75);
  });

  it('gives 0.5 cost efficiency when the cost or the maximum is unknown, and 0 for the most expensive building', () => {
    expect(normalize(base, DEFAULT_USAGE, 10000)!.cost).toBe(0.5);
    expect(normalize({ ...base, repairCost: 500 }, DEFAULT_USAGE, null)!.cost).toBe(0.5);
    expect(normalize({ ...base, repairCost: 500 }, DEFAULT_USAGE, 0)!.cost).toBe(0.5);
    expect(normalize({ ...base, repairCost: 10000 }, DEFAULT_USAGE, 10000)!.cost).toBe(0);
    expect(normalize({ ...base, repairCost: 0 }, DEFAULT_USAGE, 10000)!.cost).toBe(1);
  });

  it('does not score a building without an approved damage value; 0% damage is still scored', () => {
    expect(normalize({ ...base, damagePercent: null }, DEFAULT_USAGE, null)).toBeNull();
    expect(normalize({ ...base, damagePercent: 0 }, DEFAULT_USAGE, null)).toMatchObject({ damage: 0, collapseRisk: 0 });
  });

  it('clamps out-of-range inputs', () => {
    expect(normalize({ ...base, damagePercent: 130, repairCost: 20000 }, DEFAULT_USAGE, 10000)).toMatchObject({ damage: 1, cost: 0 });
  });
});

describe('SAW', () => {
  it('is Σ(weight × value) × 100, rounded to one decimal, with contributions that add up to it', () => {
    const values = { damage: 0.8, usage: 0.9, heritage: 1, collapseRisk: 0.8, cost: 0.75 };
    const weights: Weights = { damage: 0.4, usage: 0.2, heritage: 0.15, collapseRisk: 0.15, cost: 0.1 };
    const { score, contributions } = saw(values, weights);
    // 32 + 18 + 15 + 12 + 7.5
    expect(score).toBe(84.5);
    expect(contributions).toEqual({ damage: 32, usage: 18, heritage: 15, collapseRisk: 12, cost: 7.5 });
  });

  it('rounds the score to one decimal', () => {
    expect(saw({ damage: 0.333, usage: 0.6, heritage: 0, collapseRisk: 0.1665, cost: 0.5 }, EQUAL).score).toBe(32);
    expect(saw({ damage: 0.4567, usage: 0, heritage: 0, collapseRisk: 0, cost: 0 }, { ...EQUAL, damage: 1 }).score).toBe(45.7);
  });

  it('scores 100 for the worst case and 0 for nothing', () => {
    expect(saw({ damage: 1, usage: 1, heritage: 1, collapseRisk: 1, cost: 1 }, ahp(DEFAULT_COMPARISONS).weights).score).toBe(100);
    expect(saw({ damage: 0, usage: 0, heritage: 0, collapseRisk: 0, cost: 0 }, EQUAL).score).toBe(0);
  });

  it('ranks by score, ties broken by id', () => {
    expect(rank([{ id: 'b', score: 50 }, { id: 'c', score: 70 }, { id: 'a', score: 50 }]).map((row) => row.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('AHP', () => {
  it('builds the reciprocal matrix from the upper triangle', () => {
    const matrix = fullMatrix(DEFAULT_COMPARISONS);
    expect(PAIRS).toHaveLength(10);
    expect(matrix[0][1]).toBe(3);
    expect(matrix[1][0]).toBeCloseTo(1 / 3);
    expect(matrix[3][4]).toBe(2);
    expect(matrix.map((row, i) => row[i])).toEqual([1, 1, 1, 1, 1]);
    expect(() => fullMatrix([1, 2])).toThrow();
  });

  it('gives the seeded defaults roughly 0.40 / 0.20 / 0.15 / 0.15 / 0.10 with CR below 0.10', () => {
    const result = ahp(DEFAULT_COMPARISONS);
    expect(result.weights.damage).toBeCloseTo(0.398, 3);
    expect(result.weights.usage).toBeCloseTo(0.197, 3);
    expect(result.weights.heritage).toBeCloseTo(0.152, 3);
    expect(result.weights.collapseRisk).toBeCloseTo(0.152, 3);
    expect(result.weights.cost).toBeCloseTo(0.1, 3);
    expect(Object.values(result.weights).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 10);
    expect(result.consistencyRatio).toBeCloseTo(0.0611, 4);
    expect(result.consistent).toBe(true);
  });

  it('finds the exact weights and CR 0 for a perfectly consistent matrix', () => {
    // w = 8:4:2:2:1 → every aᵢⱼ = wᵢ / wⱼ
    const result = ahp([2, 4, 4, 8, 2, 2, 4, 1, 2, 2]);
    expect(result.weights.damage).toBeCloseTo(8 / 17, 8);
    expect(result.weights.cost).toBeCloseTo(1 / 17, 8);
    expect(result.lambdaMax).toBeCloseTo(5, 8);
    expect(result.consistencyRatio).toBeCloseTo(0, 8);
  });

  it('gives equal weights for all-ones comparisons', () => {
    const result = ahp(Array(10).fill(1));
    for (const value of Object.values(result.weights)) expect(value).toBeCloseTo(0.2, 10);
    expect(result.consistencyRatio).toBeCloseTo(0, 10);
  });

  it('flags an inconsistent matrix (CR ≥ 0.10) and names the comparisons that cause it', () => {
    // damage ≫ usage, usage ≫ heritage, but heritage ≫ damage: a cycle.
    const cyclic = [9, 1 / 9, 1, 1, 9, 1, 1, 1, 1, 1];
    const result = ahp(cyclic);
    expect(result.consistencyRatio).toBeGreaterThanOrEqual(CR_LIMIT);
    expect(result.consistent).toBe(false);
    const pairs = inconsistentPairs(cyclic);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.length).toBeLessThanOrEqual(3);
    const named = pairs.map((pair) => `${pair.a}/${pair.b}`);
    expect(named.some((name) => ['damage/usage', 'damage/heritage', 'usage/heritage'].includes(name))).toBe(true);
    for (const pair of pairs) expect(isSaaty(pair.suggested)).toBe(true);
    expect(pairs[0].deviation).toBeGreaterThanOrEqual(pairs.at(-1)!.deviation);
  });

  it('reports no inconsistent comparisons for a consistent matrix', () => {
    expect(inconsistentPairs([2, 4, 4, 8, 2, 2, 4, 1, 2, 2])).toEqual([]);
  });

  it('knows the Saaty scale', () => {
    expect(isSaaty(7)).toBe(true);
    expect(isSaaty(1 / 3)).toBe(true);
    expect(isSaaty(0.3333333)).toBe(true);
    expect(isSaaty(10)).toBe(false);
    expect(isSaaty(2.5)).toBe(false);
    expect(nearestSaaty(2.6)).toBe(3);
    expect(nearestSaaty(0.3)).toBeCloseTo(1 / 3);
  });
});

describe('Precision@10', () => {
  const system = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
  it('counts how many of the expert\'s top 10 are in the system top 10', () => {
    expect(precisionAtK(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], system)).toEqual({ precision: 1, hits: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] });
    expect(precisionAtK(['j', 'k', 'l', 'a', 'x', 'y', 'z', 'q', 'r', 's'], system).precision).toBe(0.2);
    expect(precisionAtK(['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'], system).precision).toBe(0);
  });

  it('ignores order within the top 10', () => {
    expect(precisionAtK(['j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'], system).precision).toBe(1);
  });
});
