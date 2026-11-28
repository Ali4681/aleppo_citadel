/**
 * The only list of supported languages. Everything (server, client, map engine, gate script) reads it.
 * Arabic is the source and default language; English must carry every key Arabic has (npm run i18n:check).
 */
import registry from './locales.json';

export type Language = 'ar' | 'en';
export type Direction = 'rtl' | 'ltr';

export const LANGUAGES = registry.locales.map((locale) => locale.code) as Language[];
export const SOURCE_LANGUAGE = registry.source as Language;
export const DEFAULT_LANGUAGE = registry.default as Language;
/** Read by the server to render the right language with no flash; also mirrored to localStorage. */
export const LANGUAGE_COOKIE = registry.cookie;
export const LANGUAGE_STORAGE_KEY = 'locale';

const byCode = new Map(registry.locales.map((locale) => [locale.code, locale]));

export const isLanguage = (value: unknown): value is Language => typeof value === 'string' && byCode.has(value);
export const toLanguage = (value: unknown): Language => (isLanguage(value) ? value : DEFAULT_LANGUAGE);
export const directionOf = (language: Language): Direction => byCode.get(language)!.dir as Direction;
export const endonymOf = (language: Language): string => byCode.get(language)!.endonym;
/** Intl locale with Latin digits forced (`-u-nu-latn`), so Arabic never renders Arabic-Indic digits. */
export const intlLocaleOf = (language: Language): string => byCode.get(language)!.intl;
