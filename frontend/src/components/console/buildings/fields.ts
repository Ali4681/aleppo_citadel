/**
 * Building record fields, grouped into the accordion sections of the detail panel and edit form (DESIGN.md §11).
 * The save payload matches the existing console's PATCH /assets/buildings/:id exactly (details, damage, cost,
 * displayColor and editor note), so the backend contract does not change.
 */
import type { MessageKey } from '@/i18n/translate';
import { parseLocalizedNumber, toLatinDigits } from '@/i18n/format';

export type Building = Record<string, unknown> & {
  id: string;
  name?: string | null;
  nameAr?: string | null;
  externalId?: string | null;
  use?: string;
  status?: string;
  condition?: string;
  district?: string | null;
  damagePercent?: number | string | null;
  repairCost?: number | string | null;
  costCurrency?: string | null;
  updatedAt?: string;
  createdAt?: string;
  deletedAt?: string | null;
  displayColor?: string | null;
  editorNote?: string | null;
  minLongitude?: string | number | null;
  maxLongitude?: string | number | null;
  minLatitude?: string | number | null;
  maxLatitude?: string | number | null;
  properties?: Record<string, unknown> | null;
  footprintAreaSqm?: string | number | null;
  levels?: number | null;
};

export type FieldType = 'text' | 'number' | 'date' | 'select' | 'textarea' | 'boolean';
export type BuildingField = {
  key: string;
  label: MessageKey;
  type: FieldType;
  options?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  ltr?: boolean;
  wide?: boolean;
};
export type SectionId = 'identity' | 'location' | 'condition' | 'heritage' | 'cost' | 'sources' | 'history';

export const STATUSES = ['UNKNOWN', 'ACTIVE', 'PLANNED', 'INACTIVE', 'UNDER_MAINTENANCE', 'DAMAGED', 'DESTROYED', 'DECOMMISSIONED'];
export const CONDITIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'CRITICAL', 'UNKNOWN'];
export const USES = [
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'RELIGIOUS',
  'EDUCATIONAL',
  'HEALTHCARE',
  'INDUSTRIAL',
  'GOVERNMENT',
  'CULTURAL',
  'STORAGE',
  'OTHER',
];
export const MATERIALS = ['STONE', 'LIMESTONE', 'BASALT', 'BRICK', 'CONCRETE', 'REINFORCED_CONCRETE', 'STEEL', 'MUD_BRICK', 'MIXED', 'OTHER', 'UNKNOWN'];
export const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'];

export const SECTIONS: { id: SectionId; label: MessageKey }[] = [
  { id: 'identity', label: 'console.building.section.identity' },
  { id: 'location', label: 'console.building.section.location' },
  { id: 'condition', label: 'console.building.section.condition' },
  { id: 'heritage', label: 'console.building.section.heritage' },
  { id: 'cost', label: 'console.building.section.cost' },
  { id: 'sources', label: 'console.building.section.sources' },
  { id: 'history', label: 'console.building.section.history' },
];

export const FIELDS: Record<Exclude<SectionId, 'history'>, BuildingField[]> = {
  identity: [
    { key: 'nameAr', label: 'admin.field.buildingNameAr', type: 'text' },
    { key: 'name', label: 'admin.field.nameEn', type: 'text' },
    { key: 'use', label: 'admin.field.use', type: 'select', options: USES },
    { key: 'editorNote', label: 'map.info.editorNote', type: 'textarea', wide: true },
  ],
  location: [
    { key: 'district', label: 'admin.field.district', type: 'text' },
    { key: 'address', label: 'admin.field.address', type: 'text' },
    { key: 'footprintAreaSqm', label: 'admin.field.footprintArea', type: 'number', min: 0, ltr: true },
  ],
  condition: [
    { key: 'status', label: 'admin.field.status', type: 'select', options: STATUSES },
    { key: 'condition', label: 'admin.field.structuralCondition', type: 'select', options: CONDITIONS },
    { key: 'damagePercent', label: 'map.info.damage', type: 'number', min: 0, max: 100, integer: true, ltr: true },
    { key: 'inspectionDate', label: 'admin.field.lastInspection', type: 'date', ltr: true },
    { key: 'nextInspectionDate', label: 'admin.field.nextInspection', type: 'date', ltr: true },
    { key: 'damageNotes', label: 'admin.field.damageNotes', type: 'textarea', wide: true },
  ],
  heritage: [
    { key: 'heritageProtected', label: 'admin.field.heritageProtected', type: 'boolean' },
    { key: 'constructionYear', label: 'admin.field.constructionYear', type: 'number', min: 0, max: 2100, integer: true, ltr: true },
    { key: 'material', label: 'admin.field.buildingMaterial', type: 'select', options: MATERIALS },
    { key: 'levels', label: 'admin.field.levels', type: 'number', min: 0, integer: true, ltr: true },
    { key: 'heightMeters', label: 'admin.field.heightMeters', type: 'number', min: 0, ltr: true },
    { key: 'heritageNotes', label: 'access.field.heritageNotes', type: 'textarea', wide: true },
  ],
  cost: [
    { key: 'repairCost', label: 'admin.damage.amount', type: 'number', min: 0, ltr: true },
    { key: 'costCurrency', label: 'admin.damage.currency', type: 'select', options: CURRENCIES },
  ],
  sources: [
    { key: 'source', label: 'admin.field.source', type: 'text', wide: true },
    { key: 'externalId', label: 'admin.field.externalId', type: 'text', ltr: true },
  ],
};

