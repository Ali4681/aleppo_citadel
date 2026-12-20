/**
 * Record model for the admin console: field definitions, the sections of each form, labels and small formatters
 * shared by the tables, the form and the change log.
 */
import type { MessageKey, MessageParams } from '@/i18n/translate';
import { dataLabel } from '@/i18n/translate';
import { toLatinDigits } from '@/i18n/format';
import type { Asset, EditableKind, Kind, Section } from './api';
import type { ViewerIconName } from '@/lib/map/viewer-icons';
import type { Tone } from '../console/ui';

export type Translate = (key: MessageKey, params?: MessageParams) => string;
export type FieldType = 'text' | 'number' | 'date' | 'select' | 'textarea';
export type Field = {
  key: string;
  label: MessageKey;
  type: FieldType;
  options?: string[];
  required?: boolean;
  help?: MessageKey;
  min?: number;
  max?: number;
  integer?: boolean;
  wide?: boolean;
};
export type FormSectionId = 'identity' | 'location' | 'condition' | 'heritage' | 'cost' | 'details' | 'sources';
export type FormSection = { id: FormSectionId; fields: string[] };

export const STATUSES = ['UNKNOWN', 'ACTIVE', 'PLANNED', 'INACTIVE', 'UNDER_MAINTENANCE', 'DAMAGED', 'DESTROYED', 'DECOMMISSIONED'];
export const CONDITIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'CRITICAL', 'UNKNOWN'];
export const BOOLEAN_FIELDS = ['heritageProtected', 'oneWay', 'lit'];
export const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'];

const f = (key: string, label: MessageKey, type: FieldType = 'text', extra: Partial<Field> = {}): Field => ({ key, label, type, ...extra });

