'use client';
/**
 * My edits (edits.submit): the data editor's home. Four counts (drafts, waiting for review, approved, rejected) that
 * also filter the list, then the person's edits, newest first. Opening one shows the changed fields next to the
 * record's values, the shape preview, and the reviewer's reason when it was rejected. A draft can be submitted or
 * discarded; a draft or rejected edit is fixed in the record's panel or on the map and submitted again.
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import own from './edits.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Empty, Icon, IconButton, Skeleton, button, cx, ui } from '../ui';
import Dialog, { ConfirmDialog } from '../../admin/Dialog';
import EditDiff from './EditDiff';
import { TYPE_LABEL, changeSummary, rowTitle, statusTone, type AssessmentRow } from '../assessments/shared';
import type { Building } from '../buildings/fields';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatDateTime, formatNumber } from '@/i18n/format';

type Status = AssessmentRow['status'];
type Detail = AssessmentRow & { record: Record<string, unknown> | null; conflicts?: string[] };
const STATUSES: Status[] = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'];
const COUNT_LABEL: Record<Status, MessageKey> = {
  DRAFT: 'edits.count.drafts',
  SUBMITTED: 'edits.count.waiting',
  APPROVED: 'edits.count.approved',
  REJECTED: 'edits.count.rejected',
};

export default function EditsPage({ request, notify, refreshCounts, navigate, select, openMap }: PageProps) {
  const { t, language } = useI18n();
  const [filter, setFilter] = useState<Status | null>(null);
  const [rows, setRows] = useState<AssessmentRow[] | null>(null);
  const [counts, setCounts] = useState<Record<Status, number> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Detail | null>(null);
  const [discarding, setDiscarding] = useState<AssessmentRow | null>(null);

  const load = useCallback(() => {
    setError('');
    Promise.all([
      request<{ data: AssessmentRow[] }>(`/assessments?mine=true&kind=DATA_EDIT&limit=50${filter ? `&status=${filter}` : ''}`),
      request<{ mine: Record<Status, number> }>('/assessments/counts?kind=DATA_EDIT'),
    ])
      .then(([result, all]) => {
        setRows([...result.data].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))));
        setCounts(all.mine);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [filter, request, t]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  useEffect(() => {
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const act = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
      notify(message);
      setOpen(null);
      refreshCounts();
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
    } finally {
      setBusy(false);
    }
  };
  const show = async (row: AssessmentRow) => {
    try {
      setOpen(await request<Detail>(`/assessments/${row.id}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.server'));
    }
  };
  /** The record's panel, where the data is edited (a building opens in the console's panel, a road by its ID). */
  const openRecord = async (row: AssessmentRow) => {
    setOpen(null);
    if (row.entityType === 'building') {
      try {
        const building = await request<Building>(`/assets/buildings/${encodeURIComponent(row.entityId)}`);
        navigate('buildings');
        select({ building, edit: false });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('admin.error.loadBuilding'));
      }
    } else navigate('roads', { q: String(row.road?.externalId || row.road?.name || row.road?.nameAr || '') });
  };
  const editShape = (row: AssessmentRow) => {
    const record = row.building ?? row.road;
    openMap(String(record?.externalId || row.entityId), { entity: row.entityType === 'road' ? 'road' : 'building', id: row.entityId });
  };
  const name = (row: AssessmentRow) => rowTitle(row, language, t);
  const editable = (row: AssessmentRow) => row.status === 'DRAFT' || row.status === 'REJECTED';

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('edits.nav')}</h1>
          <p>{t('edits.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
          <button type="button" className={button('secondary')} onClick={() => navigate('roads')}>
            <Icon name="road" />
            {t('edits.action.findRoad')}
          </button>
          <button type="button" className={button('primary')} onClick={() => navigate('buildings')}>
            <Icon name="building" />
            {t('edits.action.findBuilding')}
          </button>
        </div>
      </header>

      <div className={own.counts} role="group" aria-label={t('edits.count.label')}>
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            className={own.count}
            aria-pressed={filter === status}
            onClick={() => setFilter((old) => (old === status ? null : status))}
          >
            <span>{t(COUNT_LABEL[status])}</span>
            <strong>{counts ? formatNumber(counts[status]) : <Skeleton width="2ch" />}</strong>
          </button>
        ))}
      </div>

      {error && (
        <Banner
          tone="danger"
          onDismiss={() => setError('')}
          action={
            <button type="button" className={button('secondary', 'sm')} onClick={load}>
              {t('admin.retry')}
            </button>
          }
        >
          {error}
        </Banner>
      )}

      <section className={styles.tableCard} aria-labelledby="edits-recent">
        <h2 id="edits-recent" className={styles.srOnly}>
          {filter ? t(COUNT_LABEL[filter]) : t('edits.recent')}
        </h2>
        <div className={styles.tableScroll} aria-busy={!rows}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{filter ? t(COUNT_LABEL[filter]) : t('edits.recent')}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.nameHead}>
                  {t('access.review.record')}
                </th>
                <th scope="col">{t('access.review.changes')}</th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('admin.field.status')}
                </th>
                <th scope="col" className={cx(styles.hideNarrow, styles.numHead)}>
                  {t('admin.table.updated')}
                </th>
                <th scope="col" className={styles.actionsHead}>
                  <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {!rows
                ? Array.from({ length: 4 }, (_, index) => (
                    <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                      {Array.from({ length: 5 }, (__, cell) => (
                        <td key={cell}>
                          <Skeleton width="60%" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((row) => (
                    <tr key={row.id} className={styles.row}>
                      <th scope="row" className={styles.nameCell}>
                        <button type="button" className={styles.rowTitle} onClick={() => void show(row)}>
                          {name(row)}
                        </button>
                        <small>
                          {t(TYPE_LABEL[row.entityType])}
                          {row.district ? ` · ${row.district}` : ''}
                        </small>
                      </th>
                      <td>
                        {changeSummary(row.changes, t, row)}
                        {row.status === 'REJECTED' && row.rejectionReason && (
                          <div className={access.reason}>
                            <strong>{t('access.assessment.rejectedBecause')}</strong>
                            {row.rejectionReason}
                            {row.reviewer && <small className={ui.muted}> · {row.reviewer.name}</small>}
                          </div>
                        )}
                      </td>
                      <td className={styles.hideNarrow}>
                        <Badge tone={statusTone(row.status)}>{t(`edits.status.${row.status}` as MessageKey)}</Badge>
                      </td>
                      <td className={cx(styles.hideNarrow, styles.num)}>
                        <span className={styles.date}>{formatDateTime(row.reviewedAt ?? row.submittedAt ?? row.updatedAt)}</span>
                      </td>
                      <td className={styles.actionsCell}>
                        <IconButton
                          icon="eye"
                          label={t('edits.action.openNamed', { name: name(row) })}
                          onClick={() => void show(row)}
                          size="sm"
                          side="bottom-end"
                        />
                        {row.status === 'DRAFT' && (
                          <button
                            type="button"
                            className={button('secondary', 'sm')}
                            disabled={busy}
                            onClick={() =>
                              void act(
                                () => request(`/assessments/${row.id}/submit`, { method: 'POST' }),
                                t('edits.notice.submittedNamed', { name: name(row) }),
                              )
                            }
                          >
                            {t('edits.action.submit')}
                          </button>
                        )}
                        {row.status === 'DRAFT' && (
                          <IconButton
                            icon="trash"
                            label={t('access.submissions.discardNamed', { name: name(row) })}
                            onClick={() => setDiscarding(row)}
                            size="sm"
                            side="bottom-end"
                            className={styles.dangerIcon}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
              {rows && !rows.length && (
                <tr>
                  <td colSpan={5} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t(filter ? 'edits.empty.filtered' : 'edits.empty.title')}</strong>
                      <p>{t('edits.empty.body')}</p>
                      <button type="button" className={button('primary')} onClick={() => navigate('buildings')}>
                        <Icon name="building" />
                        {t('edits.action.findBuilding')}
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        busy={busy}
        title={open ? name(open) : ''}
        eyebrow={open ? <Badge tone={statusTone(open.status)}>{t(`edits.status.${open.status}` as MessageKey)}</Badge> : undefined}
      >
        {open && (
          <div className={own.detail}>
            {open.status === 'REJECTED' && (
              <Banner tone="warning" title={t('edits.banner.rejectedTitle')}>
                {open.rejectionReason || t('edits.banner.rejected')}
                {open.reviewer ? ` · ${open.reviewer.name}` : ''}
              </Banner>
            )}
            {open.status === 'APPROVED' && open.reviewer && (
              <Banner tone="success">
                {t('edits.banner.approved', { name: open.reviewer.name, date: open.reviewedAt ? formatDateTime(open.reviewedAt) : '' })}
              </Banner>
            )}
            <EditDiff row={open} record={open.record} />
            {!open.record && <Empty />}
            {editable(open) && (
              <div className={own.actions}>
                <button type="button" className={button('secondary')} onClick={() => void openRecord(open)} disabled={busy}>
                  <Icon name="edit" />
                  {t('edits.action.fixData')}
                </button>
                <button type="button" className={button('secondary')} onClick={() => editShape(open)} disabled={busy}>
                  <Icon name="map" />
                  {t(open.entityType === 'road' ? 'edits.action.editLine' : 'edits.action.editShape')}
                </button>
                <button
                  type="button"
                  className={button('primary')}
                  disabled={busy}
                  onClick={() =>
                    void act(() => request(`/assessments/${open.id}/submit`, { method: 'POST' }), t('edits.notice.submittedNamed', { name: name(open) }))
                  }
                >
                  {t(open.status === 'REJECTED' ? 'edits.action.resubmit' : 'edits.action.submit')}
                </button>
              </div>
            )}
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={discarding !== null}
        busy={busy}
        title={t('access.submissions.discardTitle', { name: discarding ? name(discarding) : '' })}
        body={t('edits.discardBody')}
        confirmLabel={t('access.submissions.discard')}
        onConfirm={() => {
          const row = discarding;
          setDiscarding(null);
          if (row) void act(() => request(`/assessments/${row.id}`, { method: 'DELETE' }), t('access.submissions.discarded'));
        }}
        onCancel={() => setDiscarding(null)}
      />
    </div>
  );
}
