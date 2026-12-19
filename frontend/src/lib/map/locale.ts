/**
 * Map data in the interface language. UI copy lives in src/i18n/messages; this module only maps data:
 * feature names (from their own name tags), OSM tag keys and values (codes looked up under osm.*), and search.
 * Names are never machine-translated: English shows name:en (or a curated spelling), otherwise the original.
 */
import { arabicNames, englishNames } from './locale-names';
import { getLanguage } from '@/i18n/state';
import { t, translate, dataLabel, hasMessage } from '@/i18n/translate';
import { toLatinDigits } from '@/i18n/format';
import type { Language } from '@/i18n/registry';

export type { Language };
const arabic = /[\u0621-\u064A\u066E-\u06D3]/;

/** Display name: the record's own field for the language, then a curated spelling, then the original name. */
export function featureName(tags: Record<string, unknown>, language: Language = getLanguage(), fallbackKey = 'building'): string {
  const value = (key: string) => toLatinDigits(String(tags[key] || '').trim());
  const own = language === 'ar' ? value('name:ar') || value('name:ar1') : value('name:en');
  if (own) return own;
  const source = value('name') || value('name:ar') || value('name:ar1') || value('name:en');
  if (!source) return dataLabel('osm.value', value('amenity') || value('historic') || value('building') || fallbackKey, language);
  if (language === 'ar') return arabic.test(source) ? source : arabicNames.get(source.toLowerCase()) || source;
  return arabic.test(source) ? englishNames.get(source) || source : source;
}

const NAME_KEY = /^(?:alt_)?name(?::|$)/;

export function tagKey(key: string, language: Language = getLanguage()): string {
  if (hasMessage(`osm.key.${key}`)) return dataLabel('osm.key', key, language);
  if (NAME_KEY.test(key)) {
    const code = key.split(':')[1]?.replace(/\d/g, '');
    const kind = translate(language, key.startsWith('alt') ? 'osm.name.alternative' : 'osm.name.primary');
    return code ? translate(language, 'osm.name.inLanguage', { kind, language: dataLabel('osm.language', code, language) }) : kind;
  }
  return key;
}

export function tagValue(key: string, value: string, tags: Record<string, unknown>, language: Language = getLanguage()): string {
  if (NAME_KEY.test(key) || key === 'wikipedia') return featureName(tags, language);
  if (key === 'wikimedia_commons') return translate(language, 'osm.link.image');
  if (/website|url|facebook|instagram/.test(key)) return translate(language, 'osm.link.external');
  if (key === 'is_in') return dataLabel('osm.value', 'Syria', language);
  if (key === 'description' && value.startsWith('Nov2018: ESRI')) {
    if (language === 'en') return toLatinDigits(value);
    return translate(
      language,
      value.includes('almost completely gone') ? 'osm.archive.gone' : value.includes('disfunct') ? 'osm.archive.disused' : 'osm.archive.severe',
    );
  }
  return dataLabel('osm.value', toLatinDigits(value), language);
}

export function matchesFeatureQuery(tags: Record<string, unknown>, query: string, id = '') {
  const normalize = (v: string) =>
    toLatinDigits(v)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u064B-\u065F\u0640]/g, '');
  const needle = normalize(query);
  const category = String(tags.amenity || tags.historic || '');
  return [id, ...Object.values(tags).map(String), featureName(tags, 'ar'), featureName(tags, 'en'), category && dataLabel('osm.value', category, 'en')].some(
    (value) => normalize(String(value)).includes(needle),
  );
}

/** Turns a technical loading error (file, HTTP status) into a sentence with a next step. The detail stays visible. */
export function localizeError(value: string, language: Language = getLanguage()): string {
  if (/Graphics context lost/i.test(value)) return translate(language, 'scene.error.contextLost');
  const file = value.match(/[\w./-]+\.(?:json|bin|glb)/)?.[0],
    status = value.match(/HTTP\s*\d{3}/)?.[0];
  const detail = [file, status].filter(Boolean).join(' · ') || value;
  const size = value.match(/Generate the (\d+) m model/)?.[1];
  return size ? translate(language, 'scene.error.loadGenerate', { detail, size: Number(size) }) : translate(language, 'scene.error.loadCheck', { detail });
}

/** Metres with Western digits in the current language, e.g. "12.5 م" / "12.5 m". */
export const metres = (value: number) => t('common.unit.metres', { value });
