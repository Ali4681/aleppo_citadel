'use client';
/** Pieces shared by the review queue and "My submissions": the assessment row type, its title and its change summary. */
import { DamageChip } from '../ui';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatDate, toLatinDigits } from '@/i18n/format';
import type { AssessableType } from './AssessmentSheet';

export type Person = { id: string; name: string; email: string };
export type AssessmentRow = {
  id: string;
  /** DAMAGE: a damage assessment; DATA_EDIT: a data editor's change to a building's or road's data or shape. */
  kind?: 'DAMAGE' | 'DATA_EDIT';
  entityType: AssessableType;
  entityId: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  district: string | null;
  changes: Record<string, unknown>;
  baseline: Record<string, unknown> | null;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  author: Person;
  reviewer: Person | null;
  building?: {
    id: string;
    name: string | null;
    nameAr: string | null;
    externalId: string | null;
    district: string | null;
    damagePercent: number | null;
  } | null;
  /** Road edits: the road's name and district (the list sends them with each road row). */
  road?: { id: string; name: string | null; nameAr: string | null; externalId: string | null; district: string | null } | null;
};
export const TYPE_LABEL: Record<AssessableType, MessageKey> = {
  building: 'access.assessment.type.building',
  road: 'access.assessment.type.road',
  networkNode: 'access.assessment.type.networkNode',
  networkSegment: 'access.assessment.type.networkSegment',
};
export const FIELD_LABEL: Record<string, MessageKey> = {
  damagePercent: 'map.info.damage',
  condition: 'admin.field.structuralCondition',
  status: 'admin.field.status',
  damageNotes: 'admin.field.damageNotes',
  inspectionDate: 'admin.field.lastInspection',
  lastInspectedAt: 'admin.field.lastInspection',
  photos: 'access.assessment.photosLabel',
  geometry: 'access.assessment.location',
  levels: 'admin.field.levels',
  // Data edits
  name: 'admin.field.nameEn',
  nameAr: 'admin.field.nameAr',
  use: 'admin.field.use',
  material: 'admin.field.buildingMaterial',
  heightMeters: 'admin.field.heightMeters',
  address: 'admin.field.address',
  district: 'admin.field.district',
  displayColor: 'admin.building.color',
  editorNote: 'map.info.editorNote',
  roadClass: 'admin.field.roadClass',
  surface: 'admin.field.surface',
  widthMeters: 'admin.field.widthMeters',
  lanes: 'admin.field.lanes',
  oneWay: 'admin.field.oneWay',
  deadEnd: 'roads.deadEnd.field',
  deadEndNote: 'roads.deadEnd.note',
  closure: 'roads.closure.field',
};
/** A field's label in a row of this kind (a data edit's geometry is the footprint or line, not the location). */
export const fieldLabelOf = (row: Pick<AssessmentRow, 'kind' | 'entityType'>, key: string): MessageKey =>
  key === 'geometry' && row.kind === 'DATA_EDIT'
    ? row.entityType === 'road'
      ? 'edits.field.line'
      : 'edits.field.footprint'
    : (FIELD_LABEL[key] ?? 'admin.field.status');
export const statusTone = (status: AssessmentRow['status']) =>
  (status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : status === 'SUBMITTED' ? 'warning' : 'neutral') as
    'success' | 'danger' | 'warning' | 'neutral';

type T = (key: MessageKey, params?: Record<string, string | number>) => string;
export function rowTitle(row: AssessmentRow, language: string, t: T) {
  const record = row.building ?? row.road ?? (row as AssessmentRow & { record?: AssessmentRow['building'] }).record;
  const name = record ? (language === 'en' ? record.name || record.nameAr : record.nameAr || record.name) || record.externalId : null;
  return name ? toLatinDigits(name) : t(TYPE_LABEL[row.entityType]);
}

/** One value as the console shows it (enums labelled, dates in Western digits, photos counted). */
export function changeValue(key: string, value: unknown, t: T): React.ReactNode {
  if (value == null || value === '') return t('console.notRecorded');
  if (key === 'damagePercent') return <DamageChip value={value} />;
  if (key === 'condition' || key === 'status' || key === 'use' || key === 'material' || key === 'roadClass' || key === 'surface' || key === 'deadEnd')
    return dataLabel('admin.enum', String(value));
  if (key === 'oneWay') return t(value === true || value === 'true' ? 'common.yes' : 'common.no');
  if (key === 'closure' && typeof value === 'object') {
    // A closure change: what it does, and why.
    const closure = value as { action?: string; reason?: string };
    return [dataLabel('roads.closure.action', String(closure.action)), closure.reason ? dataLabel('roads.closure.reason', closure.reason) : null]
      .filter(Boolean)
      .join(' · ');
  }
  if (key === 'displayColor')
    return (
      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        <i aria-hidden="true" style={{ inlineSize: 12, blockSize: 12, borderRadius: 2, background: String(value) }} />
        <code dir="ltr">{String(value).toUpperCase()}</code>
      </span>
    );
  if (key === 'inspectionDate' || key === 'lastInspectedAt') return formatDate(String(value));
  if (key === 'photos') return t('access.assessment.photoCount', { count: Array.isArray(value) ? value.length : Number(value) });
  if (key === 'geometry') return t('access.assessment.locationChanged');
  return toLatinDigits(String(value));
}

export function changeSummary(changes: Record<string, unknown>, t: T, row?: Pick<AssessmentRow, 'kind' | 'entityType'>) {
  return Object.keys(changes)
    .map((key) => t(row ? fieldLabelOf(row, key) : (FIELD_LABEL[key] ?? 'admin.field.status')))
    .join(' · ');
}
