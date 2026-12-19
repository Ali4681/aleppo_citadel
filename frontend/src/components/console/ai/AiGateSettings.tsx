'use client';
/**
 * Settings → AI photo checks (settings.manage): the building gate that refuses assessment photos which do not show a
 * building, before they are stored or analysed. Shows whether the gate is running, its threshold (saved on submit,
 * checked as typed and again by the API, written to the change log) and the log of refused uploads: who, when, the
 * score and why. The refused images themselves are never kept.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import styles from '../access/settings-form.module.css';
import settings from '../access/settings.module.css';
import gateStyles from './ai-gate.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Icon, Skeleton, button, ui } from '../ui';
import { SettingsSection } from '../access/SettingsSection';
import { useI18n } from '@/i18n/react';
import { formatDateTime, formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';

type Gate = {
  available: boolean;
  threshold: number;
  defaultThreshold: number;
  limits: { min: number; max: number };
  modelVersion: string | null;
  acceptPrompts: string[];
  rejectPrompts: string[];
  updatedAt: string | null;
  updatedBy: string | null;
};
type Rejection = {
  id: string;
  userName: string | null;
  userEmail: string | null;
  reason: string;
  score: number | null;
  threshold: number;
  topPrompt: string | null;
  createdAt: string;
};
type Page<T> = { data: T[]; meta: { page: number; limit: number; total: number; pages: number } };
const REASONS = ['clip', 'too_small', 'blank', 'too_dark'] as const;
const PAGE_SIZE = 10;

export default function AiGateSettings({ request, notify }: Pick<PageProps, 'request' | 'notify'>) {
  const { t } = useI18n();
  const [gate, setGate] = useState<Gate | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<Page<Rejection> | null>(null);
  const [logError, setLogError] = useState('');
  const [page, setPage] = useState(1);
  const [loadingLog, setLoadingLog] = useState(false);

  const adopt = useCallback((next: Gate) => {
    setGate(next);
    setDraft(String(next.threshold));
  }, []);
  const load = useCallback(() => {
    request<Gate>('/ai/gate')
      .then(adopt)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [adopt, request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const loadLog = useCallback(() => {
    setLoadingLog(true);
    setLogError('');
    request<Page<Rejection>>(`/ai/gate/rejections?page=${page}&limit=${PAGE_SIZE}`)
      .then(setLog)
      .catch((reason: unknown) => setLogError(reason instanceof Error ? reason.message : t('admin.error.server')))
      .finally(() => setLoadingLog(false));
  }, [page, request, t]);
  useEffect(() => {
    loadLog();
  }, [loadLog]);

  const value = draft.trim() === '' ? Number.NaN : parseLocalizedNumber(draft);
  const limits = gate?.limits ?? { min: 0.05, max: 0.95 };
  const invalid = !Number.isFinite(value) || value < limits.min || value > limits.max;
  const dirty = Boolean(gate) && !invalid && Math.round(value * 100) / 100 !== gate!.threshold;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (invalid) {
      setError(t('aiGate.range', { min: formatNumber(limits.min, { maximumFractionDigits: 2 }), max: formatNumber(limits.max, { maximumFractionDigits: 2 }) }));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const saved = await request<Gate>('/ai/gate', { method: 'PATCH', body: JSON.stringify({ threshold: value }) });
      adopt(saved);
      notify(t('aiGate.saved', { value: formatNumber(saved.threshold, { maximumFractionDigits: 2 }) }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };

  const score = (raw: number | null) => (raw == null ? '—' : formatNumber(raw, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const reasonLabel = (reason: string) => t(`aiGate.reasons.${(REASONS as readonly string[]).includes(reason) ? reason : 'clip'}` as 'aiGate.reasons.clip');

  return (
    <SettingsSection
      id="settings-ai-gate"
      title={t('aiGate.title')}
      description={t('aiGate.description')}
      aside={
        gate && (
          <div className={gateStyles.status}>
            {gate.available ? (
              <Badge tone="success">
                <Icon name="shield" />
                {t('aiGate.on')}
              </Badge>
            ) : (
              <Badge tone="warning">
                <Icon name="alert" />
                {t('aiGate.off')}
              </Badge>
            )}
            <p className={settings.count}>
              {gate.updatedAt && gate.updatedBy
                ? t('aiGate.changed', { name: gate.updatedBy, date: formatDateTime(gate.updatedAt) })
                : t('aiGate.defaultInUse')}
            </p>
          </div>
        )
      }
    >
      {!gate ? (
        <div className={styles.block}>
          <Skeleton width="50%" />
          <Skeleton height={80} />
        </div>
      ) : (
        <>
          <form onSubmit={save} noValidate className={styles.form}>
            {!gate.available && (
              <div className={styles.block}>
                <Banner tone="warning" title={t('aiGate.offTitle')}>
                  {t('aiGate.offBody')}
                </Banner>
              </div>
            )}
            {error && (
              <div className={styles.block}>
                <Banner tone="danger" onDismiss={() => setError('')}>
                  {error}
                </Banner>
              </div>
            )}
            <div className={styles.block}>
              <div className={gateStyles.field}>
                <label htmlFor="ai-gate-threshold">{t('aiGate.threshold')}</label>
                <input
                  id="ai-gate-threshold"
                  className={ui.input}
                  dir="ltr"
                  inputMode="decimal"
                  value={draft}
                  aria-invalid={invalid || undefined}
                  aria-describedby="ai-gate-threshold-help"
                  onChange={(event) => setDraft(toLatinDigits(event.target.value))}
                />
                <small id="ai-gate-threshold-help" data-error={invalid ? '' : undefined}>
                  {invalid
                    ? t('aiGate.range', {
                        min: formatNumber(limits.min, { maximumFractionDigits: 2 }),
                        max: formatNumber(limits.max, { maximumFractionDigits: 2 }),
                      })
                    : t('aiGate.thresholdHelp', { value: formatNumber(gate.defaultThreshold, { maximumFractionDigits: 2 }) })}
                </small>
              </div>
              {gate.modelVersion && (
                <p className={styles.muted}>
                  {t('aiGate.model', { version: gate.modelVersion, building: gate.acceptPrompts.length, other: gate.rejectPrompts.length })}
                </p>
              )}
            </div>
            <div className={`${styles.foot} ${styles.footRule}`}>
              <span className={styles.muted} role="status">
                {dirty ? t('access.settings.unsaved') : ''}
              </span>
              <div className={styles.footActions}>
                {dirty && (
                  <button type="button" className={button('secondary')} onClick={() => adopt(gate)} disabled={busy}>
                    {t('estimate.settings.undo')}
                  </button>
                )}
                <button type="submit" className={button('primary')} disabled={busy || !dirty} aria-busy={busy}>
                  {busy ? t('common.saving') : t('aiGate.save')}
                </button>
              </div>
            </div>
          </form>

          <div className={styles.block}>
            <div className={gateStyles.logHead}>
              <h3 id="ai-gate-log">{t('aiGate.logTitle')}</h3>
              <button type="button" className={button('ghost', 'sm')} onClick={loadLog} disabled={loadingLog}>
                <Icon name="refresh" />
                {t('admin.refresh')}
              </button>
            </div>
            <p className={styles.muted}>{t('aiGate.logHelp')}</p>
            {logError && (
              <Banner
                tone="danger"
                onDismiss={() => setLogError('')}
                action={
                  <button type="button" className={button('secondary', 'sm')} onClick={loadLog}>
                    {t('admin.retry')}
                  </button>
                }
              >
                {logError}
              </Banner>
            )}
            {!log ? (
              <>
                <Skeleton height={16} />
                <Skeleton height={16} />
                <Skeleton height={16} />
              </>
            ) : log.data.length === 0 ? (
              <div className={gateStyles.empty}>
                <strong>{t('aiGate.emptyTitle')}</strong>
                <span>{t('aiGate.emptyBody')}</span>
              </div>
            ) : (
              <>
                <div className={gateStyles.scroll} aria-busy={loadingLog}>
                  <table className={gateStyles.table} aria-labelledby="ai-gate-log">
                    <thead>
                      <tr>
                        <th scope="col">{t('aiGate.when')}</th>
                        <th scope="col">{t('aiGate.user')}</th>
                        <th scope="col" className={gateStyles.end}>
                          {t('aiGate.score')}
                        </th>
                        <th scope="col" className={gateStyles.hideNarrow}>
                          {t('aiGate.reason')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {log.data.map((row) => (
                        <tr key={row.id}>
                          <td className={gateStyles.figure}>
                            <bdi>{formatDateTime(row.createdAt)}</bdi>
                          </td>
                          <td>
                            <div className={gateStyles.who}>
                              <strong>{row.userName ?? row.userEmail ?? t('aiGate.unknownUser')}</strong>
                              {row.userName && row.userEmail ? (
                                <span>
                                  <bdi dir="ltr">{row.userEmail}</bdi>
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className={`${gateStyles.end} ${gateStyles.figure}`}>
                            <bdi dir="ltr">{score(row.score)}</bdi>
                            {row.score != null && (
                              <span className={ui.muted}>
                                {' '}
                                / <bdi dir="ltr">{score(row.threshold)}</bdi>
                              </span>
                            )}
                          </td>
                          <td className={gateStyles.hideNarrow}>
                            <div className={gateStyles.why}>
                              {reasonLabel(row.reason)}
                              {row.topPrompt ? (
                                <span>
                                  {t('aiGate.closest')} <bdi dir="ltr">{row.topPrompt}</bdi>
                                </span>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {log.meta.pages > 1 && (
                  <div className={gateStyles.pager}>
                    <span className={ui.muted}>{t('admin.pager.shown', { shown: log.data.length, total: log.meta.total })}</span>
                    <div className={gateStyles.pagerControls}>
                      <button type="button" className={button('secondary', 'sm')} disabled={page <= 1 || loadingLog} onClick={() => setPage(page - 1)}>
                        <Icon name="chevronRight" mirror />
                        {t('admin.pager.previous')}
                      </button>
                      <span className={ui.muted}>{t('admin.pager.page', { page, pages: log.meta.pages })}</span>
                      <button
                        type="button"
                        className={button('secondary', 'sm')}
                        disabled={page >= log.meta.pages || loadingLog}
                        onClick={() => setPage(page + 1)}
                      >
                        {t('admin.pager.next')}
                        <Icon name="chevronLeft" mirror />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </SettingsSection>
  );
}
