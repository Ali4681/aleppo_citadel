/** Operators, towers and coverage levels (src/lib/telecom.ts). */
import { describe, expect, it } from 'vitest';
import {
  ALL_OPERATORS,
  LEVEL_BY_VALUE,
  NO_SIGNAL,
  OPERATOR_COLORS,
  decodeCoverage,
  decodeRaster,
  levelAt,
  levelToken,
  operatorColorToken,
  operatorName,
  operatorToken,
  pickable,
  technologyLabel,
  towerName,
  type Operator,
  type Thresholds,
} from '@/lib/telecom';

const operator = (id: string, extra: Partial<Operator> = {}): Operator => ({
  id,
  nameEn: `Operator ${id}`,
  nameAr: `مشغل ${id}`,
  code: id,
  color: 'blue',
  status: 'ACTIVE',
  sortOrder: 0,
  notes: null,
  logo: null,
  deletedAt: null,
  ...extra,
});
const thresholds = (excellent: number, good: number, weak: number) =>
  Object.fromEntries(['2G', '3G', '4G', '5G'].map((technology) => [technology, { metric: 'RSRP', model: 'test', excellent, good, weak }])) as Thresholds;
const base64 = (values: number[]) => Buffer.from(Int8Array.from(values).buffer).toString('base64');

describe('operator colours and names', () => {
  it('never offers red or violet (they mean damage and no service)', () => {
    for (const forbidden of ['red', 'violet', 'purple']) expect(OPERATOR_COLORS as readonly string[]).not.toContain(forbidden);
  });

  it('an unknown colour falls back to slate', () => {
    expect(operatorColorToken('teal')).toBe('--operator-teal');
    expect(operatorColorToken('red')).toBe('--operator-slate');
    expect(operatorToken(null)).toBe('--operator-slate');
    expect(operatorToken({ color: 'navy' })).toBe('--operator-navy');
  });

  it('names follow the language, falling back to the other name', () => {
    expect(operatorName(operator('a'), 'ar')).toBe('مشغل a');
    expect(operatorName(operator('a'), 'en')).toBe('Operator a');
    expect(operatorName(operator('a', { nameAr: '' }), 'ar')).toBe('Operator a');
    expect(operatorName(null, 'en')).toBe('');
    expect(towerName({ name: 'T1', nameAr: null }, 'ar')).toBe('T1');
    expect(towerName({ name: 'T1', nameAr: 'برج' }, 'ar')).toBe('برج');
  });

  it('only active, not deleted operators can be picked', () => {
    const list = [operator('a'), operator('b', { status: 'INACTIVE' }), operator('c', { deletedAt: '2026-12-01' })];
    expect(pickable(list).map((entry) => entry.id)).toEqual(['a']);
  });

  it('lists a tower’s technologies in order', () => {
    expect(
      technologyLabel({
        technologies: [
          { technology: '5G', eirpDbm: 1, bandMhz: 1 },
          { technology: '2G', eirpDbm: 1, bandMhz: 1 },
        ],
      }),
    ).toBe('2G · 5G');
  });
});

describe('coverage levels', () => {
  it('decodes signed bytes', () => {
    expect([...decodeRaster(base64([-128, -90, 0, 127]))]).toEqual([-128, -90, 0, 127]);
  });

  const coverage = decodeCoverage({
    grid: { west: 0, south: 0, east: 1, north: 1, columns: 4, rows: 1, cellM: 50 },
    thresholds: thresholds(-80, -95, -110),
    operators: ['a', 'b'],
    rasters: {
      'a:4G': base64([-70, -100, NO_SIGNAL, -120]),
      'b:4G': base64([-120, -90, NO_SIGNAL, NO_SIGNAL]),
      'a:5G': base64([NO_SIGNAL, -79, NO_SIGNAL, NO_SIGNAL]),
    },
  });

  it('uses the thresholds the API sends: excellent, good, weak, none', () => {
    expect(levelAt(coverage, 0, 'a', '4G')).toBe(3);
    expect(levelAt(coverage, 1, 'a', '4G')).toBe(1);
    expect(levelAt(coverage, 1, 'b', '4G')).toBe(2);
    expect(levelAt(coverage, 3, 'a', '4G')).toBe(0);
    expect(levelAt(coverage, 2, 'a', '4G')).toBe(0);
  });

  it('"ALL" is the strongest operator; "BEST" the best technology', () => {
    expect(levelAt(coverage, 1, ALL_OPERATORS, '4G')).toBe(2);
    expect(levelAt(coverage, 1, 'a', 'BEST')).toBe(3);
    expect(levelAt(coverage, 1, 'b', '5G')).toBe(0);
  });

  it('level names and colour tokens', () => {
    expect(LEVEL_BY_VALUE).toEqual(['none', 'weak', 'good', 'excellent']);
    expect(levelToken('weak')).toBe('--coverage-weak');
  });
});
