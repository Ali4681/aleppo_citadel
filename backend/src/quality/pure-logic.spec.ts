/**
 * Edge cases of the pure helpers that the module specs leave out: coverage settings normalisation and level mapping,
 * the propagation models' monotonicity and sector gain, password policy branches, district anchors, the AI result
 * helpers and the utility scope of each permission set.
 */
import {
  DEFAULT_COVERAGE_SETTINGS,
  NO_SIGNAL,
  bestSectorGain,
  cost231Hata,
  levelOf,
  normaliseSettings,
  obstructionLoss,
  sectorGain,
  toInt8,
  umaPathLoss,
} from '../telecom/coverage.math.js';
import { PASSWORD_HAS_NAME, PASSWORD_TOO_COMMON, PASSWORD_TOO_SHORT, passwordProblem } from '../auth/password-policy.js';
import { anchorOf, midpointOf } from '../networks/districts.js';
import { combine, damageClass, overridden, softmax } from '../ai/damage-classes.js';
import { ALL_UTILITY_TYPES, SYSTEM_ROLES, utilityTypesOf } from '../access/catalog.js';
import { areaScope, canSeeTowers, canSeeUtility, districtWhere, inScope, visibleUtilityTypes, type Actor } from '../access/access.js';

describe('coverage: settings and levels', () => {
  it('falls back to the defaults for missing or garbage settings', () => {
    expect(normaliseSettings(undefined)).toEqual(DEFAULT_COVERAGE_SETTINGS);
    expect(normaliseSettings('nonsense')).toEqual(DEFAULT_COVERAGE_SETTINGS);
    expect(normaliseSettings({ gridSizeM: 'x', technologies: { '4G': { model: 'free-space' } } })).toEqual(DEFAULT_COVERAGE_SETTINGS);
  });
  it('clamps numbers into range and keeps the per-technology metric', () => {
    const settings = normaliseSettings({ gridSizeM: 1, maxRangeM: 1e9, technologies: { '4G': { metric: 'bogus', thresholds: { excellent: 0, weak: -500 } } } });
    expect(settings.gridSizeM).toBe(10);
    expect(settings.maxRangeM).toBe(20_000);
    expect(settings.technologies['4G'].metric).toBe('RSRP');
    expect(settings.technologies['4G'].thresholds).toEqual({ excellent: -20, good: -95, weak: -140 });
  });
  it('accepts a changed model and thresholds (read from settings, not hard-coded)', () => {
    const settings = normaliseSettings({ technologies: { '2G': { model: '3gpp-uma', thresholds: { excellent: -60, good: -70, weak: -80 } } } });
    expect(settings.technologies['2G'].model).toBe('3gpp-uma');
    expect(levelOf(-65, settings.technologies['2G'].thresholds)).toBe(2);
    expect(levelOf(-65, DEFAULT_COVERAGE_SETTINGS.technologies['2G'].thresholds)).toBe(3);
  });
  it.each([
    [-79.9, 3],
    [-80, 3],
    [-80.1, 2],
    [-95, 2],
    [-95.1, 1],
    [-110, 1],
    [-110.1, 0],
  ])('4G %s dBm is level %s', (dbm, level) => {
    expect(levelOf(dbm, DEFAULT_COVERAGE_SETTINGS.technologies['4G'].thresholds)).toBe(level);
  });
  it('stores signals as Int8 dBm', () => {
    expect(toInt8(-80.4)).toBe(-80);
    expect(toInt8(-500)).toBe(NO_SIGNAL);
    expect(toInt8(500)).toBe(127);
    expect(toInt8(Number.NaN)).toBe(NO_SIGNAL);
    expect(toInt8(Number.NEGATIVE_INFINITY)).toBe(NO_SIGNAL);
  });
});

