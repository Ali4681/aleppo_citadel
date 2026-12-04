'use client';
/**
 * Pieces of the intervention priority shared by the dashboard card, the building panel and the evaluation tool:
 * the stacked contribution bar (with a hover/focus tooltip and a text alternative), the criteria legend, the one-line
 * reason and the breakdown table. Text never wears a criterion colour; the swatch beside it carries identity.
 */
import styles from './priority.module.css';
import { cx } from '../ui';
import { useI18n } from '@/i18n/react';
import { formatDateTime, formatNumber, formatPercent } from '@/i18n/format';
import { CRITERIA, CRITERION_HELP, CRITERION_LABEL, reasonKeys, type Criterion, type PriorityRow, type Weights } from '@/lib/priority';

export const points = (value: number) => formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function CriteriaLegend({ className }: { className?: string }) {
  const { t } = useI18n();
  return <ul className={cx(styles.legend, className)} aria-label={t('priority.bar.legend')}>
    {CRITERIA.map((criterion) => <li key={criterion}><i className={styles.swatch} data-criterion={criterion} aria-hidden="true" />{t(CRITERION_LABEL[criterion])}</li>)}
  </ul>;
}

/** The score as one bar on a 0–100 track, split by criterion. Keyboard users reach the tooltip through `focusable`. */
export function ContributionBar({ score, contributions, focusable = false }: { score: number; contributions: Record<Criterion, number>; focusable?: boolean }) {
  const { t, language } = useI18n();
  const parts = CRITERIA.filter((criterion) => contributions[criterion] > 0);
  const label = t('priority.bar.label', { score: points(score), parts: parts.map((criterion) => t('priority.bar.part', { criterion: t(CRITERION_LABEL[criterion]), points: points(contributions[criterion]) })).join(language === 'en' ? ', ' : '، ') });
  return <div className={styles.barCell} tabIndex={focusable ? 0 : undefined} role="img" aria-label={label}>
    <span className={styles.bar} aria-hidden="true">
      {parts.map((criterion) => <span key={criterion} className={styles.segment} data-criterion={criterion} style={{ inlineSize: `${contributions[criterion]}%` }} />)}
    </span>
    <span className={styles.tip} aria-hidden="true">
      {parts.map((criterion) => <span key={criterion}><i className={styles.swatch} data-criterion={criterion} />{t(CRITERION_LABEL[criterion])}<bdi>{points(contributions[criterion])}</bdi></span>)}
    </span>
  </div>;
}

/** "Severe damage · School · Near a main road". */
export function useReason() {
  const { t } = useI18n();
  return (row: Parameters<typeof reasonKeys>[0]) => reasonKeys(row).map((key) => t(key)).join(' · ');
}

/** Score, rank, bar, reason and the table of value × weight = points for one building. */
export function Breakdown({ row, weights, rank, total }: { row: PriorityRow; weights: Weights; rank?: number; total?: number }) {
  const { t } = useI18n();
  const reason = useReason()(row);
  return <div className={styles.root}>
    <div className={styles.summary}>
      <span className={styles.scoreBig}><bdi>{points(row.score)}</bdi></span>
      <span className={styles.muted}>{t('priority.outOf')}</span>
      {rank != null && total != null && <span className={styles.muted}>{t('priority.rank', { rank, total })}</span>}
    </div>
    <ContributionBar score={row.score} contributions={row.contributions} />
    <CriteriaLegend />
    {reason && <p className={styles.reason} title={reason}>{reason}</p>}
    <table className={styles.table}>
      <caption className={styles.srOnly}>{t('priority.panelTitle')}</caption>
      <thead><tr><th scope="col">{t('priority.panel.criterion')}</th><th scope="col" className={styles.end}>{t('priority.panel.value')}</th><th scope="col" className={styles.end}>{t('priority.panel.weight')}</th><th scope="col" className={styles.end}>{t('priority.panel.points')}</th></tr></thead>
      <tbody>{CRITERIA.map((criterion) => <tr key={criterion} title={t(CRITERION_HELP[criterion])}>
        <th scope="row"><i className={styles.swatch} data-criterion={criterion} aria-hidden="true" />{t(CRITERION_LABEL[criterion])}</th>
        <td><bdi dir="ltr">{formatNumber(row.values[criterion], { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi></td>
        <td><bdi dir="ltr">{formatPercent(weights[criterion] * 100, undefined, 1)}</bdi></td>
        <td><bdi dir="ltr">{points(row.contributions[criterion])}</bdi></td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">{t('priority.panel.total')}</th><td /><td /><td><bdi dir="ltr">{points(row.score)}</bdi></td></tr></tfoot>
    </table>
    <ul className={styles.facts}>
      <li>{t(row.nearMajorRoad ? 'priority.panel.nearRoad' : 'priority.panel.farRoad')}</li>
      {!row.costKnown && <li>{t('priority.panel.costUnknown')}</li>}
      <li>{t('priority.panel.computedAt', { date: formatDateTime(row.computedAt) })}</li>
    </ul>
  </div>;
}
