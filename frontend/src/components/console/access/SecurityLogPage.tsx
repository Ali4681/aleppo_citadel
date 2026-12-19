'use client';
/**
 * Security log (security.view): sign-ins, failed attempts, lockouts, password changes and account administration,
 * newest first, filtered by event type, e-mail or IP, and date range. IP addresses are shown here only.
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '../register/register.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Empty, Icon, IconButton, Skeleton, button, ui, type Tone } from '../ui';
import { Select } from '../Select';
import { DatePicker } from '../DatePicker';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, toLatinDigits } from '@/i18n/format';

type Event = {
  id: string;
  type: string;
  actorEmail: string | null;
  actorRole: string | null;
  email: string | null;
  ipAddress: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};
type Page = { data: Event[]; meta: { page: number; total: number; pages: number } };
const TYPES = [
  'LOGIN_SUCCEEDED',
  'LOGIN_FAILED',
  'ACCOUNT_LOCKED',
  'LOGIN_BLOCKED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET',
  'ACCOUNT_UNLOCKED',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_SUSPENDED',
  'USER_REACTIVATED',
  'ROLE_CREATED',
  'ROLE_UPDATED',
  'ROLE_DELETED',
  'NEIGHBORHOOD_CREATED',
  'NEIGHBORHOOD_UPDATED',
  'NEIGHBORHOOD_DELETED',
  'SETTINGS_UPDATED',
];
const tone = (type: string): Tone =>
  type === 'LOGIN_FAILED' || type === 'LOGIN_BLOCKED'
    ? 'warning'
    : type === 'ACCOUNT_LOCKED' || type === 'USER_SUSPENDED' || type.endsWith('DELETED')
      ? 'danger'
      : type === 'LOGIN_SUCCEEDED'
        ? 'success'
        : 'neutral';

export default function SecurityLogPage({ request }: PageProps) {
  const { t } = useI18n();
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTerm(toLatinDigits(search).trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const load = useCallback(() => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(page), limit: '25' });
    if (type) params.set('type', type);
    if (term) params.set('search', term);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    request<Page>(`/admin/security-events?${params}`)
      .then(setResult)
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')))
      .finally(() => setLoading(false));
  }, [from, page, request, t, term, to, type]);
  useEffect(() => {
    load();
  }, [load]);

  const detail = (event: Event) => {
    const d = event.details ?? {};
    if (typeof d.reason === 'string') return t(`access.security.reason.${d.reason}` as 'access.security.reason.wrong-password');
    if (typeof d.failures === 'number') return t('access.security.failures', { count: d.failures });
    if (typeof d.lockedUntil === 'string' && event.type !== 'ACCOUNT_UNLOCKED')
      return t('access.security.lockedUntil', { time: formatDateTime(d.lockedUntil) });
    if (d.passwordChangeRequired) return t('access.security.mustChange');
    return '';
  };

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('access.nav.security')}</h1>
          <p>{t('access.security.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} disabled={loading} variant="outline" side="bottom-end" />
        </div>
      </header>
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
      <section className={styles.tableCard} aria-label={t('access.nav.security')}>
        <div className={styles.toolbar}>
          <div className={styles.search}>
            <Icon name="search" />
            <label htmlFor="security-search" className={styles.srOnly}>
              {t('access.security.search')}
            </label>
            <input
              id="security-search"
              className={ui.input}
              type="search"
              dir="auto"
              placeholder={t('access.security.search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        <div className={styles.filters} role="group" aria-label={t('admin.filters.label')}>
          <div className={ui.field}>
            <label htmlFor="security-type">{t('access.security.type')}</label>
            <Select
              id="security-type"
              value={type}
              onChange={(event) => {
                setType(event.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: t('access.security.allTypes') },
                ...TYPES.map((value) => ({ value, label: dataLabel('access.security.event', value) })),
              ]}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="security-from">{t('access.security.from')}</label>
            <DatePicker
              id="security-from"
              value={from}
              max={to || undefined}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="security-to">{t('access.security.to')}</label>
            <DatePicker
              id="security-to"
              value={to}
              min={from || undefined}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
        <div className={styles.tableScroll} aria-busy={loading}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{t('access.nav.security')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('access.security.when')}</th>
                <th scope="col">{t('access.security.type')}</th>
                <th scope="col">{t('access.security.account')}</th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('access.security.by')}
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('access.security.ip')}
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('access.security.detail')}
                </th>
              </tr>
            </thead>
            <tbody>
              {!result
                ? Array.from({ length: 6 }, (_, index) => (
                    <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                      {Array.from({ length: 6 }, (__, cell) => (
                        <td key={cell}>
                          <Skeleton width="70%" />
                        </td>
                      ))}
                    </tr>
                  ))
                : result.data.map((event) => (
                    <tr key={event.id} className={styles.row}>
                      <td>
                        <time dateTime={event.createdAt} className={styles.date}>
                          {formatDateTime(event.createdAt)}
                        </time>
                      </td>
                      <td>
                        <Badge tone={tone(event.type)}>{dataLabel('access.security.event', event.type)}</Badge>
                      </td>
                      <td>{event.email ? <bdi dir="ltr">{event.email}</bdi> : <Empty />}</td>
                      <td className={styles.hideNarrow}>
                        {event.actorEmail && event.actorEmail !== event.email ? <bdi dir="ltr">{event.actorEmail}</bdi> : <Empty />}
                      </td>
                      <td className={styles.hideNarrow}>
                        {event.ipAddress ? (
                          <code dir="ltr" className={styles.code}>
                            {event.ipAddress}
                          </code>
                        ) : (
                          <Empty />
                        )}
                      </td>
                      <td className={styles.hideNarrow}>{detail(event) || <Empty />}</td>
                    </tr>
                  ))}
              {result && !result.data.length && (
                <tr>
                  <td colSpan={6} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t('access.security.empty')}</strong>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className={styles.pager}>
          <span className={ui.muted}>{t('admin.pager.shown', { shown: result?.data.length ?? 0, total: result?.meta.total ?? 0 })}</span>
          <div className={styles.pagerControls}>
            <button type="button" className={button('secondary', 'sm')} disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
              <Icon name="chevronRight" mirror />
              {t('admin.pager.previous')}
            </button>
            <span className={styles.pageNumber}>{t('admin.pager.page', { page, pages: Math.max(1, result?.meta.pages ?? 1) })}</span>
            <button
              type="button"
              className={button('secondary', 'sm')}
              disabled={page >= (result?.meta.pages ?? 1) || loading}
              onClick={() => setPage(page + 1)}
            >
              {t('admin.pager.next')}
              <Icon name="chevronLeft" mirror />
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
