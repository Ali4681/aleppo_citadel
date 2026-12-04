'use client';
/**
 * Dashboard card "Intervention priorities": the top 20 buildings in the person's neighbourhoods by priority score
 * (GET /priorities, dashboard.view), each with its score, a bar split by criterion, a one-line reason and "view on
 * map". The score suggests an order; people decide, and the card says so.
 */
import { useCallback, useEffect, useState } from 'react';
import styles from './priority.module.css';
import dash from '../dashboard/dashboard.module.css';
import type { PageProps } from '../AdminConsole';
import { Banner, Icon, IconButton, Skeleton, button, cx } from '../ui';
import { ContributionBar, CriteriaLegend, points, useReason } from './parts';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, toLatinDigits } from '@/i18n/format';
import type { JobStatus, PriorityRow, Weights } from '@/lib/priority';

type Ranking = { data: PriorityRow[]; total: number; weights: Weights; consistencyRatio: number; computedAt: string | null; job: JobStatus };
const LIMIT = 20;

export default function PriorityCard({ request, openMap, navigate, select, download, can }: Pick<PageProps, 'request' | 'openMap' | 'navigate' | 'select' | 'download' | 'can'>) {
  const { t, language } = useI18n();
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const reason = useReason();
  const load = useCallback(() => {
    setError('');
    request<Ranking>(`/priorities?limit=${LIMIT}`).then(setRanking).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t]);
  useEffect(() => { load(); }, [load]);
  // While the background batch runs (after a weights change), check again shortly.
  useEffect(() => { if (!ranking?.job.running) return; const timer = window.setTimeout(load, 2500); return () => window.clearTimeout(timer); }, [load, ranking]);

  const name = (row: PriorityRow) => {
    const own = language === 'en' ? row.building.name || row.building.nameAr : row.building.nameAr || row.building.name;
    if (own) return toLatinDigits(own);
    return row.building.use && row.building.use !== 'OTHER' ? t('admin.unnamed.buildingOfUse', { use: dataLabel('admin.enum', row.building.use) }) : t('admin.unnamed.building');
  };
  const exportCsv = async () => {
    setExporting(true); setError('');
    try { await download('/priorities/export/priorities.csv', 'priorities.csv'); } catch (reason) { setError(reason instanceof Error ? reason.message : t('console.dashboard.exportError')); } finally { setExporting(false); }
  };

  return <section className={dash.card} aria-labelledby="dash-priority">
    <header className={dash.cardHead}>
      <h2 id="dash-priority">{t('priority.title')}</h2>
      <div className={styles.actions}>
        {can('export') && ranking && ranking.total > 0 && <button type="button" className={button('ghost', 'sm')} onClick={() => void exportCsv()} disabled={exporting} aria-busy={exporting}><Icon name="download" />{exporting ? t('console.dashboard.exporting') : t('priority.card.export')}</button>}
        {can('buildings.view') && ranking && ranking.total > LIMIT && <button type="button" className={dash.link} onClick={() => navigate('buildings', { sort: 'priority' })}>{t('priority.card.all')}</button>}
      </div>
    </header>
    <div className={cx(dash.cardBody, styles.root)}>
      {error && <Banner tone="danger" onDismiss={() => setError('')} action={<button type="button" className={button('secondary', 'sm')} onClick={load}>{t('admin.retry')}</button>}>{error}</Banner>}
      <p className={styles.note}><Icon name="info" />{t('priority.suggestion')}</p>
      {!ranking ? <div className={dash.skeletonStack}>{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} height={20} />)}</div>
        : ranking.data.length === 0 ? <div className={styles.empty}><strong>{t('priority.card.emptyTitle')}</strong><p>{t('priority.card.emptyBody')}</p></div>
        : <>
          <div className={styles.head}>
            <p className={styles.muted}>{t('priority.card.caption', { count: ranking.data.length })}</p>
            <span className={styles.muted} role="status">{ranking.job.running ? t('priority.card.recomputing') : ranking.computedAt ? t('priority.card.computedAt', { date: formatDateTime(ranking.computedAt) }) : null}</span>
          </div>
          <CriteriaLegend />
          <ol className={styles.list} aria-label={t('priority.card.tableCaption')}>
            {ranking.data.map((row) => {
              const title = name(row), why = reason(row);
              return <li key={row.buildingId}>
                <span className={styles.rank}><bdi>{row.rank}</bdi></span>
                <div className={styles.name}>
                  {can('buildings.view') ? <button type="button" onClick={() => { navigate('buildings'); select({ building: { ...row.building, id: row.buildingId } as never, edit: false }); }}>{title}</button> : <strong>{title}</strong>}
                  <span className={styles.reason} title={why}>{why}</span>
                </div>
                <ContributionBar score={row.score} contributions={row.contributions} focusable />
                <span className={cx(styles.score, styles.scoreCell)}><bdi dir="ltr">{points(row.score)}</bdi></span>
                <IconButton icon="locate" label={t('console.dashboard.top.viewOnMap', { name: title })} onClick={() => openMap(row.building.externalId || undefined)} size="sm" side="bottom-end" disabled={!row.building.externalId || !can('map.view')} />
              </li>;
            })}
          </ol>
        </>}
    </div>
  </section>;
}
