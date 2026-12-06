'use client';
/** Pieces shared by the review queue and "My submissions": the assessment row type, its title and its change summary. */
import { DamageChip } from '../ui';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatDate, toLatinDigits } from '@/i18n/format';
import type { AssessableType } from './AssessmentSheet';

export type Person = { id: string; name: string; email: string };
export type AssessmentRow = {
  id: string; entityType: AssessableType; entityId: string; status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'; district: string | null;
  changes: Record<string, unknown>; baseline: Record<string, unknown> | null; rejectionReason: string | null;
  submittedAt: string | null; reviewedAt: string | null; updatedAt: string; author: Person; reviewer: Person | null;
  building?: { id: string; name: string | null; nameAr: string | null; externalId: string | null; district: string | null; damagePercent: number | null } | null;
};
export const TYPE_LABEL: Record<AssessableType, MessageKey> = { building: 'access.assessment.type.building', road: 'access.assessment.type.road', networkNode: 'access.assessment.type.networkNode', networkSegment: 'access.assessment.type.networkSegment' };
export const FIELD_LABEL: Record<string, MessageKey> = {
  damagePercent: 'map.info.damage', condition: 'admin.field.structuralCondition', status: 'admin.field.status', damageNotes: 'admin.field.damageNotes',
  inspectionDate: 'admin.field.lastInspection', lastInspectedAt: 'admin.field.lastInspection', photos: 'access.assessment.photosLabel', geometry: 'access.assessment.location', levels: 'admin.field.levels',
};
export const statusTone = (status: AssessmentRow['status']) => (status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : status === 'SUBMITTED' ? 'warning' : 'neutral') as 'success' | 'danger' | 'warning' | 'neutral';

type T = (key: MessageKey, params?: Record<string, string | number>) => string;
export function rowTitle(row: AssessmentRow, language: string, t: T) {
  const record = row.building ?? (row as AssessmentRow & { record?: AssessmentRow['building'] }).record;
  const name = record ? (language === 'en' ? record.name || record.nameAr : record.nameAr || record.name) || record.externalId : null;
  return name ? toLatinDigits(name) : t(TYPE_LABEL[row.entityType]);
}

/** One value as the console shows it (enums labelled, dates in Western digits, photos counted). */
export function changeValue(key: string, value: unknown, t: T): React.ReactNode {
  if (value == null || value === '') return t('console.notRecorded');
  if (key === 'damagePercent') return <DamageChip value={value} />;
  if (key === 'condition' || key === 'status') return dataLabel('admin.enum', String(value));
  if (key === 'inspectionDate' || key === 'lastInspectedAt') return formatDate(String(value));
  if (key === 'photos') return t('access.assessment.photoCount', { count: Array.isArray(value) ? value.length : Number(value) });
  if (key === 'geometry') return t('access.assessment.locationChanged');
  return toLatinDigits(String(value));
}

export function changeSummary(changes: Record<string, unknown>, t: T) {
  return Object.keys(changes).map((key) => t(FIELD_LABEL[key] ?? 'admin.field.status')).join(' · ');
}
