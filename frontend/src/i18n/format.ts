/**
 * The only place numbers, money and dates are formatted. Every locale uses Western digits (0-9),
 * Arabic included: the Intl locales in locales.json carry `-u-nu-latn`, and input text is normalised first.
 * Never call toLocaleString() / Intl directly in components; scripts/check-digits.mjs fails the build if you do.
 */
import { intlLocaleOf, type Language } from './registry';
import { getLanguage } from './state';

/** Code points of the Arabic-Indic (U+0660) and Extended Arabic-Indic (U+06F0) zero digits, and Arabic separators. */
const ARABIC_ZERO = 0x0660,
  EXTENDED_ZERO = 0x06f0,
  ARABIC_DECIMAL = 0x066b,
  ARABIC_THOUSANDS = 0x066c;

/** Converts Arabic-Indic and Extended Arabic-Indic digits (and Arabic decimal/thousands marks) to 0-9 . , */
export function toLatinDigits(value: string): string {
  // [^ -~] = any character outside printable ASCII; only those can be non-Western digits.
  return value.replace(/[^ -~]/gu, (character) => {
    const code = character.codePointAt(0)!;
    if (code >= ARABIC_ZERO && code <= ARABIC_ZERO + 9) return String(code - ARABIC_ZERO);
    if (code >= EXTENDED_ZERO && code <= EXTENDED_ZERO + 9) return String(code - EXTENDED_ZERO);
    if (code === ARABIC_DECIMAL) return '.';
    if (code === ARABIC_THOUSANDS) return ',';
    return character;
  });
}

/** Parses a number typed or stored with any digit system; returns NaN when it is not a number. */
export function parseLocalizedNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  const text = toLatinDigits(String(value ?? ''))
    .replace(/[\s,]/g, '')
    .trim();
  return text === '' ? Number.NaN : Number(text);
}

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function numberFormat(language: Language, options: Intl.NumberFormatOptions) {
  const key = `n|${language}|${JSON.stringify(options)}`;
  let format = cache.get(key) as Intl.NumberFormat | undefined;
  if (!format) {
    format = new Intl.NumberFormat(intlLocaleOf(language), { numberingSystem: 'latn', ...options });
    cache.set(key, format);
  }
  return format;
}
function dateFormat(language: Language, options: Intl.DateTimeFormatOptions) {
  const key = `d|${language}|${JSON.stringify(options)}`;
  let format = cache.get(key) as Intl.DateTimeFormat | undefined;
  if (!format) {
    format = new Intl.DateTimeFormat(intlLocaleOf(language), { numberingSystem: 'latn', timeZone: 'Asia/Damascus', ...options });
    cache.set(key, format);
  }
  return format;
}

export function formatNumber(
  value: number | string,
  options: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {},
  language: Language = getLanguage(),
): string {
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return '—';
  return numberFormat(language, { maximumFractionDigits: options.maximumFractionDigits ?? 2, minimumFractionDigits: options.minimumFractionDigits }).format(
    number,
  );
}

/** 80 → "80%". Takes a percentage (0-100), not a ratio. */
export function formatPercent(value: number | string, language: Language = getLanguage(), maximumFractionDigits = 0): string {
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return '—';
  return numberFormat(language, { style: 'percent', maximumFractionDigits }).format(number / 100);
}

/**
 * Narrow symbols we trust. Intl's `narrowSymbol` still gives "US$" for USD in Arabic, and "£" for SYP (which reads
 * as sterling); so a currency missing here keeps its standard symbol (SYP → "SYP" / "ل.س.").
 */
const NARROW_SYMBOL: Record<string, string> = { USD: '$', EUR: '€', TRY: '₺' };
/** LRM, RLM and ALM: Intl adds them in Arabic. Each amount is isolated on its own (<bdi>), so they are not needed. */
const BIDI_MARKS = /[‎‏؜]/gu;
/** Compact notation starts here: below it, amounts are always shown in full ("3,323 $", never "3 ألف $"). */
export const COMPACT_FROM = 1_000_000;

/**
 * The one money formatter: currency style, the app locale with Western digits, a narrow symbol, no decimals
 * ("$3,323" / "3,323 $"). `compact` is only for tight spaces such as KPI cards, and only applies from 1,000,000 up
 * ("$1.24M" / "1.24 مليون $"); show the full value beside it (title or note). Render every amount in its own
 * isolate (<Money> / <bdi>, or isolate() inside a sentence); never wrap a range with Arabic words in one LTR element.
 */
export function formatMoney(amount: number | string, currency: string, options: { compact?: boolean } = {}, language: Language = getLanguage()): string {
  const number = parseLocalizedNumber(amount);
  if (!Number.isFinite(number)) return '—';
  const code = (currency || 'USD').toUpperCase();
  const narrow = NARROW_SYMBOL[code];
  const compact = options.compact && Math.abs(number) >= COMPACT_FROM;
  try {
    const format = numberFormat(language, {
      style: 'currency',
      currency: code,
      currencyDisplay: narrow ? 'narrowSymbol' : 'symbol',
      ...(compact ? { notation: 'compact', maximumSignificantDigits: 3 } : { maximumFractionDigits: 0, minimumFractionDigits: 0 }),
    });
    return format
      .formatToParts(number)
      .map((part) => (part.type === 'currency' && narrow ? narrow : part.value))
      .join('')
      .replace(BIDI_MARKS, '')
      .trim();
  } catch {
    return `${formatNumber(number, { maximumFractionDigits: 0 }, language)} ${code}`;
  }
}

