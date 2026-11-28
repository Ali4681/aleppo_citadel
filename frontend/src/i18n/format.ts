/**
 * The only place numbers, money and dates are formatted. Every locale uses Western digits (0-9),
 * Arabic included: the Intl locales in locales.json carry `-u-nu-latn`, and input text is normalised first.
 * Never call toLocaleString() / Intl directly in components; scripts/check-digits.mjs fails the build if you do.
 */
import { intlLocaleOf, type Language } from './registry';
import { getLanguage } from './state';

/** Code points of the Arabic-Indic (U+0660) and Extended Arabic-Indic (U+06F0) zero digits, and Arabic separators. */
const ARABIC_ZERO = 0x0660, EXTENDED_ZERO = 0x06f0, ARABIC_DECIMAL = 0x066b, ARABIC_THOUSANDS = 0x066c;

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
  const text = toLatinDigits(String(value ?? '')).replace(/[\s,]/g, '').trim();
  return text === '' ? Number.NaN : Number(text);
}

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function numberFormat(language: Language, options: Intl.NumberFormatOptions) {
  const key = `n|${language}|${JSON.stringify(options)}`;
  let format = cache.get(key) as Intl.NumberFormat | undefined;
  if (!format) { format = new Intl.NumberFormat(intlLocaleOf(language), { numberingSystem: 'latn', ...options }); cache.set(key, format); }
  return format;
}
function dateFormat(language: Language, options: Intl.DateTimeFormatOptions) {
  const key = `d|${language}|${JSON.stringify(options)}`;
  let format = cache.get(key) as Intl.DateTimeFormat | undefined;
  if (!format) { format = new Intl.DateTimeFormat(intlLocaleOf(language), { numberingSystem: 'latn', timeZone: 'Asia/Damascus', ...options }); cache.set(key, format); }
  return format;
}

export function formatNumber(value: number | string, options: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {}, language: Language = getLanguage()): string {
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return '—';
  return numberFormat(language, { maximumFractionDigits: options.maximumFractionDigits ?? 2, minimumFractionDigits: options.minimumFractionDigits }).format(number);
}

/** 80 → "80%". Takes a percentage (0-100), not a ratio. */
export function formatPercent(value: number | string, language: Language = getLanguage(), maximumFractionDigits = 0): string {
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return '—';
  return numberFormat(language, { style: 'percent', maximumFractionDigits }).format(number / 100);
}

export function formatCurrency(amount: number | string, currency: string, language: Language = getLanguage()): string {
  const number = parseLocalizedNumber(amount);
  if (!Number.isFinite(number)) return '—';
  try { return numberFormat(language, { style: 'currency', currency, maximumFractionDigits: 2 }).format(number); }
  catch { return `${formatNumber(number, {}, language)} ${currency}`; }
}

const toDate = (value: unknown) => (value instanceof Date ? value : new Date(String(value)));

/** Dates are shown in Aleppo time (Asia/Damascus) on server and client alike, so SSR and hydration agree. */
export function formatDate(value: unknown, language: Language = getLanguage()): string {
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

export function formatDateTime(value: unknown, language: Language = getLanguage()): string {
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat(language, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

/** Unicode isolates FSI (U+2068) and PDI (U+2069): the plain-text equivalent of <bdi>, for numbers inside strings. */
const FSI = String.fromCodePoint(0x2068), PDI = String.fromCodePoint(0x2069);
export const isolate = (text: string) => FSI + text + PDI;