describe('coverage: propagation models', () => {
  it('COST-231 Hata loss grows with distance and frequency and falls with mast height', () => {
    expect(cost231Hata(1800, 30, 1.5, 2, 3)).toBeGreaterThan(cost231Hata(1800, 30, 1.5, 1, 3));
    expect(cost231Hata(2100, 30, 1.5, 1, 3)).toBeGreaterThan(cost231Hata(900, 30, 1.5, 1, 3));
    expect(cost231Hata(1800, 60, 1.5, 1, 3)).toBeLessThan(cost231Hata(1800, 30, 1.5, 1, 3));
    expect(cost231Hata(1800, 30, 1.5, 1, 3) - cost231Hata(1800, 30, 1.5, 1, 0)).toBeCloseTo(3, 9);
    // Distances under 20 m and masts under 1 m are clamped.
    expect(cost231Hata(1800, 30, 1.5, 0, 3)).toBe(cost231Hata(1800, 30, 1.5, 0.02, 3));
    expect(cost231Hata(1800, 0, 1.5, 1, 3)).toBe(cost231Hata(1800, 1, 1.5, 1, 3));
  });
  it('3GPP UMa: NLOS is never below LOS, both rise with distance, LOS beyond the breakpoint uses the far formula', () => {
    for (const d of [10, 100, 500, 1000, 3000]) expect(umaPathLoss(3.5, 25, 1.5, d, false)).toBeGreaterThanOrEqual(umaPathLoss(3.5, 25, 1.5, d, true));
    expect(umaPathLoss(3.5, 25, 1.5, 1000, true)).toBeGreaterThan(umaPathLoss(3.5, 25, 1.5, 100, true));
    expect(umaPathLoss(3.5, 25, 1.5, 5, true)).toBe(umaPathLoss(3.5, 25, 1.5, 10, true));
    // Reference point (hand-computed from TR 38.901 Table 7.4.1-1): 28 + 22·log10(d3D) + 20·log10(fc), d3D = √(100² + 23.5²).
    expect(umaPathLoss(3.5, 25, 1.5, 100, true)).toBeCloseTo(28 + 22 * Math.log10(Math.hypot(100, 23.5)) + 20 * Math.log10(3.5), 9);
  });
  it('sector gain is 0 at boresight, -front-to-back behind, and the best sector wins', () => {
    expect(sectorGain(90, 90, 65, 25)).toBeCloseTo(0, 9);
    expect(sectorGain(270, 90, 65, 25)).toBeCloseTo(-25, 9);
    // At half the beamwidth off boresight the pattern is 3 dB down.
    expect(sectorGain(90 + 32.5, 90, 65, 25)).toBeCloseTo(-3, 9);
    expect(
      bestSectorGain(
        180,
        [
          { azimuthDeg: 0, beamwidthDeg: 65 },
          { azimuthDeg: 180, beamwidthDeg: 65 },
        ],
        25,
      ),
    ).toBeCloseTo(0, 9);
  });
  it('obstruction loss is per building and capped', () => {
    expect(obstructionLoss(0, DEFAULT_COVERAGE_SETTINGS)).toBe(0);
    expect(obstructionLoss(2, DEFAULT_COVERAGE_SETTINGS)).toBe(8);
    expect(obstructionLoss(100, DEFAULT_COVERAGE_SETTINGS)).toBe(DEFAULT_COVERAGE_SETTINGS.obstructionMaxDb);
  });
});

describe('password policy', () => {
  it.each([
    ['short', PASSWORD_TOO_SHORT],
    ['', PASSWORD_TOO_SHORT],
    ['aaaaaaaaaaaa', PASSWORD_TOO_COMMON],
    ['abcdefghijklm', PASSWORD_TOO_COMMON],
    ['123412341234', PASSWORD_TOO_COMMON],
    ['passwordpassword', PASSWORD_TOO_COMMON],
    ['P@ssw0rd2024!!', PASSWORD_TOO_COMMON],
    ['correct horse battery', null],
  ])('%j → %s', (password, problem) => {
    expect(passwordProblem(password)).toBe(problem);
  });
  it('refuses the e-mail local part and name parts of four letters or more', () => {
    expect(passwordProblem('xx-hassan-river-stone', { email: 'hassan@example.org' })).toBe(PASSWORD_HAS_NAME);
    expect(passwordProblem('blue-Layla-meadow-77', { name: 'Layla Haddad' })).toBe(PASSWORD_HAS_NAME);
    expect(passwordProblem('blue-ali-meadow-7777', { name: 'Ali Haddad', email: 'ali@example.org' })).toBeNull();
  });
  it('counts characters, not UTF-16 units', () => {
    expect(passwordProblem('🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂')).toBe(PASSWORD_TOO_SHORT);
  });
});

