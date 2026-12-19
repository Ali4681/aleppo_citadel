/**
 * The one string lookup for the whole app (React and the imperative map code).
 * Messages are whole sentences with named {placeholders}; plural messages are objects keyed by CLDR category.
 * Number arguments are formatted with Western digits and wrapped in bidi isolates, so "80%" never flips in Arabic.
 *
 * Missing keys: in development they render as ⟦missing:key⟧ and log an error; in production they fall back to
 * the Arabic source pack and log a warning. Never add a literal fallback at the call site.
 */
import ar from './messages/ar.json';
import en from './messages/en.json';
import { SOURCE_LANGUAGE, intlLocaleOf, type Language } from './registry';
import { getLanguage } from './state';
import { formatNumber, isolate } from './format';

type Plural = { other: string } & Partial<Record<'zero' | 'one' | 'two' | 'few' | 'many', string>>;
type Message = string | Plural;
type Paths<T> = { [K in keyof T & string]: T[K] extends string ? K : T[K] extends { other: string } ? K : `${K}.${Paths<T[K]>}` }[keyof T & string];

/** Every key in the Arabic source pack. A typo or a removed key is a type error. */
export type MessageKey = Paths<typeof ar>;
export type MessageParams = Record<string, string | number>;

const isPlural = (value: unknown): value is Plural => typeof value === 'object' && value !== null && 'other' in value;

function flatten(pack: object, prefix = '', into = new Map<string, Message>()) {
  for (const [key, value] of Object.entries(pack)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string' || isPlural(value)) into.set(path, value as Message);
    else flatten(value as object, path, into);
  }
  return into;
}

const packs: Record<Language, Map<string, Message>> = { ar: flatten(ar), en: flatten(en) };
const production = process.env.NODE_ENV === 'production';
const reported = new Set<string>();

function report(key: string, language: Language) {
  const id = `${language}:${key}`;
  if (reported.has(id)) return;
  reported.add(id);
  if (production) console.warn(`[i18n] missing "${key}" in ${language}; using ${SOURCE_LANGUAGE}`);
  else console.error(`[i18n] missing "${key}" in ${language}`);
}

function resolve(key: string, language: Language): Message | undefined {
  const message = packs[language].get(key);
  if (message !== undefined) return message;
  report(key, language);
  return production ? packs[SOURCE_LANGUAGE].get(key) : undefined;
}

const pluralRules = new Map<Language, Intl.PluralRules>();
function pick(message: Plural, count: number, language: Language) {
  let rules = pluralRules.get(language);
  if (!rules) {
    rules = new Intl.PluralRules(intlLocaleOf(language));
    pluralRules.set(language, rules);
  }
  return message[rules.select(count) as keyof Plural] ?? message.other;
}

function interpolate(text: string, params: MessageParams | undefined, language: Language) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined) return whole;
    return typeof value === 'number' ? isolate(formatNumber(value, { maximumFractionDigits: 2 }, language)) : value;
  });
}

/** Translate in an explicit language (React components pass the language from useI18n). */
export function translate(language: Language, key: MessageKey, params?: MessageParams): string {
  const message = resolve(key, language);
  if (message === undefined) return `⟦missing:${key}⟧`;
  const text = isPlural(message) ? pick(message, Number(params?.count ?? 0), language) : message;
  return interpolate(text, params, language);
}

/** Translate in the current browser language. For imperative (non-React) code only. */
export const t = (key: MessageKey, params?: MessageParams) => translate(getLanguage(), key, params);

/** True when a data-driven label (an OSM tag, an enum code) has a message. Used before falling back to the raw code. */
export const hasMessage = (key: string) => packs[SOURCE_LANGUAGE].has(key);

/** Label for a data code under a namespace, e.g. label('osm.value', 'mosque'); the raw code when none exists. */
export function dataLabel(namespace: string, code: string, language: Language = getLanguage()): string {
  const key = `${namespace}.${code}`;
  return hasMessage(key) ? translate(language, key as MessageKey) : code;
}
