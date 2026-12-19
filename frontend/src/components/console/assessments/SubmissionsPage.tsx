'use client';
/**
 * My submissions (assessments.submit): the engineer's own assessments under four tabs: drafts, submitted (waiting for
 * review), approved, and rejected with the reviewer's reason. Drafts can be edited, submitted or discarded; a rejected
 * assessment can be edited and submitted again. Submitted and approved ones are read-only.
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Count, Empty, Icon, IconButton, Skeleton, button, cx, ui } from '../ui';
import { ConfirmDialog } from '../../admin/Dialog';
import { TYPE_LABEL, changeSummary, rowTitle, statusTone, type AssessmentRow } from './shared';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, formatNumber } from '@/i18n/format';

type Tab = AssessmentRow['status'];
const TABS: Tab[] = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'];

export default function SubmissionsPage({ request, notify, assess, refreshCounts }: PageProps) {
  const { t, language } = useI18n();
  const [tab, setTab] = useState<Tab>('DRAFT');
  const [rows, setRows] = useState<AssessmentRow[] | null>(null);
  const [counts, setCounts] = useState<Record<Tab, number> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState<AssessmentRow | null>(null);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (value && TABS.includes(value)) setTab(value);
  }, []);
  const load = useCallback(() => {
    setError('');
    Promise.all([
      request<{ data: AssessmentRow[] }>(`/assessments?mine=true&status=${tab}&limit=100`),
      request<{ mine: Record<Tab, number> }>('/assessments/counts'),
    ])
      .then(([result, all]) => {
        setRows(result.data);
        setCounts(all.mine);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t, tab]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  // The sheet closes in the console; reload when the window regains focus after it.
  useEffect(() => {
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const choose = (next: Tab) => {
    setTab(next);
    const params = new URLSearchParams(window.location.search);
    params.set('tab', next);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
  };
  const act = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
      notify(message);
      refreshCounts();
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
    } finally {
      setBusy(false);
    }
  };
  const edit = (row: AssessmentRow) => assess({ entityType: row.entityType, entity: { id: row.entityId, ...(row.building ?? {}) }, assessmentId: row.id });

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('access.nav.submissions')}</h1>
          <p>{t('access.submissions.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
          <button type="button" className={button('primary')} onClick={() => assess()}>
            <Icon name="plus" />
            {t('access.assessment.new')}
          </button>
        </div>
      </header>
      <div className={styles.tabs} role="tablist" aria-label={t('access.submissions.tabs')}>
        {TABS.map((item) => (
          <button key={item} type="button" role="tab" aria-selected={tab === item} className={styles.tab} onClick={() => choose(item)}>
            {dataLabel('access.status', item)}{' '}
            {counts && <Count value={formatNumber(counts[item])} active={tab === item || (item === 'REJECTED' && counts[item] > 0)} />}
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

      <section className={styles.tableCard} aria-label={t('access.nav.submissions')}>
        <div className={styles.tableScroll} aria-busy={!rows}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{dataLabel('access.status', tab)}</caption>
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
                        <span className={styles.rowTitle}>{rowTitle(row, language, t)}</span>
                        <small>
                          {t(TYPE_LABEL[row.entityType])}
                          {row.district ? ` · ${row.district}` : ''}
                        </small>
                      </th>
                      <td>
                        {changeSummary(row.changes, t)}
                        {row.status === 'REJECTED' && row.rejectionReason && (
                          <div className={access.reason}>
                            <strong>{t('access.assessment.rejectedBecause')}</strong>
                            {row.rejectionReason}
                            {row.reviewer && <small className={ui.muted}> · {row.reviewer.name}</small>}
                          </div>
                        )}
                      </td>
                      <td className={styles.hideNarrow}>
                        <Badge tone={statusTone(row.status)}>{dataLabel('access.status', row.status)}</Badge>
                      </td>
                      <td className={cx(styles.hideNarrow, styles.num)}>
                        <span className={styles.date}>{formatDateTime(row.reviewedAt ?? row.submittedAt ?? row.updatedAt)}</span>
                      </td>
                      <td className={styles.actionsCell}>
                        {(row.status === 'DRAFT' || row.status === 'REJECTED') && (
                          <IconButton
                            icon="edit"
                            label={t('access.submissions.editNamed', { name: rowTitle(row, language, t) })}
                            onClick={() => edit(row)}
                            size="sm"
                            side="bottom-end"
                          />
                        )}
                        {row.status === 'DRAFT' && (
                          <button
                            type="button"
                            className={button('secondary', 'sm')}
                            disabled={busy}
                            onClick={() =>
                              void act(
                                () => request(`/assessments/${row.id}/submit`, { method: 'POST' }),
                                t('access.assessment.submitted', { name: rowTitle(row, language, t) }),
                              )
                            }
                          >
                            {t('access.assessment.submit')}
                          </button>
                        )}
                        {row.status === 'DRAFT' && (
                          <IconButton
                            icon="trash"
                            label={t('access.submissions.discardNamed', { name: rowTitle(row, language, t) })}
                            onClick={() => setDiscarding(row)}
                            size="sm"
                            side="bottom-end"
                            className={styles.dangerIcon}
                          />
                        )}
                        {row.status !== 'DRAFT' && row.status !== 'REJECTED' && <Empty />}
                      </td>
                    </tr>
                  ))}
              {rows && !rows.length && (
                <tr>
                  <td colSpan={5} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t('access.submissions.emptyTitle', { status: dataLabel('access.status', tab) })}</strong>
                      <p>{t(tab === 'DRAFT' ? 'access.submissions.emptyDraft' : 'access.submissions.emptyBody')}</p>
                      {tab === 'DRAFT' && (
                        <button type="button" className={button('primary')} onClick={() => assess()}>
                          <Icon name="plus" />
                          {t('access.assessment.new')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <ConfirmDialog
        open={discarding !== null}
        busy={busy}
        title={t('access.submissions.discardTitle', { name: discarding ? rowTitle(discarding, language, t) : '' })}
        body={t('access.submissions.discardBody')}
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