describe('district anchors', () => {
  it('finds the midpoint along a line, skipping zero-length pieces', () => {
    expect(midpointOf([])).toBeNull();
    expect(midpointOf([[37, 36]])).toEqual([37, 36]);
    const mid = midpointOf([
      [37, 36],
      [37, 36],
      [37, 36.002],
    ])!;
    expect(mid[0]).toBeCloseTo(37, 9);
    expect(mid[1]).toBeCloseTo(36.001, 9);
  });
  it('anchors points, lines and multilines; nothing else', () => {
    expect(anchorOf({ type: 'Point', coordinates: [1, 2] } as never)).toEqual([1, 2]);
    expect(anchorOf({ type: 'MultiLineString', coordinates: [[[37, 36]], [[37, 36.002]]] } as never)![1]).toBeCloseTo(36.001, 9);
    expect(anchorOf({ type: 'Polygon', coordinates: [] } as never)).toBeNull();
    expect(anchorOf(null as never)).toBeNull();
  });
});

describe('AI result helpers (confidence gate, severe / not severe)', () => {
  it('maps percentages to classes at 0 and 50', () => {
    expect([0, 1, 49, 50, 100].map(damageClass)).toEqual(['intact', 'partial', 'partial', 'severe', 'severe']);
  });
  it('softmax is stable for large logits', () => {
    const p = softmax([1000, 1000, 0]);
    expect(p[0]).toBeCloseTo(0.5, 9);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
  it('averages photos, ignores photos without a result and applies the threshold', () => {
    expect(combine([{ probabilities: null }, { probabilities: {} }])).toBeNull();
    const result = combine(
      [
        { probabilities: { intact: 0.1, partial: 0.1, severe: 0.8 }, modelVersion: 'v1' },
        { probabilities: { intact: 0.1, partial: 0.3, severe: 0.6 }, modelVersion: 'v1' },
        { probabilities: null },
      ],
      0.8,
    )!;
    expect(result).toMatchObject({ label: 'severe', confidence: 0.7, severeProbability: 0.7, confident: false, photos: 2, modelVersion: 'v1' });
    expect(combine([{ probabilities: { intact: 0.9, partial: 0.05, severe: 0.05 } }], 0.8)).toMatchObject({
      confident: true,
      severeProbability: 0.05,
      modelVersion: null,
    });
  });
  it('an override needs a confident label and a final percentage in another class', () => {
    expect(overridden('severe', true, 10)).toBe(true);
    expect(overridden('severe', true, 80)).toBe(false);
    expect(overridden('severe', false, 10)).toBeNull();
    expect(overridden(null, true, 10)).toBeNull();
    expect(overridden('severe', true, Number.NaN)).toBeNull();
  });
});

describe('area and utility scoping helpers', () => {
  const actor = (permissions: string[], allAreas = true, districts: string[] = []) => ({ permissions, allAreas, districts }) as unknown as Actor;
  it('each utility company sees only its own network types; staff roles see all; others none', () => {
    const typesOf = (key: string) => utilityTypesOf(SYSTEM_ROLES.find((role) => role.key === key)!.permissions);
    expect(typesOf('water_company')).toEqual(['WATER']);
    expect(typesOf('electricity_company')).toEqual(['ELECTRICITY']);
    expect(typesOf('wastewater_company')).toEqual(['WASTEWATER', 'STORMWATER']);
    expect(typesOf('telecom_company')).toEqual(['TELECOMMUNICATIONS']);
    for (const key of ['system_admin', 'director', 'field_engineer', 'reviewer', 'cost_estimator', 'heritage_specialist', 'read_only_official'])
      expect(typesOf(key)).toEqual([...ALL_UTILITY_TYPES]);
    expect(utilityTypesOf([])).toEqual([]);
  });
  it('towers need towers.view and the telecom network', () => {
    expect(canSeeTowers(actor(['towers.view', 'utility.water']))).toBe(false);
    expect(canSeeTowers(actor(['towers.view', 'utility.telecom']))).toBe(true);
    expect(canSeeUtility(actor(['utility.water']), null)).toBe(false);
    expect(visibleUtilityTypes(actor(['utility.water']), ['WATER', 'ELECTRICITY'])).toEqual(['WATER']);
  });
  it('an area-limited actor sees only its districts and never records without a district', () => {
    const limited = actor([], false, ['القلعة']);
    expect(areaScope(limited)).toEqual(['القلعة']);
    expect(districtWhere(limited)).toEqual({ district: { in: ['القلعة'] } });
    expect(inScope(limited, ' القلعة ')).toBe(true);
    expect(inScope(limited, 'الجديدة')).toBe(false);
    expect(inScope(limited, null)).toBe(false);
    expect(districtWhere(actor([]))).toEqual({});
    expect(inScope(actor([]), null)).toBe(true);
  });
});
