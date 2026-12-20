'use client';
/**
 * Pending review (assessments.approve): the queue of submitted assessments in the reviewer's neighbourhoods, oldest
 * first, with the reviewed ones under their own tabs. Opening one shows the record's current value next to the
 * proposal, the photos, and two actions: approve (the changes are applied to the record) or reject with a reason.
 * Nobody reviews their own assessment (the API refuses it too).
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Empty, Icon, IconButton, Skeleton, button, cx, ui } from '../ui';
import Dialog from '../../admin/Dialog';
import AiReview, { type AiFields } from './AiReview';
import EstimateBox from '../estimate/EstimateBox';
import EditDiff from '../edits/EditDiff';
import type { EstimateResult } from '@/lib/estimate';
import { FIELD_LABEL, TYPE_LABEL, changeSummary, changeValue, fieldLabelOf, rowTitle, statusTone, type AssessmentRow } from './shared';
import { useI18n } from '@/i18n/react';
import { isSystemAdmin } from '../session';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, formatNumber, isolate } from '@/i18n/format';

type Tab = 'SUBMITTED' | 'APPROVED' | 'REJECTED';
type Detail = AssessmentRow & AiFields & { record: Record<string, unknown> | null; estimate?: EstimateResult | null; conflicts?: string[] };
const TABS: Tab[] = ['SUBMITTED', 'APPROVED', 'REJECTED'];
/** Which kind of request the queue lists: everything, damage assessments, or data editors' edits. */
type KindFilter = '' | 'DAMAGE' | 'DATA_EDIT';
const KINDS: { id: KindFilter; label: 'edits.filter.all' | 'edits.filter.damage' | 'edits.filter.dataEdits' }[] = [
  { id: '', label: 'edits.filter.all' },
  { id: 'DAMAGE', label: 'edits.filter.damage' },
  { id: 'DATA_EDIT', label: 'edits.filter.dataEdits' },
];

/** Tells every open 3D map that a data edit was approved, so it redraws that building or road now (VoxelCity). */
function announceApproved(entityType: string, record: Record<string, unknown>) {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('aleppo-map');
  channel.postMessage({ type: 'data-edit-approved', entityType, record });
  channel.close();
}

