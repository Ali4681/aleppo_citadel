'use client';
/**
 * The fields a data edit changes, side by side: the record's value when the edit was submitted (or now, for a draft),
 * the proposed value, and, while it waits for review, a note on every field the record changed since. The shape is
 * shown as a preview (current solid, proposed dashed) with its area or length change.
 */
import styles from './edits.module.css';
import ShapePreview from './ShapePreview';
import { cutLines, lengthOf } from '@/lib/map/closure-geometry';
import { dataLabel } from '@/i18n/translate';
import { formatDate, formatNumber, isolate } from '@/i18n/format';

type ShapeValue = { type: string; coordinates: unknown };
type ClosureChange = {
  action: 'close' | 'update' | 'reopen';
  whole?: boolean;
  fromMeters?: number;
  toMeters?: number;
  lengthMeters?: number;
  reason?: string;
  note?: string | null;
  closedSince?: string;
  reopenExpected?: string | null;
};

/** A closure change for the reviewer: what it does, and the closed part highlighted on the road. */
function ClosureDiff({ closure, road }: { closure: ClosureChange; road?: ShapeValue }) {
  const { t } = useI18n();
  const metres = (value: number) => isolate(t('common.unit.metres', { value: formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 }) }));
  const total = road ? lengthOf(road as never) : 0;
  const part = road && closure.action !== 'reopen' ? cutLines(road as never, Number(closure.fromMeters ?? 0), Number(closure.toMeters ?? total)) : [];
  const rows: [string, React.ReactNode][] = [
    [t('roads.closure.actionLabel'), dataLabel('roads.closure.action', closure.action)],
    ...(closure.reason ? ([[t('map.closure.reason'), dataLabel('roads.closure.reason', closure.reason)]] as [string, React.ReactNode][]) : []),
    ...(closure.action !== 'reopen'
      ? ([
          [
            t('roads.closure.part'),
            closure.whole
              ? t('map.closure.whole')
              : t('roads.closure.partValue', {
                  from: metres(Number(closure.fromMeters)),
                  to: metres(Number(closure.toMeters)),
                  length: metres(Number(closure.lengthMeters)),
                }),
          ],
          [t('map.closure.sinceLabel'), closure.closedSince ? formatDate(closure.closedSince) : '—'],
          [t('map.closure.expectedLabel'), closure.reopenExpected ? formatDate(closure.reopenExpected) : '—'],
        ] as [string, React.ReactNode][])
      : []),
    ...(closure.note ? ([[t('map.closure.note'), closure.note]] as [string, React.ReactNode][]) : []),
  ];
  return (
    <div>
      <h3 className={styles.sectionTitle}>{t('roads.closure.field')}</h3>
      <table className={styles.diff}>
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td dir="auto">
                <ins>{value}</ins>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {road && part.length > 0 && (
        <ShapePreview
          entity="road"
          current={road}
          proposed={part.length === 1 ? { type: 'LineString', coordinates: part[0] } : { type: 'MultiLineString', coordinates: part }}
          caption={t('roads.closure.previewCaption', { length: metres(Number(closure.lengthMeters ?? 0)), total: metres(total) })}
          proposedLabel={t('roads.closure.previewClosed')}
        />
      )}
    </div>
  );
}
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
  const fields = Object.keys(row.changes).filter((key) => key !== 'geometry' && key !== 'closure');
  const closure = row.changes.closure as ClosureChange | undefined;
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
      {closure && <ClosureDiff closure={closure} road={(row.changes.geometry ?? record?.geometry) as ShapeValue | undefined} />}
      {'deadEnd' in row.changes && !('geometry' in row.changes) && record?.geometry != null && (
        <div>
          <h3 className={styles.sectionTitle}>{t('roads.deadEnd.field')}</h3>
          <ShapePreview
            entity="road"
            current={record.geometry as { type: string; coordinates: unknown }}
            proposed={null}
            deadEnds={{ current: String(current('deadEnd') ?? 'NONE'), proposed: String(row.changes.deadEnd) }}
          />
        </div>
      )}
      {'geometry' in row.changes && (
        <div>
          <h3 className={styles.sectionTitle}>{t(entity === 'road' ? 'edits.field.line' : 'edits.field.footprint')}</h3>
          {conflicts.includes('geometry') && <p className={styles.conflict}>{t('edits.diff.shapeChangedSince')}</p>}
          <ShapePreview
            entity={entity}
            current={(current('geometry') as { type: string; coordinates: unknown } | null) ?? null}
            proposed={row.changes.geometry as { type: string; coordinates: unknown }}
            deadEnds={
              entity === 'road' && 'deadEnd' in row.changes
                ? { current: String(current('deadEnd') ?? 'NONE'), proposed: String(row.changes.deadEnd) }
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