export const FIELDS: Record<EditableKind, Field[]> = {
  buildings: [
    f('nameAr', 'admin.field.buildingNameAr'),
    f('name', 'admin.field.nameEn'),
    f('use', 'admin.field.use', 'select', {
      required: true,
      options: ['RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'RELIGIOUS', 'EDUCATIONAL', 'HEALTHCARE', 'INDUSTRIAL', 'GOVERNMENT', 'CULTURAL', 'STORAGE', 'OTHER'],
    }),
    f('externalId', 'admin.field.externalId', 'text', { help: 'admin.help.externalId' }),
    f('district', 'admin.field.district'),
    f('address', 'admin.field.address'),
    f('status', 'admin.field.status', 'select', { options: STATUSES }),
    f('condition', 'admin.field.structuralCondition', 'select', { options: CONDITIONS }),
    f('damagePercent', 'map.info.damage', 'number', { min: 0, max: 100, integer: true }),
    f('damageNotes', 'admin.field.damageNotes', 'textarea', { wide: true }),
    f('inspectionDate', 'admin.field.lastInspection', 'date'),
    f('nextInspectionDate', 'admin.field.nextInspection', 'date'),
    f('heritageProtected', 'admin.field.heritageProtected', 'select', { options: ['false', 'true'] }),
    f('material', 'admin.field.buildingMaterial', 'select', {
      options: ['STONE', 'LIMESTONE', 'BASALT', 'BRICK', 'CONCRETE', 'REINFORCED_CONCRETE', 'STEEL', 'MUD_BRICK', 'MIXED', 'OTHER', 'UNKNOWN'],
    }),
    f('constructionYear', 'admin.field.constructionYear', 'number', { min: 0, max: 2100, integer: true }),
    f('levels', 'admin.field.levels', 'number', { min: 0, max: 200, integer: true }),
    f('heightMeters', 'admin.field.heightMeters', 'number', { min: 0, max: 1000 }),
    f('footprintAreaSqm', 'admin.field.footprintArea', 'number', { min: 0 }),
    f('repairCost', 'admin.damage.amount', 'number', { min: 0 }),
    f('costCurrency', 'admin.damage.currency', 'select', { options: CURRENCIES }),
    f('source', 'admin.field.source', 'text', { wide: true }),
  ],
  roads: [
    f('nameAr', 'admin.field.roadNameAr'),
    f('name', 'admin.field.nameEn'),
    f('roadClass', 'admin.field.roadClass', 'select', {
      options: ['MOTORWAY', 'TRUNK', 'PRIMARY', 'SECONDARY', 'TERTIARY', 'RESIDENTIAL', 'LIVING_STREET', 'SERVICE', 'PEDESTRIAN', 'FOOTWAY', 'TRACK', 'OTHER'],
    }),
    f('externalId', 'admin.field.externalId', 'text', { help: 'admin.help.externalId' }),
    f('district', 'admin.field.district'),
    f('addressFrom', 'admin.field.addressFrom'),
    f('addressTo', 'admin.field.addressTo'),
    f('status', 'admin.field.status', 'select', { options: STATUSES }),
    f('condition', 'admin.field.technicalCondition', 'select', { options: CONDITIONS }),
    f('lastInspectedAt', 'admin.field.inspectionDate', 'date'),
    f('surface', 'admin.field.surface', 'select', {
      options: ['ASPHALT', 'CONCRETE', 'PAVING_STONES', 'COBBLESTONE', 'GRAVEL', 'DIRT', 'SAND', 'UNPAVED', 'OTHER', 'UNKNOWN'],
    }),
    f('lanes', 'admin.field.lanes', 'number', { min: 0, max: 32, integer: true }),
    f('widthMeters', 'admin.field.widthMeters', 'number', { min: 0 }),
    f('lengthMeters', 'admin.field.lengthMeters', 'number', { min: 0 }),
    f('speedLimitKph', 'admin.field.speedLimit', 'number', { min: 0, max: 250, integer: true }),
    f('oneWay', 'admin.field.oneWay', 'select', { options: ['false', 'true'] }),
    f('lit', 'admin.field.lit', 'select', { options: ['false', 'true'] }),
    f('source', 'admin.field.source', 'text', { wide: true }),
    f('editorNote', 'map.info.editorNote', 'textarea', { wide: true }),
    f('deadEnd', 'roads.deadEnd.field', 'select', { options: ['NONE', 'START', 'END', 'BOTH'], help: 'roads.deadEnd.help' }),
    f('deadEndNote', 'roads.deadEnd.note', 'text', { wide: true }),
  ],
  networks: [
    f('name', 'admin.field.networkName', 'text', { required: true }),
    f('nameAr', 'admin.field.nameAr'),
    f('utilityType', 'admin.field.utilityType', 'select', {
      required: true,
      options: ['WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS'],
    }),
    f('operator', 'admin.field.operator'),
    f('district', 'admin.field.district'),
    f('status', 'admin.field.networkStatus', 'select', {
      options: ['UNKNOWN', 'ACTIVE', 'PLANNED', 'INACTIVE', 'UNDER_MAINTENANCE', 'DAMAGED', 'DECOMMISSIONED'],
    }),
    f('description', 'admin.field.networkDescription', 'textarea', { wide: true }),
  ],
  'network-nodes': [
    f('networkId', 'admin.field.network', 'select', { required: true }),
    f('name', 'admin.field.siteName'),
    f('nodeKind', 'admin.field.nodeKind', 'select', {
      required: true,
      options: [
        'JUNCTION',
        'MANHOLE',
        'VALVE',
        'HYDRANT',
        'PUMP',
        'TANK',
        'RESERVOIR',
        'WELL',
        'INTAKE',
        'OUTFALL',
        'DRAIN',
        'CATCH_BASIN',
        'POLE',
        'TRANSFORMER',
        'SUBSTATION',
        'CABINET',
        'HANDHOLE',
        'TOWER',
        'GENERATOR',
        'METER',
        'EXCHANGE',
        'OTHER',
      ],
    }),
    f('externalId', 'admin.field.externalId'),
    f('elevationM', 'admin.field.heightMeters', 'number'),
    f('status', 'admin.field.status', 'select', { options: STATUSES }),
    f('condition', 'admin.field.technicalCondition', 'select', { options: CONDITIONS }),
    f('installDate', 'admin.field.installDate', 'date'),
    f('lastInspectedAt', 'admin.field.lastInspection', 'date'),
  ],
  'network-segments': [
    f('networkId', 'admin.field.network', 'select', { required: true }),
    f('name', 'admin.field.segmentName'),
    f('assetKind', 'admin.field.assetKind', 'select', { options: ['PIPE', 'CONDUIT', 'CABLE', 'OVERHEAD_LINE', 'CHANNEL'] }),
    f('externalId', 'admin.field.externalId'),
    f('fromNodeId', 'admin.field.fromNode', 'select'),
    f('toNodeId', 'admin.field.toNode', 'select'),
    f('district', 'admin.field.district'),
    f('status', 'admin.field.status', 'select', { options: STATUSES }),
    f('condition', 'admin.field.technicalCondition', 'select', { options: CONDITIONS }),
    f('installDate', 'admin.field.installDate', 'date'),
    f('lastInspectedAt', 'admin.field.lastInspection', 'date'),
    f('material', 'admin.field.material'),
    f('diameterMm', 'admin.field.diameter', 'number', { min: 0 }),
    f('lengthMeters', 'admin.field.lengthMeters', 'number', { min: 0 }),
    f('depthMeters', 'admin.field.depth', 'number', { min: 0 }),
    f('slopePercent', 'admin.field.slope', 'number'),
    f('pressureBar', 'admin.field.pressure', 'number', { min: 0 }),
    f('capacity', 'admin.field.capacity', 'number', { min: 0 }),
    f('capacityUnit', 'admin.field.capacityUnit'),
    f('voltageKv', 'admin.field.voltage', 'number', { min: 0 }),
    f('phases', 'admin.field.phases', 'number', { min: 1, max: 8, integer: true }),
    f('fiberCount', 'admin.field.fiberCount', 'number', { min: 0, integer: true }),
    f('bandwidthMbps', 'admin.field.bandwidth', 'number', { min: 0 }),
  ],
};

/** Form sections per kind (identity, location, condition & damage, heritage, cost, sources). */
export const SECTIONS: Record<EditableKind, FormSection[]> = {
  buildings: [
    { id: 'identity', fields: ['nameAr', 'name', 'use', 'externalId'] },
    { id: 'location', fields: ['district', 'address'] },
    { id: 'condition', fields: ['status', 'condition', 'damagePercent', 'damageNotes', 'inspectionDate', 'nextInspectionDate'] },
    { id: 'heritage', fields: ['heritageProtected', 'material', 'constructionYear', 'levels', 'heightMeters', 'footprintAreaSqm'] },
    { id: 'cost', fields: ['repairCost', 'costCurrency'] },
    { id: 'sources', fields: ['source'] },
  ],
  roads: [
    { id: 'identity', fields: ['nameAr', 'name', 'roadClass', 'externalId'] },
    { id: 'location', fields: ['district', 'addressFrom', 'addressTo'] },
    { id: 'condition', fields: ['status', 'condition', 'lastInspectedAt'] },
    { id: 'details', fields: ['surface', 'lanes', 'widthMeters', 'lengthMeters', 'speedLimitKph', 'oneWay', 'lit', 'deadEnd', 'deadEndNote'] },
    { id: 'sources', fields: ['source', 'editorNote'] },
  ],
  networks: [
    { id: 'identity', fields: ['name', 'nameAr', 'utilityType', 'operator'] },
    { id: 'location', fields: ['district'] },
    { id: 'condition', fields: ['status'] },
    { id: 'sources', fields: ['description'] },
  ],
  'network-nodes': [
    { id: 'identity', fields: ['networkId', 'name', 'nodeKind', 'externalId'] },
    { id: 'location', fields: ['elevationM'] },
    { id: 'condition', fields: ['status', 'condition', 'installDate', 'lastInspectedAt'] },
  ],
  'network-segments': [
    { id: 'identity', fields: ['networkId', 'name', 'assetKind', 'externalId'] },
    { id: 'location', fields: ['fromNodeId', 'toNodeId', 'district'] },
    { id: 'condition', fields: ['status', 'condition', 'installDate', 'lastInspectedAt'] },
    {
      id: 'details',
      fields: [
        'material',
        'diameterMm',
        'lengthMeters',
        'depthMeters',
        'slopePercent',
        'pressureBar',
        'capacity',
        'capacityUnit',
        'voltageKv',
        'phases',
        'fiberCount',
        'bandwidthMbps',
      ],
    },
  ],
};

export const SECTION_LABEL: Record<FormSectionId, MessageKey> = {
  identity: 'admin.form.section.identity',
  location: 'admin.form.section.location',
  condition: 'admin.form.section.condition',
  heritage: 'admin.form.section.heritage',
  cost: 'admin.form.section.cost',
  details: 'admin.form.section.details',
  sources: 'admin.form.section.sources',
};

export const CREATE_DEFAULTS: Record<string, string> = {
  costCurrency: 'USD',
  use: 'RESIDENTIAL',
  material: 'UNKNOWN',
  status: 'ACTIVE',
  condition: 'UNKNOWN',
  roadClass: 'RESIDENTIAL',
  surface: 'UNKNOWN',
  utilityType: 'WATER',
  nodeKind: 'JUNCTION',
  assetKind: 'PIPE',
  heritageProtected: 'false',
  oneWay: 'false',
  lit: 'false',
};

export const SECTION_LABELS: Record<Section, MessageKey> = {
  overview: 'admin.section.overview',
  map: 'admin.section.map',
  buildings: 'admin.section.buildings',
  roads: 'admin.section.roads',
  networks: 'admin.section.networks',
  'network-nodes': 'admin.section.network-nodes',
  'network-segments': 'admin.section.network-segments',
  audit: 'admin.section.audit',
  users: 'admin.section.users',
};
export const SECTION_ICONS: Record<Section, ViewerIconName> = {
  overview: 'overview',
  map: 'map',
  buildings: 'building',
  roads: 'road',
  networks: 'network',
  'network-nodes': 'network',
  'network-segments': 'network',
  audit: 'history',
  users: 'users',
};
export const SECTION_DESCRIPTIONS: Record<Kind | 'overview', MessageKey> = {
  overview: 'admin.description.overview',
  buildings: 'admin.description.buildings',
  roads: 'admin.description.roads',
  networks: 'admin.description.networks',
  'network-nodes': 'admin.description.network-nodes',
  'network-segments': 'admin.description.network-segments',
  audit: 'admin.description.audit',
  users: 'admin.description.users',
};
export type KindCopy = { add: MessageKey; added: MessageKey; save: MessageKey; edit: MessageKey; delete: MessageKey; empty: MessageKey };
export const kindCopy = (kind: EditableKind): KindCopy =>
  ({
    add: `admin.kind.${kind}.add`,
    added: `admin.kind.${kind}.added`,
    save: `admin.kind.${kind}.save`,
    edit: `admin.kind.${kind}.edit`,
    delete: `admin.kind.${kind}.delete`,
    empty: `admin.kind.${kind}.empty`,
  }) as KindCopy;
export const ENDPOINTS: Record<EditableKind, string> = {
  buildings: 'buildings',
  roads: 'roads',
  networks: 'networks',
  'network-nodes': 'network-nodes',
  'network-segments': 'network-segments',
};

/** Text typed by editors or sent by the API may carry Arabic-Indic digits; show and save them as 0–9. */
export const clean = (value: unknown) => toLatinDigits(String(value ?? ''));
export const isEmpty = (value: unknown) => value === null || value === undefined || value === '';
/** Enum codes (status, use, material…) are labelled from admin.enum.*; booleans read yes/no. */
export const valueLabel = (t: Translate, value: unknown) =>
  typeof value === 'boolean' ? t(value ? 'common.yes' : 'common.no') : isEmpty(value) ? '' : dataLabel('admin.enum', String(value));
export const optionLabel = (t: Translate, option: string) => valueLabel(t, option === 'true' ? true : option === 'false' ? false : option);

/** Record name in the interface language when present, otherwise the other language; null when the record has none. */
export function recordName(language: string, record: { name?: unknown; nameAr?: unknown }): string | null {
  const name = language === 'en' ? record.name || record.nameAr : record.nameAr || record.name;
  return name ? clean(name) : null;
}

/** Fallback title for a record without a name: its type ("Residential building"), never its UUID. */
export function recordTitle(t: Translate, language: string, kind: Kind, record: Asset): string {
  const name = recordName(language, record);
  if (name) return name;
  if (kind === 'buildings')
    return record.use && record.use !== 'OTHER' ? t('admin.unnamed.buildingOfUse', { use: valueLabel(t, record.use) }) : t('admin.unnamed.building');
  if (kind === 'roads') return record.roadClass ? t('admin.unnamed.roadOfClass', { class: valueLabel(t, record.roadClass) }) : t('admin.unnamed.road');
  if (kind === 'network-nodes' && record.nodeKind) return valueLabel(t, record.nodeKind);
  return t('admin.unnamedRecord');
}

/**
 * A network as a select option. The seeded sample networks carry their disclaimer in the name ("Water network
 * (sample data)"); that bracket becomes a separate "Sample data" badge. source === 'simulated' marks them.
 */
/** Dates that record something that already happened (installed, inspected): the date picker stops at today. */
export const PAST_DATE_FIELDS = new Set(['installDate', 'lastInspectedAt', 'inspectionDate']);

export function networkOption(t: Translate, language: string, network: Asset): { value: string; label: string; badge?: string } {
  const label = recordTitle(t, language, 'networks', network);
  if (network.source !== 'simulated') return { value: String(network.id), label };
  return { value: String(network.id), label: label.replace(/\s*\([^()]*\)\s*$/, '') || label, badge: t('access.sample.badge') };
}

export const typeOf = (kind: Kind, record: Asset) =>
  kind === 'networks'
    ? record.utilityType
    : kind === 'network-nodes'
      ? record.nodeKind
      : kind === 'network-segments'
        ? record.assetKind
        : kind === 'roads'
          ? record.roadClass
          : record.use;

export function statusTone(status: unknown, condition?: unknown): Tone {
  if (status === 'DAMAGED' || status === 'DESTROYED' || condition === 'CRITICAL') return 'danger';
  if (status === 'UNDER_MAINTENANCE' || status === 'PLANNED' || condition === 'POOR') return 'warning';
  if (status === 'ACTIVE') return 'success';
  return 'neutral';
}

/** Centre of a record for "View on map": the stored bounding box, else the first coordinate of its geometry. */
export function recordCentre(record: Asset): [number, number] | null {
  const box = ['minLongitude', 'minLatitude', 'maxLongitude', 'maxLatitude'].map((key) => Number(record[key]));
  if (box.every(Number.isFinite)) return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const geometry = record.geometry as { coordinates?: unknown } | undefined;
  let point: unknown = geometry?.coordinates;
  while (Array.isArray(point) && Array.isArray(point[0])) point = point[0];
  return Array.isArray(point) && point.length >= 2 && point.every((value) => Number.isFinite(Number(value))) ? [Number(point[0]), Number(point[1])] : null;
}
