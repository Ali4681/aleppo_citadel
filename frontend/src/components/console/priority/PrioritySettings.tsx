'use client';
/**
 * Settings → Priority weights (settings.manage). The ten pairwise comparisons of the AHP matrix on Saaty's 1–9
 * scale (upper triangle; the rest is reciprocal) and the usage importance table. Weights and the consistency ratio
 * update as the comparisons change; saving is offered only below CR 0.10, the most inconsistent comparisons are
 * named with a consistent value to apply, and the API checks everything again. After a save every score is
 * recomputed in the background; the status line follows it.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import styles from './priority.module.css';
import settings from '../access/settings.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Icon, Skeleton, button, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, formatNumber, formatPercent, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';
import { BUILDING_USES, CRITERIA, CRITERION_HELP, CRITERION_LABEL, CR_LIMIT, PAIRS, SAATY, ahp, inconsistentPairs, saatyText, type InconsistentPair, type JobStatus, type PriorityConfig, type UsageTable } from '@/lib/priority';

export function SettingsSection({ id, title, description, aside, children }: { id: string; title: string; description: string; aside?: ReactNode; children: ReactNode }) {
  return <section className={settings.section} aria-labelledby={id}>
    <div className={settings.intro}><h2 id={id}>{title}</h2><p>{description}</p>{aside}</div>
    <div className={settings.card}>{children}</div>
  </section>;
}

/** The row the migration seeds (backend 20261204120000_intervention_priority). */
const DEFAULT_CONFIG_ID = 'a0000000-0000-4000-8000-000000000001';
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const ratio = (value: number) => formatNumber(value, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export default function PrioritySettings({ request, notify }: Pick<PageProps, 'request' | 'notify'>) {
  const { t } = useI18n();
  const [config, setConfig] = useState<PriorityConfig | null>(null);
  const [comparisons, setComparisons] = useState<number[]>([]);
  const [usage, setUsage] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [serverPairs, setServerPairs] = useState<InconsistentPair[] | null>(null);
  const [busy, setBusy] = useState(false);

  const adopt = useCallback((next: PriorityConfig) => {
    setConfig(next); setComparisons(next.comparisons); setServerPairs(null);
    setUsage(Object.fromEntries(BUILDING_USES.map((use) => [use, String(next.usage[use] ?? '')])));
  }, []);
  const load = useCallback(() => { request<PriorityConfig>('/priorities/config').then(adopt).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('admin.error.server'))); }, [adopt, request, t]);
  useEffect(() => { load(); }, [load]);
  // Follow the background recompute after a save.
  useEffect(() => {
    if (!config?.job.running && !config?.job.queued) return;
    const timer = window.setTimeout(() => { request<PriorityConfig>('/priorities/config').then((next) => setConfig((old) => (old ? { ...old, job: next.job } : next))).catch(() => undefined); }, 2000);
    return () => window.clearTimeout(timer);
  }, [config, request]);

  const live = useMemo(() => (comparisons.length === PAIRS.length ? ahp(comparisons) : null), [comparisons]);
  const pairs = useMemo(() => (live && !live.consistent ? inconsistentPairs(comparisons) : []), [comparisons, live]);
  const flagged = new Set((serverPairs ?? pairs).map((pair) => pair.index));
  const usageValues = BUILDING_USES.map((use) => ({ use, raw: usage[use] ?? '', value: parseLocalizedNumber(usage[use] ?? '') }));
  const usageInvalid = (raw: string, value: number) => raw.trim() === '' || !Number.isFinite(value) || value < 0 || value > 1;
  const usageOk = usageValues.every(({ raw, value }) => !usageInvalid(raw, value));
  const dirty = Boolean(config) && (comparisons.some((value, index) => !same(value, config!.comparisons[index])) || usageValues.some(({ use, value }) => !same(value, config!.usage[use as keyof UsageTable])));

  const setPair = (index: number, value: number) => { setServerPairs(null); setComparisons((old) => old.map((current, i) => (i === index ? value : current))); };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!live?.consistent || !usageOk) return;
    setBusy(true); setError('');
    try {
      const body = { comparisons, usage: Object.fromEntries(usageValues.map(({ use, value }) => [use, value])) };
      const saved = await request<{ config: Omit<PriorityConfig, 'job'>; job: JobStatus }>('/priorities/config', { method: 'PATCH', body: JSON.stringify(body) });
      adopt({ ...saved.config, job: saved.job });
      notify(t('priority.settings.saved'));
    } catch (reason) {
      const body = (reason as { body?: { code?: string; pairs?: InconsistentPair[] } }).body;
      if (body?.code === 'INCONSISTENT' && body.pairs) setServerPairs(body.pairs);
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally { setBusy(false); }
  };
  const recompute = async () => {
    try { const job = await request<JobStatus>('/priorities/recompute', { method: 'POST' }); setConfig((old) => (old ? { ...old, job: { ...job, running: true } } : old)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('admin.error.action')); }
  };

  const label = (index: number) => { const [i, j] = PAIRS[index]; return t('priority.settings.pair', { a: t(CRITERION_LABEL[CRITERIA[i]]), b: t(CRITERION_LABEL[CRITERIA[j]]) }); };
  const option = (index: number, value: number) => {
    const [i, j] = PAIRS[index];
    if (same(value, 1)) return t('priority.settings.equal');
    return t('priority.settings.more', { name: t(CRITERION_LABEL[CRITERIA[value > 1 ? i : j]]), value: saatyText(value) });
  };
  const job = config?.job;
  const jobLine = !job ? null : job.running || job.queued ? t('priority.settings.jobRunning') : job.error ? t('priority.settings.jobError') : job.scored != null && job.finishedAt ? t('priority.settings.jobDone', { count: job.scored, date: formatDateTime(job.finishedAt) }) : null;

  return <SettingsSection id="settings-priority" title={t('priority.settings.title')} description={t('priority.settings.help')}
    aside={config && <p className={settings.count}>{config.createdAt && (config.changedByName || (config.changedByEmail && config.id !== DEFAULT_CONFIG_ID)) ? t('priority.settings.lastChange', { name: config.changedByName || config.changedByEmail!, date: formatDateTime(config.createdAt) }) : t('priority.settings.neverChanged')}</p>}>
    {!config || !live ? <div className={styles.block}><Skeleton width="50%" /><Skeleton height={120} /></div> : <form onSubmit={save} noValidate className={styles.form}>
      {error && <div className={styles.block}><Banner tone="danger" onDismiss={() => setError('')}>{error}</Banner></div>}

      <div className={styles.block}>
        <h3>{t('priority.settings.comparisons')}</h3>
        <p className={styles.muted}>{t('priority.settings.scale')}</p>
      </div>
      <ul className={styles.pairs}>
        {PAIRS.map((_, index) => <li key={index} className={styles.pair} data-flagged={flagged.has(index) ? '' : undefined}>
          <label htmlFor={`ahp-${index}`}>{label(index)}</label>
          <select id={`ahp-${index}`} className={ui.input} value={String(SAATY.findIndex((value) => same(value, comparisons[index])))} aria-invalid={flagged.has(index) || undefined}
            onChange={(event) => setPair(index, SAATY[Number(event.target.value)])}>
            {SAATY.map((value, position) => <option key={position} value={position}>{option(index, value)}</option>)}
          </select>
        </li>)}
      </ul>

      <div className={styles.block}>
        <h3>{t('priority.settings.weights')}</h3>
        <ul className={styles.weights}>
          {CRITERIA.map((criterion) => <li key={criterion} title={t(CRITERION_HELP[criterion])}>
            <span><i className={styles.swatch} data-criterion={criterion} aria-hidden="true" />{t(CRITERION_LABEL[criterion])}</span>
            <span className={styles.track} aria-hidden="true"><span className={styles.segment} data-criterion={criterion} style={{ inlineSize: `${live.weights[criterion] * 100}%` }} /></span>
            <span className={styles.figure}><bdi dir="ltr">{formatPercent(live.weights[criterion] * 100, undefined, 1)}</bdi></span>
          </li>)}
        </ul>
        <div className={styles.cr} role="status">
          <span>{t('priority.settings.cr')}</span>
          <span className={styles.figure}><bdi dir="ltr">{ratio(live.consistencyRatio)}</bdi></span>
          <Badge tone={live.consistent ? 'success' : 'danger'}>{t(live.consistent ? 'priority.settings.consistent' : 'priority.settings.inconsistent')}</Badge>
          <span className={styles.muted}>{t('priority.settings.crLimit', { limit: formatNumber(CR_LIMIT, { minimumFractionDigits: 2 }) })}</span>
        </div>
        {(serverPairs ?? pairs).length > 0 && <Banner tone="warning" title={t('priority.settings.inconsistentTitle')}>
          <ul className={styles.suggestions}>{(serverPairs ?? pairs).map((pair) => <li key={pair.index}>
            <span>{t('priority.settings.suggestion', { a: t(CRITERION_LABEL[pair.a]), b: t(CRITERION_LABEL[pair.b]), given: saatyText(pair.given), suggested: saatyText(pair.suggested) })}</span>
            <button type="button" className={button('secondary', 'sm')} onClick={() => setPair(pair.index, pair.suggested)}>{t('priority.settings.apply', { value: saatyText(pair.suggested) })}</button>
          </li>)}</ul>
        </Banner>}
      </div>

      <div className={styles.block}>
        <h3>{t('priority.settings.usage')}</h3>
        <p className={styles.muted}>{t('priority.settings.usageHelp')}</p>
        <div className={styles.usage}>
          {usageValues.map(({ use, raw, value }) => {
            const bad = usageInvalid(raw, value);
            return <div key={use} className={ui.field}>
              <label htmlFor={`usage-${use}`}>{dataLabel('admin.enum', use)}</label>
              <input id={`usage-${use}`} className={ui.input} dir="ltr" inputMode="decimal" value={raw} aria-invalid={bad || undefined} aria-describedby={bad ? `usage-${use}-error` : undefined}
                onChange={(event) => setUsage((old) => ({ ...old, [use]: toLatinDigits(event.target.value) }))} />
              <small id={`usage-${use}-error`} data-error={bad ? '' : undefined}>{bad ? t('priority.settings.usageError') : ''}</small>
            </div>;
          })}
        </div>
      </div>

      <div className={styles.foot}>
        <span className={styles.muted} role="status">{jobLine}</span>
        <div className={styles.footActions}>
          {!dirty && <button type="button" className={button('ghost', 'sm')} onClick={() => void recompute()} disabled={Boolean(job?.running)}><Icon name="refresh" />{t('priority.settings.recompute')}</button>}
          {dirty && <span className={styles.muted}>{t('priority.settings.unsaved')}</span>}
          {dirty && <button type="button" className={button('secondary')} onClick={() => adopt(config)} disabled={busy}>{t('priority.settings.revert')}</button>}
          <button type="submit" className={button('primary')} disabled={busy || !dirty || !live.consistent || !usageOk} aria-busy={busy}>{busy ? t('common.saving') : t('priority.settings.save')}</button>
        </div>
      </div>
    </form>}
  </SettingsSection>;
}