/**
 * A range as its two ends, formatted separately so each can be isolated on its own, with "–" between them in the
 * page direction (see <MoneyRange>). Intl's formatRange is not used: it returns one string with the symbol shared
 * ("$3,323–4,660"), which cannot be isolated per amount.
 */
export function formatMoneyRange(
  low: number | string,
  high: number | string,
  currency: string,
  options: { compact?: boolean } = {},
  language: Language = getLanguage(),
): [string, string] {
  return [formatMoney(low, currency, options, language), formatMoney(high, currency, options, language)];
}

const toDate = (value: unknown) => (value instanceof Date ? value : new Date(String(value)));

/** Dates are shown in Aleppo time (Asia/Damascus) on server and client alike, so SSR and hydration agree. */
export function formatDate(value: unknown, language: Language = getLanguage()): string {
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

export function formatDateTime(value: unknown, language: Language = getLanguage()): string {
  const date = toDate(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : dateFormat(language, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

/** Unicode isolates FSI (U+2068) and PDI (U+2069): the plain-text equivalent of <bdi>, for numbers inside strings. */
const FSI = String.fromCodePoint(0x2068),
  PDI = String.fromCodePoint(0x2069);
export const isolate = (text: string) => FSI + text + PDI;

/*
 * Calendar dates (YYYY-MM-DD, no time): the date picker's formats. Days are built with Date.UTC and formatted in UTC,
 * so a stored day is shown, and saved, as that same day in every time zone (never the day before).
 */
const utcFormat = (language: Language, options: Intl.DateTimeFormatOptions) => {
  const key = `u|${language}|${JSON.stringify(options)}`;
  let format = cache.get(key) as Intl.DateTimeFormat | undefined;
  if (!format) {
    format = new Intl.DateTimeFormat(intlLocaleOf(language), { numberingSystem: 'latn', timeZone: 'UTC', ...options });
    cache.set(key, format);
  }
  return format;
};
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A YYYY-MM-DD string as a UTC Date, or null if it is not a real calendar day (2026-02-30 is rejected). */
export function parseIsoDay(value: string): Date | null {
  const match = ISO_DAY.exec(toLatinDigits(value).trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

/** A UTC Date (or year, 0-based month, day) as YYYY-MM-DD. */
export function isoDay(date: Date): string {
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** Today in Aleppo time, as YYYY-MM-DD (the zone formatDate shows dates in). */
export function todayIsoDay(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn' })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** "5 ديسمبر 2026" / "5 Dec 2026". */
export function formatIsoDay(value: string, language: Language = getLanguage()): string {
  const date = parseIsoDay(value);
  return date ? utcFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(date) : '';
}

/** "السبت، 5 ديسمبر 2026" / "Saturday, 5 December 2026": the spoken name of a calendar cell. */
export function formatIsoDayLong(date: Date, language: Language = getLanguage()): string {
  return utcFormat(language, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(date);
}

/** "ديسمبر 2026" / "December 2026". */
export function formatMonthYear(year: number, month: number, language: Language = getLanguage()): string {
  return utcFormat(language, { year: 'numeric', month: 'long' }).format(new Date(Date.UTC(year, month, 1)));
}

/** The year alone, in Western digits. */
export function formatYear(year: number, language: Language = getLanguage()): string {
  return utcFormat(language, { year: 'numeric' }).format(new Date(Date.UTC(year, 0, 1)));
}

/** Month names, January first. */
export function monthNames(language: Language = getLanguage(), width: 'short' | 'long' = 'short'): string[] {
  return Array.from({ length: 12 }, (_, month) => utcFormat(language, { month: width }).format(new Date(Date.UTC(2026, month, 1))));
}

/** Weekday names indexed by Date.getUTCDay() (0 = Sunday): narrow in Arabic, short in English, and long for labels. */
export function weekdayNames(language: Language = getLanguage()): { short: string[]; long: string[] } {
  const day = (index: number) => new Date(Date.UTC(2026, 1, 1 + index)); // 1 Feb 2026 is a Sunday
  return {
    short: Array.from({ length: 7 }, (_, index) => utcFormat(language, { weekday: language === 'ar' ? 'narrow' : 'short' }).format(day(index))),
    long: Array.from({ length: 7 }, (_, index) => utcFormat(language, { weekday: 'long' }).format(day(index))),
  };
}

/** First day of the week for the language's locale (0 = Sunday … 6 = Saturday): Saturday for Arabic, Monday for en-GB. */
export function firstDayOfWeek(language: Language = getLanguage()): number {
  try {
    const locale = new Intl.Locale(intlLocaleOf(language)) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    if (info?.firstDay) return info.firstDay % 7;
  } catch {
    /* older engines: fall through */
  }
  return language === 'ar' ? 6 : 1;
}
