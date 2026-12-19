'use client';
/**
 * The fields a data edit changes, side by side: the record's value when the edit was submitted (or now, for a draft),
 * the proposed value, and, while it waits for review, a note on every field the record changed since. The shape is
 * shown as a preview (current solid, proposed dashed) with its area or length change.
 */
import styles from './edits.module.css';
import ShapePreview from './ShapePreview';
import { Empty } from '../ui';
import { changeValue, fieldLabelOf, type AssessmentRow } from '../assessments/shared';
import { useI18n } from '@/i18n/react';

export default function EditDiff({
  row,
  record,
  conflicts = [],
}: {
  row: Pick<AssessmentRow, 'kind' | 'entityType' | 'changes' | 'baseline' | 'status'>;
  record: Record<string, unknown> | null;
  conflicts?: string[];
}) {
  const { t } = useI18n();
  const entity = row.entityType === 'road' ? 'road' : 'building';
  const fields = Object.keys(row.changes).filter((key) => key !== 'geometry');
  // Before submission the comparison is with the record as it is now.
  const current = (key: string) => (row.baseline && key in row.baseline ? row.baseline[key] : record?.[key]);
  const shown = (key: string, value: unknown) => (value == null || value === '' ? <Empty /> : changeValue(key, value, t));
  return (
    <div className={styles.detail}>
      {fields.length > 0 && (
        <table className={styles.diff}>
          <thead>
            <tr>
              <th scope="col">{t('console.building.diffField')}</th>
              <th scope="col">{t('edits.diff.current')}</th>
              <th scope="col">{t('edits.diff.proposed')}</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((key) => (
              <tr key={key}>
                <th scope="row">
                  {t(fieldLabelOf(row, key))}
                  {conflicts.includes(key) && <div className={styles.conflict}>{t('edits.diff.changedSince')}</div>}
                </th>
                <td dir="auto">
                  <del>{shown(key, current(key))}</del>
                </td>
                <td dir="auto">
                  <ins>{shown(key, row.changes[key])}</ins>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {'geometry' in row.changes && (
        <div>
          <h3 className={styles.sectionTitle}>{t(entity === 'road' ? 'edits.field.line' : 'edits.field.footprint')}</h3>
          {conflicts.includes('geometry') && <p className={styles.conflict}>{t('edits.diff.shapeChangedSince')}</p>}
          <ShapePreview
            entity={entity}
            current={(current('geometry') as { type: string; coordinates: unknown } | null) ?? null}
            proposed={row.changes.geometry as { type: string; coordinates: unknown }}
          />
        </div>
      )}
    </div>
  );
}
