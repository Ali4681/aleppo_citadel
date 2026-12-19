/** Number, money and date formatting (src/i18n/format.ts) and the message lookup (src/i18n/translate.ts). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPACT_FROM,
  firstDayOfWeek,
  formatDate,
  formatDateTime,
  formatIsoDay,
  formatMoney,
  formatMoneyRange,
  formatNumber,
  formatPercent,
  isoDay,
  isolate,
  monthNames,
  parseIsoDay,
  parseLocalizedNumber,
  toLatinDigits,
  todayIsoDay,
  weekdayNames,
} from '@/i18n/format';
import { dataLabel, hasMessage, translate, type MessageKey } from '@/i18n/translate';
import ar from '@/i18n/messages/ar.json';
import en from '@/i18n/messages/en.json';

const FSI = '⁨',
  PDI = '⁩';
/** Arabic-Indic and Extended Arabic-Indic digits. */
const NON_WESTERN = /[٠-٩۰-۹]/;
const BIDI_MARKS = /[‎‏؜]/;

describe('digits', () => {
  it('converts Arabic-Indic, Extended Arabic-Indic and Arabic separators to 0-9 . ,', () => {
    expect(toLatinDigits('١٢٣٤٥٦٧٨٩٠')).toBe('1234567890');
    expect(toLatinDigits('۱۲۳')).toBe('123');
    expect(toLatinDigits('٣٫٥')).toBe('3.5');
    expect(toLatinDigits('١٬٢٠٠')).toBe('1,200');
    expect(toLatinDigits('مبنى ٥ / building 5')).toBe('مبنى 5 / building 5');
  });

  it('parses numbers typed in any digit system', () => {
    expect(parseLocalizedNumber('١٬٢٣٤٫٥')).toBe(1234.5);
    expect(parseLocalizedNumber(' 1,200 ')).toBe(1200);
    expect(parseLocalizedNumber(42)).toBe(42);
    expect(parseLocalizedNumber('')).toBeNaN();
    expect(parseLocalizedNumber(null)).toBeNaN();
    expect(parseLocalizedNumber('abc')).toBeNaN();
  });

  it('formats numbers and percentages with Western digits in both languages', () => {
    expect(formatNumber(1234.567, {}, 'en')).toBe('1,234.57');
    expect(formatNumber(1234.567, {}, 'ar')).not.toMatch(NON_WESTERN);
    expect(formatNumber('١٢', {}, 'ar')).toMatch(/12/);
    expect(formatNumber('x', {}, 'en')).toBe('—');
    expect(formatPercent(80, 'en')).toBe('80%');
    expect(formatPercent(80, 'ar')).toMatch(/80/);
    expect(formatPercent(80, 'ar')).not.toMatch(NON_WESTERN);
    expect(formatPercent('n/a', 'en')).toBe('—');
  });
});

describe('money (one formatter, full amounts below 1,000,000)', () => {
  it('uses the narrow dollar sign, no decimals and no bidi marks', () => {
    expect(formatMoney(3323.4, 'USD', {}, 'en')).toBe('$3,323');
    const arabic = formatMoney(3323.4, 'USD', {}, 'ar');
    expect(arabic).toMatch(/3,323/);
    expect(arabic).toContain('$');
    expect(arabic).not.toContain('US$');
    expect(arabic).not.toMatch(BIDI_MARKS);
    expect(arabic).not.toMatch(NON_WESTERN);
  });

  it('never compacts below COMPACT_FROM, even when asked', () => {
    expect(COMPACT_FROM).toBe(1_000_000);
    expect(formatMoney(999_999, 'USD', { compact: true }, 'en')).toBe('$999,999');
    expect(formatMoney(1_000_000, 'USD', { compact: true }, 'en')).toBe('$1m'); // en-GB writes compact millions as "m"
    expect(formatMoney(1_240_000, 'USD', { compact: true }, 'en')).toBe('$1.24m');
    expect(formatMoney(1_240_000, 'USD', {}, 'en')).toBe('$1,240,000');
    expect(formatMoney(-1_240_000, 'USD', { compact: true }, 'en')).toMatch(/1\.24m/);
  });

  it('keeps the standard symbol for SYP (never "£"), defaults to USD, and survives a bad currency code', () => {
    expect(formatMoney(5000, 'SYP', {}, 'en')).not.toContain('£');
    expect(formatMoney(5000, 'SYP', {}, 'en')).toMatch(/SYP/);
    expect(formatMoney(5000, '', {}, 'en')).toBe('$5,000');
    expect(formatMoney(5000, 'usd', {}, 'en')).toBe('$5,000');
    expect(formatMoney(5000, 'NOT_A_CODE', {}, 'en')).toBe('5,000 NOT_A_CODE');
    expect(formatMoney('', 'USD', {}, 'en')).toBe('—');
  });

  it('formats a range as two separate amounts, each with its own symbol', () => {
    expect(formatMoneyRange(3323, 4660, 'USD', {}, 'en')).toEqual(['$3,323', '$4,660']);
  });
});