export const ALL_FIELDS = Object.values(FIELDS).flat();
export const fieldLabel = (key: string): MessageKey | null =>
  ALL_FIELDS.find((field) => field.key === key)?.label ?? (key === 'displayColor' ? 'admin.building.color' : null);

/** Form values are strings; dates trimmed to YYYY-MM-DD, digits normalised to 0-9. */
export function toValues(building: Building): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of ALL_FIELDS) {
    const value = building[field.key];
    values[field.key] =
      value == null
        ? ''
        : field.type === 'date'
          ? String(value).slice(0, 10)
          : field.type === 'boolean'
            ? String(value === true)
            : toLatinDigits(String(value));
  }
  if (!values.costCurrency) values.costCurrency = 'USD';
  values.displayColor = /^#[0-9a-f]{6}$/i.test(String(building.displayColor || '')) ? String(building.displayColor) : '';
  return values;
}

/** Validation on blur: a message key for the field's current value, or null when it is valid (or empty). */
export function validate(field: BuildingField, raw: string): { key: MessageKey; params?: Record<string, number> } | null {
  const value = toLatinDigits(raw).trim();
  if (field.type !== 'number' || value === '') return null;
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return { key: 'console.validation.number' };
  if (field.integer && !Number.isInteger(number)) return { key: 'console.validation.integer' };
  if (field.min != null && field.max != null && (number < field.min || number > field.max))
    return { key: 'console.validation.range', params: { min: field.min, max: field.max } };
  if (field.min != null && number < field.min) return { key: 'console.validation.min', params: { min: field.min } };
  return null;
}

/** The same payload the existing console sends: empty text and numbers become null; selects are sent only when set. */
export function toPayload(values: Record<string, string>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of ALL_FIELDS) {
    if (field.key === 'damagePercent' || field.key === 'repairCost' || field.key === 'costCurrency') continue;
    const raw = toLatinDigits(values[field.key] ?? '').trim();
    if (field.type === 'boolean') payload[field.key] = raw === 'true';
    else if (field.type === 'select') {
      if (raw) payload[field.key] = raw;
    } else if (field.type === 'number') payload[field.key] = raw === '' ? null : parseLocalizedNumber(raw);
    else payload[field.key] = raw === '' ? null : raw;
  }
  payload.displayColor = values.displayColor || null;
  const percent = toLatinDigits(values.damagePercent ?? '').trim(),
    cost = toLatinDigits(values.repairCost ?? '').trim();
  payload.damagePercent = percent === '' ? null : Math.round(parseLocalizedNumber(percent));
  payload.repairCost = cost === '' ? null : parseLocalizedNumber(cost);
  payload.costCurrency = cost === '' ? null : values.costCurrency || 'USD';
  return payload;
}

/** Centre of the footprint's bounding box (WGS84), or null when the record has no bounds. */
export function centroid(building: Building): [number, number] | null {
  const values = [building.minLongitude, building.maxLongitude, building.minLatitude, building.maxLatitude].map((value) => Number(value));
  if (values.some((value) => !Number.isFinite(value))) return null;
  return [(values[0] + values[1]) / 2, (values[2] + values[3]) / 2];
}

export const recordTitle = (building: Building, language: string, unnamed: string) =>
  toLatinDigits(String((language === 'en' ? building.name || building.nameAr : building.nameAr || building.name) || unnamed));

/** Fields each permission may change (the API checks the same: backend COST_FIELDS / HERITAGE_FIELDS). */
export const COST_FIELDS = ['repairCost', 'costCurrency'];
export const HERITAGE_FIELDS = ['heritageProtected', 'constructionYear', 'material', 'heritageNotes'];
/** The building fields this person may edit: every field with buildings.edit, else the cost and/or heritage fields. */
export function editableFields(can: (permission: 'buildings.edit' | 'costs.edit' | 'heritage.edit') => boolean): Set<string> | 'all' {
  if (can('buildings.edit')) return 'all';
  return new Set([...(can('costs.edit') ? COST_FIELDS : []), ...(can('heritage.edit') ? HERITAGE_FIELDS : [])]);
}
