'use client';
/**
 * Data edits (edits.submit): a data editor proposes changes to a building's or road's data and shape; nothing changes
 * on the record until a reviewer approves. They go through the assessment workflow (kind DATA_EDIT): one open edit per
 * record and editor (draft, submitted or rejected), a second change goes into the same draft. Shared by the building
 * and road panels, "My edits" and the review queue.
 */
import { useCallback, useEffect, useState } from 'react';
import { Banner } from '../ui';
import type { Request } from '../session';
import { useI18n } from '@/i18n/react';
import { formatDateTime } from '@/i18n/format';

export type EditStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type EditEntity = 'building' | 'road';
export type DataEdit = {
  id: string;
  kind?: 'DAMAGE' | 'DATA_EDIT';
  status: EditStatus;
  entityType: EditEntity;
  entityId: string;
  changes: Record<string, unknown>;
  baseline?: Record<string, unknown> | null;
  rejectionReason?: string | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  updatedAt?: string;
  createdAt?: string;
  reviewer?: { name?: string | null; email?: string | null } | null;
  author?: { name?: string | null; email?: string | null } | null;
  building?: { id: string; name?: string | null; nameAr?: string | null; externalId?: string | null; district?: string | null } | null;
  road?: { id: string; name?: string | null; nameAr?: string | null; externalId?: string | null; district?: string | null } | null;
};

/** The fields a data editor may propose (the API refuses any other with 403: backend DATA_EDIT_FIELDS). */
export const DATA_EDIT_FIELDS: Record<EditEntity, readonly string[]> = {
  building: ['name', 'nameAr', 'use', 'material', 'levels', 'heightMeters', 'address', 'district', 'displayColor', 'editorNote', 'geometry'],
  road: ['name', 'nameAr', 'roadClass', 'surface', 'widthMeters', 'lanes', 'oneWay', 'editorNote', 'deadEnd', 'deadEndNote', 'closure', 'geometry'],
};
/** Columns that cannot be empty: leaving them blank in the form proposes no change. */
const REQUIRED = new Set(['use', 'material', 'roadClass', 'surface', 'oneWay', 'deadEnd']);
const OPEN: EditStatus[] = ['DRAFT', 'SUBMITTED', 'REJECTED'];

/**
 * Only the allowed fields whose value differs from the record (by their JSON form), without blanks in required
 * columns. Numbers and strings from the form compare with the record's Decimal strings by value.
 */
export function changedFields(entity: EditEntity, proposed: Record<string, unknown>, current: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) =>
    (a ?? null) === (b ?? null) ||
    JSON.stringify(a ?? null) === JSON.stringify(b ?? null) ||
    (a != null && b != null && a !== '' && b !== '' && Number.isFinite(Number(a)) && Number(a) === Number(b));
  return Object.fromEntries(
    Object.entries(proposed).filter(
      ([key, value]) => DATA_EDIT_FIELDS[entity].includes(key) && !(REQUIRED.has(key) && (value == null || value === '')) && !same(value, current[key]),
    ),
  );
}

/** The person's open data edit of one record (draft, waiting or rejected), or null. */
export function useOpenEdit(request: Request, entity: EditEntity, entityId: string, enabled: boolean) {
  const [edit, setEdit] = useState<DataEdit | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled || !entityId) {
      setEdit(null);
      return;
    }
    let cancelled = false;
    request<{ data: DataEdit[] }>(`/assessments?mine=true&kind=DATA_EDIT&entityType=${entity}&entityId=${encodeURIComponent(entityId)}&limit=10`)
      .then((result) => {
        if (!cancelled) setEdit(result.data.find((row) => OPEN.includes(row.status)) ?? null);
      })
      .catch(() => {
        if (!cancelled) setEdit(null);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, entity, entityId, request, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { edit, reload };
}

/**
 * Saves the proposal as a draft or submits it. An open draft (or a rejected edit) is replaced by the form's values,
 * keeping a shape drawn on the map; otherwise a new edit is started.
 */
export async function saveEdit(
  request: Request,
  {
    entity,
    entityId,
    open,
    changes,
    submit,
  }: { entity: EditEntity; entityId: string; open: DataEdit | null; changes: Record<string, unknown>; submit: boolean },
) {
  if (open && (open.status === 'DRAFT' || open.status === 'REJECTED')) {
    const kept = open.changes.geometry ? { geometry: open.changes.geometry } : {};
    return request<DataEdit>(`/assessments/${open.id}`, { method: 'PATCH', body: JSON.stringify({ changes: { ...kept, ...changes }, submit }) });
  }
  return request<DataEdit>('/assessments', { method: 'POST', body: JSON.stringify({ kind: 'DATA_EDIT', entityType: entity, entityId, changes, submit }) });
}

/** Where the person's edit of this record stands (shown at the top of the panel). */
export function EditBanner({ edit }: { edit: DataEdit | null }) {
  const { t } = useI18n();
  if (!edit) return null;
  if (edit.status === 'SUBMITTED')
    return <Banner tone="info">{t('edits.banner.submitted', { date: edit.submittedAt ? formatDateTime(edit.submittedAt) : '' })}</Banner>;
  if (edit.status === 'REJECTED')
    return (
      <Banner tone="warning" title={t('edits.banner.rejectedTitle')}>
        {edit.rejectionReason || t('edits.banner.rejected')}
      </Banner>
    );
  return <Banner tone="info">{t(edit.changes.geometry ? 'edits.banner.draftShape' : 'edits.banner.draft')}</Banner>;
}

/** The changed fields as form values: a draft's or rejected edit's proposal over the record's own values. */
export function proposalValues(edit: DataEdit | null): Record<string, unknown> {
  if (!edit || edit.status === 'SUBMITTED') return {};
  const { geometry: _shape, ...rest } = edit.changes;
  return rest;
}
