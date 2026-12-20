'use client';
/**
 * A road's closures in its detail panel: the active ones first, then the history (reopened), each with its reason,
 * the closed part (the whole road, or from–to along it), the dates, the note and who proposed and approved it.
 * Closures are changed on the 3D map (data editors propose, a reviewer approves); this section only shows them.
 * Editors and reviewers see "Overdue" when the expected reopening has passed (nothing reopens by itself).
 */
import { useEffect, useState } from 'react';
import styles from './register.module.css';
import { Badge, Collapsible, Empty, Skeleton, ui } from '../ui';
import type { Can, Request } from '../session';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDate, formatNumber, isolate, toLatinDigits } from '@/i18n/format';

type Closure = {
  id: string;
  status: 'ACTIVE' | 'REOPENED';
  whole: boolean;
  fromMeters: number;
  toMeters: number;
  lengthMeters: number;
  reason: string;
  note: string | null;
  closedSince: string;
  reopenExpected: string | null;
  reopenedAt: string | null;
  reopenNote: string | null;
  overdue: boolean;
  needsReview: string | null;
  createdBy: { name: string } | null;
  approvedBy: { name: string } | null;
};

export default function ClosuresSection({ roadId, request, can, version }: { roadId: string; request: Request; can: Can; version?: unknown }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Closure[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  const seesOverdue = can('edits.submit') || can('roads.edit') || can('assessments.approve');
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    request<{ data: Closure[] }>(`/assets/roads/${encodeURIComponent(roadId)}/closures`)
      .then((result) => {
        if (!cancelled) setRows(result.data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [request, roadId, version]);
  const metres = (value: number) => isolate(t('common.unit.metres', { value: formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 }) }));
  const active = rows?.filter((row) => row.status === 'ACTIVE').length ?? 0;
  return (
    <Collapsible
      id="road-closures"
      variant="section"
      title={t('roads.closure.section')}
      meta={active ? <Badge tone="warning">{t('roads.closure.activeCount', { count: active })}</Badge> : undefined}
      open={open}
      onOpenChange={setOpen}
    >
      {failed ? (
        <p className={ui.muted}>{t('roads.closure.loadError')}</p>
      ) : !rows ? (
        <div className={styles.historySkeleton}>
          <Skeleton width="60%" />
          <Skeleton width="40%" />
        </div>
      ) : !rows.length ? (
        <p className={ui.muted}>{t('roads.closure.empty')}</p>
      ) : (
        <ol className={styles.history}>
          {rows.map((row) => (
            <li key={row.id}>
              <div className={styles.historyTitle}>
                <Badge tone={row.status === 'ACTIVE' ? 'warning' : 'neutral'}>{dataLabel('roads.closure.status', row.status)}</Badge>
                <strong>{dataLabel('roads.closure.reason', row.reason)}</strong>
                {seesOverdue && row.overdue && <Badge tone="danger">{t('map.closure.overdue')}</Badge>}
                {seesOverdue && row.status === 'ACTIVE' && row.needsReview && <Badge tone="warning">{t('roads.closure.needsReview')}</Badge>}
              </div>
              <dl className={styles.grid}>
                <div className={styles.item}>
                  <dt>{t('roads.closure.part')}</dt>
                  <dd>
                    {row.whole
                      ? t('map.closure.whole')
                      : t('roads.closure.partValue', { from: metres(row.fromMeters), to: metres(row.toMeters), length: metres(row.lengthMeters) })}
                  </dd>
                </div>
                <div className={styles.item}>
                  <dt>{t('map.closure.sinceLabel')}</dt>
                  <dd className={styles.date}>{formatDate(row.closedSince)}</dd>
                </div>
                <div className={styles.item}>
                  <dt>{t('map.closure.expectedLabel')}</dt>
                  <dd className={styles.date}>{row.reopenExpected ? formatDate(row.reopenExpected) : <Empty />}</dd>
                </div>
                {row.reopenedAt && (
                  <div className={styles.item}>
                    <dt>{t('roads.closure.reopenedAt')}</dt>
                    <dd className={styles.date}>{formatDate(row.reopenedAt)}</dd>
                  </div>
                )}
                <div className={`${styles.item} ${styles.itemWide}`}>
                  <dt>{t('map.closure.note')}</dt>
                  <dd dir="auto">{row.note ? toLatinDigits(row.note) : <Empty />}</dd>
                </div>
                {row.reopenNote && (
                  <div className={`${styles.item} ${styles.itemWide}`}>
                    <dt>{t('map.closure.reopenNote')}</dt>
                    <dd dir="auto">{toLatinDigits(row.reopenNote)}</dd>
                  </div>
                )}
                <div className={`${styles.item} ${styles.itemWide}`}>
                  <dt>{t('roads.closure.people')}</dt>
                  <dd>
                    {t('roads.closure.peopleValue', {
                      author: isolate(row.createdBy?.name ?? t('console.notRecorded')),
                      reviewer: isolate(row.approvedBy?.name ?? t('console.notRecorded')),
                    })}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}
    </Collapsible>
  );
}