export default function ReviewPage({ request, user, notify, refreshCounts, select, navigate, can }: PageProps) {
  const { t, language } = useI18n();
  const [tab, setTab] = useState<Tab>('SUBMITTED');
  const [kind, setKind] = useState<KindFilter>(() => {
    const value = typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('kind');
    return value === 'DAMAGE' || value === 'DATA_EDIT' ? value : '';
  });
  const [rows, setRows] = useState<AssessmentRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Detail | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(() => {
    setError('');
    request<{ data: AssessmentRow[]; meta: { total: number; pages: number } }>(`/assessments?status=${tab}&page=${page}&limit=25${kind ? `&kind=${kind}` : ''}`)
      .then((result) => {
        setRows(result.data);
        setTotal(result.meta.total);
        setPages(Math.max(1, result.meta.pages));
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [kind, page, request, t, tab]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);

  const show = async (row: AssessmentRow) => {
    setActionError('');
    setReason('');
    setReasonError('');
    setRejecting(false);
    try {
      setOpen(await request<Detail>(`/assessments/${row.id}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.server'));
    }
  };
  const decide = async (approve: boolean) => {
    if (!open) return;
    if (!approve && reason.trim().length < 3) {
      setReasonError(t('access.review.reasonRequired'));
      document.getElementById('review-reason')?.focus();
      return;
    }
    setBusy(true);
    setActionError('');
    // A data edit whose record changed since submission: the reviewer saw the warning and approves anyway.
    const force = approve && open.kind === 'DATA_EDIT' && Boolean(open.conflicts?.length);
    try {
      await request(`/assessments/${open.id}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: approve ? JSON.stringify(force ? { force: true } : {}) : JSON.stringify({ reason: reason.trim() }),
      });
      if (approve && open.kind === 'DATA_EDIT') {
        const path = open.entityType === 'road' ? 'roads' : 'buildings';
        void request<Record<string, unknown>>(`/assets/${path}/${encodeURIComponent(open.entityId)}`)
          .then((record) => announceApproved(open.entityType, record))
          .catch(() => undefined);
      }
      notify(t(approve ? 'access.review.approved' : 'access.review.rejected', { name: rowTitle(open, language, t) }));
      setOpen(null);
      refreshCounts();
      load();
    } catch (reason) {
      // The record changed while the dialog was open: show the differences and let the reviewer decide again.
      if ((reason as { status?: number }).status === 409 && open.kind === 'DATA_EDIT') {
        try {
          setOpen(await request<Detail>(`/assessments/${open.id}`));
        } catch {
          /* keep the dialog as it is */
        }
      }
      setActionError(reason instanceof Error ? reason.message : t('admin.error.action'));
    } finally {
      setBusy(false);
    }
  };

  // Four eyes: someone else decides a request; only system administrators may decide their own (the API enforces it).
  const admin = isSystemAdmin(user);
  const mine = (row: { author: { id: string } }) => row.author.id === user?.id;
  const blocked = (row: { author: { id: string }; status: string }) => row.status === 'SUBMITTED' && mine(row) && !admin;
  const own = open ? blocked(open) : false;
  const dataEdit = open?.kind === 'DATA_EDIT';
  const conflicts = (dataEdit && open?.status === 'SUBMITTED' && open.conflicts) || [];
  const keys = open ? Object.keys(open.changes) : [];
  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('access.nav.review')}</h1>
          <p>{t('access.review.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
        </div>
      </header>
      <div className={styles.tabs} role="tablist" aria-label={t('access.review.tabs')}>
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={styles.tab}
            onClick={() => {
              setTab(item);
              setPage(1);
            }}
          >
            {dataLabel('access.status', item)}
          </button>
        ))}
      </div>
      <div className={styles.quick} role="group" aria-label={t('edits.filter.label')}>
        {KINDS.map((item) => (
          <button
            key={item.id || 'all'}
            type="button"
            className={styles.quickButton}
            aria-pressed={kind === item.id}
            onClick={() => {
              setKind(item.id);
              setPage(1);
              const params = new URLSearchParams(window.location.search);
              if (item.id) params.set('kind', item.id);
              else params.delete('kind');
              window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
            }}
          >
            {t(item.label)}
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

      <section className={styles.tableCard} aria-label={t('access.nav.review')}>
        <div className={styles.tableScroll} aria-busy={!rows}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{t('access.nav.review')}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.nameHead}>
                  {t('access.review.record')}
                </th>
                <th scope="col">{t('access.review.changes')}</th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('access.review.author')}
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('admin.field.district')}
                </th>
                <th scope="col" className={cx(styles.hideNarrow, styles.numHead)}>
                  {t(tab === 'SUBMITTED' ? 'access.review.submittedAt' : 'access.review.reviewedAt')}
                </th>
                <th scope="col" className={styles.actionsHead}>
                  <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {!rows
                ? Array.from({ length: 5 }, (_, index) => (
                    <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                      {Array.from({ length: 6 }, (__, cell) => (
                        <td key={cell}>
                          <Skeleton width="60%" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((row) => (
                    <tr key={row.id} className={styles.row}>
                      <th scope="row" className={styles.nameCell}>
                        <button type="button" className={styles.rowLink} onClick={() => void show(row)}>
                          {rowTitle(row, language, t)}
                        </button>
                        <small>
                          {row.kind === 'DATA_EDIT' ? `${t('edits.kindLabel')} · ` : ''}
                          {t(TYPE_LABEL[row.entityType])}
                        </small>
                      </th>
                      <td>{changeSummary(row.changes, t, row)}</td>
                      <td className={styles.hideNarrow}>{row.author.name}</td>
                      <td className={styles.hideNarrow}>{row.district ?? <Empty />}</td>
                      <td className={cx(styles.hideNarrow, styles.num)}>
                        <span className={styles.date}>{formatDateTime((tab === 'SUBMITTED' ? row.submittedAt : row.reviewedAt) ?? row.updatedAt)}</span>
                      </td>
                      <td className={styles.actionsCell}>
                        {blocked(row) ? (
                          <span className={styles.waitingOther}>
                            <Badge tone="neutral">{t('access.review.waitingOther')}</Badge>
                            <button type="button" className={button('secondary', 'sm')} onClick={() => void show(row)}>
                              {t('access.review.view')}
                            </button>
                          </span>
                        ) : (
                          <button type="button" className={button(tab === 'SUBMITTED' ? 'primary' : 'secondary', 'sm')} onClick={() => void show(row)}>
                            {t(tab === 'SUBMITTED' ? 'access.review.open' : 'access.review.view')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
              {rows && !rows.length && (
                <tr>
                  <td colSpan={6} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t(tab === 'SUBMITTED' ? 'access.review.emptyTitle' : 'access.review.emptyDone')}</strong>
                      <p>{t(tab === 'SUBMITTED' ? 'access.review.emptyBody' : 'access.review.emptyDoneBody')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className={styles.pager}>
          <span className={ui.muted}>{t('access.review.count', { count: total })}</span>
          <div className={styles.pagerControls}>
            <button type="button" className={button('secondary', 'sm')} disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <Icon name="chevronRight" mirror />
              {t('admin.pager.previous')}
            </button>
            <span className={styles.pageNumber}>{t('admin.pager.page', { page, pages })}</span>
            <button type="button" className={button('secondary', 'sm')} disabled={page >= pages} onClick={() => setPage(page + 1)}>
              {t('admin.pager.next')}
              <Icon name="chevronLeft" mirror />
            </button>
          </div>
        </footer>
      </section>

      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        busy={busy}
        size="lg"
        title={open ? rowTitle(open, language, t) : ''}
        eyebrow={open ? `${open.kind === 'DATA_EDIT' ? `${t('edits.kindLabel')} · ` : ''}${t(TYPE_LABEL[open.entityType])}` : undefined}
        headerExtra={
          open ? (
            <span className={ui.muted}>
              {t('access.review.by', { name: isolate(open.author.name), date: open.submittedAt ? formatDateTime(open.submittedAt) : '' })}
            </span>
          ) : undefined
        }
      >
        {open && (
          <div className={styles.sheetForm}>
            <div className={styles.summaryRow}>
              <Badge tone={statusTone(open.status)}>{dataLabel('access.status', open.status)}</Badge>
              {open.district && <span className={ui.muted}>{open.district}</span>}
            </div>
            {conflicts.length > 0 && (
              <Banner tone="warning" title={t('edits.conflict.title')}>
                {t('edits.conflict.body', { fields: conflicts.map((key) => t(fieldLabelOf(open, key))).join(isolate('، ')) })}
              </Banner>
            )}
            {dataEdit && <EditDiff row={open} record={open.record} conflicts={conflicts} />}
            {!dataEdit && (
              <table className={access.diff}>
                <caption className={styles.srOnly}>{t('access.review.changes')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('console.building.diffField')}</th>
                    <th scope="col">{t('access.review.current')}</th>
                    <th scope="col">{t('access.review.proposed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {keys
                    .filter((key) => key !== 'photos')
                    .map((key) => (
                      <tr key={key}>
                        <th scope="row">{t(FIELD_LABEL[key] ?? 'admin.field.status')}</th>
                        <td>
                          {key === 'geometry'
                            ? t('access.assessment.locationCurrent')
                            : changeValue(key, (open.status === 'SUBMITTED' ? open.record?.[key] : open.baseline?.[key]) ?? null, t)}
                        </td>
                        <td data-changed="true">{changeValue(key, open.changes[key], t)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {open.entityType === 'building' &&
              !dataEdit &&
              (() => {
                const cost = open.record?.repairCost == null || open.record.repairCost === '' ? null : Number(open.record.repairCost);
                // "Use estimate" opens the building record with the official cost pre-filled; it is saved (and logged) there.
                const use =
                  (can('costs.edit') || can('buildings.edit')) && open.record
                    ? (amount: number, currency: string) => {
                        const building = open.record;
                        setOpen(null);
                        navigate('buildings');
                        select({ building: building as never, edit: true, prefill: { repairCost: String(amount), costCurrency: currency } });
                      }
                    : undefined;
                return (
                  <EstimateBox
                    result={open.estimate ?? null}
                    official={cost != null && Number.isFinite(cost) ? { amount: cost, currency: String(open.record?.costCurrency || 'USD') } : null}
                    onUse={use}
                    useHint={t('estimate.openToUse')}
                  />
                );
              })()}
            {!dataEdit && <AiReview assessment={open} />}
            {Array.isArray(open.changes.photos) && open.changes.photos.length > 0 && (
              <div>
                <strong>{t('access.assessment.photosLabel')}</strong>
                <div className={access.photos}>
                  {(open.changes.photos as { dataUrl: string; name?: string }[]).map((photo, index) => (
                    <a key={index} className={access.photo} href={photo.dataUrl} target="_blank" rel="noreferrer">
                      <img src={photo.dataUrl} alt={photo.name || t('access.assessment.photoAlt', { index: index + 1 })} />
                    </a>
                  ))}
                </div>
              </div>
            )}
            {open.status === 'REJECTED' && open.rejectionReason && (
              <div className={access.reason}>
                <strong>{t('access.assessment.rejectedBecause')}</strong>
                {open.rejectionReason}
              </div>
            )}
            {open.reviewer && open.status !== 'SUBMITTED' && (
              <p className={ui.muted}>
                {t('access.review.reviewedBy', { name: isolate(open.reviewer.name), date: open.reviewedAt ? formatDateTime(open.reviewedAt) : '' })}
              </p>
            )}
            {open.entityType === 'building' && (
              <button
                type="button"
                className={button('ghost', 'sm')}
                onClick={() => {
                  const building = open.record;
                  setOpen(null);
                  if (building) {
                    navigate('buildings');
                    select({ building: building as never, edit: false });
                  }
                }}
              >
                <Icon name="building" />
                {t('access.review.openRecord')}
              </button>
            )}
            {open.status === 'SUBMITTED' && (
              <>
                {own && (
                  <Banner tone="info">
                    <strong>{t('access.review.waitingOther')}</strong> {t('access.review.waitingOtherBody')}
                  </Banner>
                )}
                {admin && mine(open) && <Banner tone="info">{t('access.review.ownAdmin')}</Banner>}
                {rejecting && (
                  <div className={ui.field}>
                    <label htmlFor="review-reason">{t('access.review.reason')}</label>
                    <textarea
                      id="review-reason"
                      className={ui.input}
                      rows={3}
                      dir="auto"
                      maxLength={2000}
                      value={reason}
                      aria-invalid={reasonError ? true : undefined}
                      aria-describedby="review-reason-help"
                      onChange={(event) => {
                        setReason(event.target.value);
                        setReasonError('');
                      }}
                    />
                    <small id="review-reason-help" data-error={reasonError ? '' : undefined}>
                      {reasonError || t('access.review.reasonHelp')}
                    </small>
                  </div>
                )}
                {actionError && (
                  <Banner tone="danger" onDismiss={() => setActionError('')}>
                    {actionError}
                  </Banner>
                )}
                <div className={styles.sheetActions}>
                  <button type="button" className={button('secondary')} onClick={() => setOpen(null)} disabled={busy}>
                    {t(own ? 'common.close' : 'common.cancel')}
                  </button>
                  {own ? null : rejecting ? (
                    <button type="button" className={button('danger')} onClick={() => void decide(false)} disabled={busy}>
                      {t('access.review.confirmReject')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={button('dangerGhost')}
                      onClick={() => {
                        setRejecting(true);
                        window.requestAnimationFrame(() => document.getElementById('review-reason')?.focus());
                      }}
                      disabled={busy}
                    >
                      {t('access.review.reject')}
                    </button>
                  )}
                  {!own && !rejecting && (
                    <button type="button" className={button('primary')} onClick={() => void decide(true)} disabled={busy}>
                      <Icon name="check" />
                      {t(conflicts.length ? 'edits.conflict.approveAnyway' : 'access.review.approve')}
                    </button>
                  )}
                </div>
                {!own && <p className={ui.muted}>{t('access.review.approveNote', { count: formatNumber(keys.length) })}</p>}
              </>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
