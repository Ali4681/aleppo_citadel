'use client';
/**
 * Change log (DESIGN.md §11, §12): every create, edit, delete and restore, newest first, for administrators. Filters
 * (search, record type, action, date range) and the page live in the URL; each entry expands in place to show the
 * changed fields as before and after.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import styles from '../register/register.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Empty, Icon, IconButton, Kbd, Skeleton, button, cx, ui, type Tone } from '../ui';
import { Select } from '../Select';
import { DatePicker } from '../DatePicker';
import { useStoredState } from '../storage';
import { FIELDS } from '../../admin/model';
import { fieldLabel as buildingFieldLabel } from '../buildings/fields';
import type { EditableKind } from '../../admin/api';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatDateTime, formatNumber, toLatinDigits } from '@/i18n/format';

type Change = {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE' | 'SUBMIT' | 'APPROVE' | 'REJECT';
  entityType: string;
  entityId: string | null;
  actor: string | null;
  actorName: string | null;
  actorRole?: string | null;
  createdAt: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  building?: { name?: string | null; nameAr?: string | null; externalId?: string | null } | null;
  road?: { name?: string | null; nameAr?: string | null } | null;
};
type PageResult = { data: Change[]; meta?: { page: number; limit: number; total: number; pages: number } };
type Query = { q: string; entityType: string; action: string; from: string; to: string; page: number };

const TYPES: { id: string; label: MessageKey; kind?: EditableKind }[] = [
  { id: 'building', label: 'admin.section.buildings', kind: 'buildings' },
  { id: 'road', label: 'admin.section.roads', kind: 'roads' },
  { id: 'network', label: 'admin.section.networks', kind: 'networks' },
  { id: 'networkNode', label: 'admin.section.network-nodes', kind: 'network-nodes' },
  { id: 'networkSegment', label: 'admin.section.network-segments', kind: 'network-segments' },
  { id: 'cost_estimate_config', label: 'estimate.log.config' },
  { id: 'tower', label: 'telecom.towers.one' },
  { id: 'operator', label: 'telecom.operators.one' },
  { id: 'coverage_settings', label: 'telecom.settings.title' },
];
/** Settings entries of a feature that has since been removed: kept in the log, shown as settings, not offered as a filter. */
const RETIRED_TYPES = new Set(['priority_config', 'priority_evaluation']);
const ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'SUBMIT', 'APPROVE', 'REJECT'] as const;
const SKIP = new Set(['updatedAt', 'createdAt', 'geometry', 'minLongitude', 'maxLongitude', 'minLatitude', 'maxLatitude', 'id']);
const actionTone = (action: string): Tone =>
  action === 'DELETE' || action === 'REJECT'
    ? 'danger'
    : action === 'CREATE' || action === 'APPROVE'
      ? 'success'
      : action === 'RESTORE'
        ? 'info'
        : action === 'SUBMIT'
          ? 'warning'
          : 'neutral';
/** The role names stored with the entry (comma-separated keys), in the interface language. */
const roleLabel = (keys: string | null | undefined) =>
  keys
    ? keys
        .split(',')
        .filter(Boolean)
        .map((key) => dataLabel('access.roleName', key))
        .join(' · ')
    : '';
const EMPTY: Query = { q: '', entityType: '', action: '', from: '', to: '', page: 1 };

function readQuery(): Query {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') ?? '',
    entityType: params.get('type') ?? '',
    action: params.get('action') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
  };
}
function writeQuery(query: Query) {
  const params = new URLSearchParams(window.location.search);
  const set = (key: string, value: string, fallback = '') => {
    if (value && value !== fallback) params.set(key, value);
    else params.delete(key);
  };
  set('q', query.q);
  set('type', query.entityType);
  set('action', query.action);
  set('from', query.from);
  set('to', query.to);
  set('page', String(query.page), '1');
  window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
}