describe('dates', () => {
  it('accepts only real calendar days, in any digit system', () => {
    expect(isoDay(parseIsoDay('2026-12-05')!)).toBe('2026-12-05');
    expect(isoDay(parseIsoDay('٢٠٢٦-١٢-٠٥')!)).toBe('2026-12-05');
    expect(parseIsoDay('2026-02-30')).toBeNull();
    expect(parseIsoDay('2026-13-01')).toBeNull();
    expect(parseIsoDay('5/12/2026')).toBeNull();
    expect(formatIsoDay('nope', 'en')).toBe('');
  });

  it('a stored day is shown as that day (UTC), and "today" is the day in Aleppo', () => {
    expect(formatIsoDay('2026-12-05', 'en')).toBe('5 Dec 2026');
    expect(formatIsoDay('2026-12-05', 'ar')).toMatch(/5/);
    expect(formatIsoDay('2026-12-05', 'ar')).not.toMatch(NON_WESTERN);
    // 22:30 UTC on 18 Dec is 01:30 on 19 Dec in Damascus (UTC+3).
    expect(todayIsoDay(new Date('2026-12-18T22:30:00Z'))).toBe('2026-12-19');
    expect(todayIsoDay(new Date('2026-12-18T20:30:00Z'))).toBe('2026-12-18');
  });

  it('shows timestamps in Aleppo time; an invalid date is a dash', () => {
    expect(formatDate('2026-12-18T22:30:00Z', 'en')).toBe('19 Dec 2026');
    expect(formatDateTime('2026-12-18T22:30:00Z', 'en')).toMatch(/01:30/);
    expect(formatDate('not a date', 'en')).toBe('—');
    expect(formatDateTime(undefined, 'en')).toBe('—');
  });

  it('calendar names: twelve months, Sunday-first weekdays; the week starts on Saturday in Arabic', () => {
    expect(monthNames('en')).toHaveLength(12);
    expect(monthNames('en', 'long')[0]).toBe('January');
    expect(weekdayNames('en').long[0]).toBe('Sunday');
    expect(weekdayNames('ar').short).toHaveLength(7);
    expect(firstDayOfWeek('ar')).toBe(6);
    expect(firstDayOfWeek('en')).toBe(1);
  });
});

describe('translate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('fills placeholders; numbers get Western digits inside bidi isolates', () => {
    expect(translate('en', 'common.unit.metres', { value: 12.345 })).toBe(`${isolate('12.35')} m`);
    expect(translate('ar', 'common.unit.metres', { value: 7 })).toBe(`${FSI}7${PDI} م`);
    expect(translate('en', 'common.unit.metres', { value: 'twelve' })).toBe('twelve m');
    expect(translate('en', 'common.unit.metres')).toBe('{value} m');
  });

  it('picks the CLDR plural form: Arabic has six, English two', () => {
    const key = 'access.settings.attempts' as MessageKey;
    expect(translate('ar', key, { count: 0 })).toBe('لا محاولات');
    expect(translate('ar', key, { count: 1 })).toBe('محاولة واحدة');
    expect(translate('ar', key, { count: 2 })).toBe('محاولتان');
    expect(translate('ar', key, { count: 3 })).toBe(`${isolate('3')} محاولات`);
    expect(translate('ar', key, { count: 11 })).toBe(`${isolate('11')} محاولة`);
    expect(translate('en', key, { count: 1 })).toBe('1 attempt');
    expect(translate('en', key, { count: 5 })).toBe(`${isolate('5')} attempts`);
  });

  it('a missing key in development renders a marker and reports it once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const key = 'no.such.key.dev' as MessageKey;
    expect(translate('en', key)).toBe('⟦missing:no.such.key.dev⟧');
    expect(translate('en', key)).toBe('⟦missing:no.such.key.dev⟧');
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('a key missing in production falls back to the Arabic source pack, with a warning', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    vi.doMock('@/i18n/messages/en.json', () => ({ default: { common: { unit: {} } } }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fresh = await import('@/i18n/translate');
    expect(fresh.translate('en', 'common.unit.metres', { value: 'x' })).toBe('x م');
    expect(warn).toHaveBeenCalledTimes(1);
    vi.doUnmock('@/i18n/messages/en.json');
    vi.resetModules();
  });

  it('data labels fall back to the raw code', () => {
    expect(hasMessage('common.unit.metres')).toBe(true);
    expect(dataLabel('osm.value', 'definitely_not_a_tag_value', 'en')).toBe('definitely_not_a_tag_value');
  });

  it('both packs have the same keys', () => {
    const keys = (pack: object, prefix = ''): string[] =>
      Object.entries(pack).flatMap(([key, value]) =>
        typeof value === 'string' || 'other' in (value as object) ? [prefix + key] : keys(value as object, `${prefix}${key}.`),
      );
    expect(keys(en).sort()).toEqual(keys(ar).sort());
  });
});
