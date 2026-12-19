/**
 * The one money formatter of the field app (the dashboard's twin: frontend/src/i18n/format.ts formatMoney).
 * Intl currency style in the app language with Western digits ("ar-u-nu-latn"), a narrow symbol, no decimals:
 * "3,323 $" / "$3,323". Compact ("1.24 مليون $" / "$1.24M") only on request and only from 1,000,000 up.
 *
 * React Native has no <bdi>, so each amount is wrapped in Unicode isolates (FSI … PDI): the symbol and digits never
 * flip, and a range's "–" stays plain text in the page direction. If the engine's Intl cannot format currency, the
 * amount is built by hand in the same shape.
 */
import { formatNumber, toLatinDigits, type Language } from './i18n';

const LOCALE: Record<Language, string> = { ar: 'ar-u-nu-latn', en: 'en-GB-u-nu-latn' };
/** Intl's narrowSymbol gives "US$" for USD in Arabic and "£" for SYP; these are the symbols we trust. */
const NARROW_SYMBOL: Record<string, string> = { USD: '$', EUR: '€', TRY: '₺' };
const FALLBACK_SYMBOL: Record<string, Record<Language, string>> = { SYP: { en: 'SYP', ar: 'ل.س.' } };
const BIDI_MARKS = /[‎‏؜]/g;
const FSI = '⁨',
  PDI = '⁩';
const NBSP = ' ';
export const COMPACT_FROM = 1_000_000;

const cache = new Map<string, Intl.NumberFormat | null>();
function intl(language: Language, currency: string, compact: boolean): Intl.NumberFormat | null {
  const key = `${language}|${currency}|${compact}`;
  if (!cache.has(key)) {
    try {
      cache.set(
        key,
        new Intl.NumberFormat(LOCALE[language], {
          style: 'currency',
          currency,
          currencyDisplay: NARROW_SYMBOL[currency] ? 'narrowSymbol' : 'symbol',
          numberingSystem: 'latn',
          ...(compact ? { notation: 'compact', maximumSignificantDigits: 3 } : { maximumFractionDigits: 0, minimumFractionDigits: 0 }),
        }),
      );
    } catch {
      cache.set(key, null);
    }
  }
  return cache.get(key) ?? null;
}

/** Without Intl: the same shape by hand (symbol before the number in English, after it in Arabic). */
function byHand(value: number, currency: string, language: Language, compact: boolean) {
  const symbol = NARROW_SYMBOL[currency] ?? FALLBACK_SYMBOL[currency]?.[language] ?? currency;
  const abs = Math.abs(value);
  const scaled = (divisor: number, en: string, ar: string) =>
    `${formatNumber(value / divisor, 2).replace(/\.?0+$/, '')}${language === 'en' ? en : `${NBSP}${ar}`}`;
  const number =
    compact && abs >= 1e9 ? scaled(1e9, 'bn', 'مليار') : compact && abs >= COMPACT_FROM ? scaled(1e6, 'm', 'مليون') : formatNumber(Math.round(value));
  return language === 'en' && symbol.length === 1 ? `${symbol}${number}` : language === 'en' ? `${symbol}${NBSP}${number}` : `${number}${NBSP}${symbol}`;
}

/** One amount, as plain text (no isolates): for places that isolate it themselves. */
export function formatMoneyText(value: number, currency: string, language: Language, options: { compact?: boolean } = {}): string {
  if (!Number.isFinite(value)) return '—';
  const code = (currency || 'USD').toUpperCase();
  const compact = Boolean(options.compact) && Math.abs(value) >= COMPACT_FROM;
  const format = intl(language, code, compact);
  if (!format || typeof format.formatToParts !== 'function') return byHand(value, code, language, compact);
  try {
    const narrow = NARROW_SYMBOL[code];
    return toLatinDigits(
      format
        .formatToParts(value)
        .map((part) => (part.type === 'currency' && narrow ? narrow : part.value))
        .join('')
        .replace(BIDI_MARKS, '')
        .trim(),
    );
  } catch {
    return byHand(value, code, language, compact);
  }
}

/** One amount in its own isolate, ready to drop into any text (a sentence, a label). */
export const formatMoney = (value: number, currency: string, language: Language, options: { compact?: boolean } = {}) =>
  `${FSI}${formatMoneyText(value, currency, language, options)}${PDI}`;

/** "3,323 $ – 4,660 $" / "$3,323 – $4,660": each end isolated; the dash follows the page direction. */
export const formatMoneyRange = (low: number, high: number, currency: string, language: Language, options: { compact?: boolean } = {}) =>
  `${formatMoney(low, currency, language, options)} – ${formatMoney(high, currency, language, options)}`;