export default function ChangeLogPage({ request, can }: PageProps) {
  const admin = can('audit.view') || can('audit.view_own');
  const ownOnly = !can('audit.view');
  const { t, language } = useI18n();
  const [query, setQueryState] = useState<Query>(EMPTY);
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<PageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useStoredState('console.audit.filters', false);
  const searchRef = useRef<HTMLInputElement>(null);
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });

  useEffect(() => {
    const initial = readQuery();
    setQueryState(initial);
    setSearch(initial.q);
  }, []);
  const setQuery = useCallback(
    (patch: Partial<Query>) =>
      setQueryState((old) => {
        const next = { ...old, ...patch, page: patch.page ?? 1 };
        writeQuery(next);
        return next;
      }),
    [],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (toLatinDigits(search).trim() !== query.q) setQuery({ q: toLatinDigits(search).trim() });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query.q, search, setQuery]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]');
      if (event.code === 'Slash' && !typing && !document.querySelector('[role=dialog][aria-modal=true]')) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(query.page), limit: '25' });
    if (query.q) params.set('search', query.q);
    if (query.entityType) params.set('entityType', query.entityType);
    if (query.action) params.set('action', query.action);
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    try {
      setResult(await request<PageResult>(`/assets/audit?${params}`));
      setForbidden(false);
    } catch (reason) {
      if ((reason as { status?: number }).status === 403) setForbidden(true);
      else setError(reason instanceof Error ? reason.message : t('admin.error.server'));
    } finally {
      setLoading(false);
    }
  }, [query, request, t]);
  useEffect(() => {
    if (admin) void load();
    else {
      setForbidden(true);
      setLoading(false);
    }
  }, [admin, load]);

  const rows = result?.data ?? [];
  const total = Number(result?.meta?.total ?? rows.length);
  const pages = Math.max(1, Number(result?.meta?.pages ?? 1));
  const active = Number(Boolean(query.entityType)) + Number(Boolean(query.action)) + Number(Boolean(query.from)) + Number(Boolean(query.to));
  const filtered = Boolean(query.q || active);
  const toggle = (id: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const typeLabel = (type: string) =>
    t(TYPES.find((item) => item.id === type)?.label ?? (RETIRED_TYPES.has(type) ? 'access.nav.settings' : 'admin.audit.mapImport'));
  const unnamed = (type: string) => (type === 'building' ? t('admin.unnamed.building') : type === 'road' ? t('admin.unnamed.road') : typeLabel(type));
  const recordName = (change: Change) => {
    // Towers and operators carry their name in the record saved with the change (operators as nameEn / nameAr).
    const saved =
      change.entityType === 'tower' || change.entityType === 'operator'
        ? (((change as { after?: unknown; before?: unknown }).after ?? (change as { before?: unknown }).before) as {
            name?: string | null;
            nameEn?: string | null;
            nameAr?: string | null;
          } | null)
        : null;
    const snapshot = saved ? { name: saved.name ?? saved.nameEn ?? null, nameAr: saved.nameAr ?? null } : null;
    const record = change.building ?? change.road ?? snapshot;
    const name = record ? (language === 'en' ? record.name || record.nameAr : record.nameAr || record.name) : null;
    return name ? toLatinDigits(name) : null;
  };
  const label = (type: string, key: string): React.ReactNode => {
    const kind = TYPES.find((item) => item.id === type)?.kind;
    const fromBuilding = kind === 'buildings' ? buildingFieldLabel(key) : null;
    const field = kind ? FIELDS[kind].find((item) => item.key === key) : undefined;
    const message = fromBuilding ?? field?.label;
    return message ? t(message) : <code dir="ltr">{key}</code>;
  };
  const value = (raw: unknown) =>
    raw == null || raw === '' ? <Empty /> : typeof raw === 'object' ? <code dir="ltr">{JSON.stringify(raw)}</code> : toLatinDigits(String(raw));
  const changed = (change: Change) => {
    const before = change.before ?? {},
      after = change.after ?? {};
    return Object.keys({ ...before, ...after }).filter(
      (key) => !SKIP.has(key) && !key.startsWith('_') && JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null),
    );
  };

  if (forbidden)
    return (
      <div className={styles.listColumn}>
        <header className={styles.pageHeader}>
          <div>
            <h1>{t('admin.section.audit')}</h1>
            <p>{t('admin.description.audit')}</p>
          </div>
        </header>
        <Banner tone="info">{t('console.dashboard.changes.adminOnly')}</Banner>
      </div>
    );

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('admin.section.audit')}</h1>
          <p>{t(ownOnly ? 'access.audit.ownOnly' : 'admin.description.audit')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={() => void load()} disabled={loading} variant="outline" side="bottom-end" />
        </div>
      </header>
      {error && (
        <Banner
          tone="danger"
          onDismiss={() => setError('')}
          action={
            <button type="button" className={button('secondary', 'sm')} onClick={() => void load()}>
              {t('admin.retry')}
            </button>
          }
        >
          {error}
        </Banner>
      )}

      <section className={styles.tableCard} aria-label={t('admin.section.audit')}>
        <div className={styles.toolbar}>
          <div className={styles.search}>
            <Icon name="search" />
            <label htmlFor="audit-search" className={styles.srOnly}>
              {t('admin.search.label')}
            </label>
            <input
              id="audit-search"
              ref={searchRef}
              type="search"
              placeholder={t('console.audit.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <IconButton
                icon="close"
                label={t('console.search.clear')}
                onClick={() => {
                  setSearch('');
                  setQuery({ q: '' });
                  searchRef.current?.focus();
                }}
                size="sm"
              />
            ) : (
              <Kbd>/</Kbd>
            )}
          </div>
          <button
            type="button"
            className={cx(button('secondary'), styles.filtersButton)}
            aria-expanded={filtersOpen}
            aria-controls="audit-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <Icon name="filter" />
            {t('admin.filters.button')}
            {active > 0 && <span className={styles.quickCount}>{n(active)}</span>}
            <Icon name="chevronDown" className={cx(styles.filtersChevron, filtersOpen && styles.filtersChevronOpen)} />
          </button>
        </div>
        <div id="audit-filters" className={styles.filters} hidden={!filtersOpen} role="group" aria-label={t('admin.filters.label')}>
          <div className={ui.field}>
            <label htmlFor="audit-type">{t('console.audit.type')}</label>
            <Select
              id="audit-type"
              value={query.entityType}
              onChange={(event) => setQuery({ entityType: event.target.value })}
              options={[{ value: '', label: t('console.audit.allTypes') }, ...TYPES.map((item) => ({ value: item.id, label: t(item.label) }))]}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="audit-action">{t('admin.audit.action')}</label>
            <Select
              id="audit-action"
              value={query.action}
              onChange={(event) => setQuery({ action: event.target.value })}
              options={[
                { value: '', label: t('console.audit.allActions') },
                ...ACTIONS.map((action) => ({ value: action, label: dataLabel('admin.enum', action) })),
              ]}
            />
          </div>
          <div className={ui.field}>
            <label htmlFor="audit-from">{t('console.audit.from')}</label>
            <DatePicker id="audit-from" value={query.from} max={query.to || undefined} onChange={(event) => setQuery({ from: event.target.value })} />
          </div>
          <div className={ui.field}>
            <label htmlFor="audit-to">{t('console.audit.to')}</label>
            <DatePicker id="audit-to" value={query.to} min={query.from || undefined} onChange={(event) => setQuery({ to: event.target.value })} />
          </div>
          {active > 0 && (
            <button type="button" className={button('ghost', 'sm')} onClick={() => setQuery({ entityType: '', action: '', from: '', to: '' })}>
              {t('admin.filters.clearAll')}
            </button>
          )}
        </div>

        <div className={styles.tableScroll} aria-busy={loading}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{t('admin.section.audit')}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.expandHead}>
                  <span className={styles.srOnly}>{t('console.table.details')}</span>
                </th>
                <th scope="col">{t('admin.audit.action')}</th>
                <th scope="col" className={styles.nameHead}>
                  {t('console.audit.record')}
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('admin.users.user')}
                </th>
                <th scope="col" className={styles.numHead}>
                  {t('admin.audit.date')}
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && !result
                ? Array.from({ length: 8 }, (_, index) => (
                    <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                      <td />
                      <td>
                        <Skeleton width={64} height={20} />
                      </td>
                      <th scope="row">
                        <Skeleton width="60%" />
                      </th>
                      <td className={styles.hideNarrow}>
                        <Skeleton width="50%" />
                      </td>
                      <td>
                        <Skeleton width={110} />
                      </td>
                    </tr>
                  ))
                : rows.map((change) => {
                    const open = expanded.has(change.id),
                      fields = changed(change),
                      name = recordName(change);
                    return (
                      <Fragment key={change.id}>
                        <tr className={styles.row} data-open={open ? 'true' : undefined}>
                          <td className={styles.expandCell}>
                            <button
                              type="button"
                              className={styles.expandButton}
                              aria-expanded={open}
                              aria-controls={`change-${change.id}`}
                              aria-label={t('console.audit.showChange', { record: name || unnamed(change.entityType) })}
                              onClick={() => toggle(change.id)}
                            >
                              <Icon name="chevronDown" className={styles.rowChevron} />
                            </button>
                          </td>
                          <td>
                            <Badge tone={actionTone(change.action)}>{dataLabel('admin.enum', change.action)}</Badge>
                          </td>
                          <th scope="row" className={styles.nameCell}>
                            <span className={styles.rowTitle}>{name || unnamed(change.entityType)}</span>
                            <small>
                              <bdi dir="ltr">{toLatinDigits(String(change.building?.externalId || change.entityId || ''))}</bdi>{' '}
                              <span aria-hidden="true">/</span> {typeLabel(change.entityType)}
                            </small>
                          </th>
                          <td className={styles.hideNarrow}>
                            {change.actorName || change.actor || t('console.recent.system')}
                            {change.actorRole && <small className={ui.muted}>{roleLabel(change.actorRole)}</small>}
                          </td>
                          <td className={styles.num}>
                            <time dateTime={change.createdAt}>{formatDateTime(change.createdAt)}</time>
                          </td>
                        </tr>
                        {open && (
                          <tr id={`change-${change.id}`} className={styles.detailRow}>
                            <td colSpan={5}>
                              <div className={styles.rowDetails}>
                                <p className={cx(ui.muted, styles.changeWho)}>
                                  {t('console.audit.by', { who: change.actorName || change.actor || t('console.recent.system') })}
                                  {change.actorRole ? ` · ${roleLabel(change.actorRole)}` : ''}
                                </p>
                                {fields.length ? (
                                  <table className={styles.diff}>
                                    <thead>
                                      <tr>
                                        <th scope="col">{t('console.building.diffField')}</th>
                                        <th scope="col">{t('console.building.diffBefore')}</th>
                                        <th scope="col">{t('console.building.diffAfter')}</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {fields.map((key) => (
                                        <tr key={key}>
                                          <th scope="row">{label(change.entityType, key)}</th>
                                          <td dir="auto">
                                            <del>{value(change.before?.[key])}</del>
                                          </td>
                                          <td dir="auto">
                                            <ins>{value(change.after?.[key])}</ins>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                ) : (
                                  <p className={ui.muted}>
                                    {t(
                                      change.action === 'DELETE'
                                        ? 'console.audit.deleted'
                                        : change.action === 'RESTORE'
                                          ? 'console.audit.restored'
                                          : 'console.building.diffNone',
                                    )}
                                  </p>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
              {!loading && !rows.length && !error && (
                <tr>
                  <td colSpan={5} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t(filtered ? 'admin.empty.filteredTitle' : 'admin.audit.emptyTitle')}</strong>
                      <p>{t(filtered ? 'admin.audit.emptyFiltered' : 'admin.audit.emptyBody')}</p>
                      {filtered && (
                        <button
                          type="button"
                          className={button('secondary')}
                          onClick={() => {
                            setSearch('');
                            setQuery({ ...EMPTY });
                          }}
                        >
                          {t('admin.filters.clear')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className={styles.pager}>
          <span className={ui.muted}>{t('admin.pager.shown', { shown: rows.length, total })}</span>
          <div className={styles.pagerControls}>
            <button
              type="button"
              className={button('secondary', 'sm')}
              disabled={query.page <= 1 || loading}
              onClick={() => setQuery({ page: query.page - 1 })}
            >
              <Icon name="chevronRight" mirror />
              {t('admin.pager.previous')}
            </button>
            <span className={styles.pageNumber}>{t('admin.pager.page', { page: query.page, pages })}</span>
            <button
              type="button"
              className={button('secondary', 'sm')}
              disabled={query.page >= pages || loading}
              onClick={() => setQuery({ page: query.page + 1 })}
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
