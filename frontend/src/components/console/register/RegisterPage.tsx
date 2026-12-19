'use client';
/**
 * A register list (List pattern, DESIGN.md §12) for any record kind: page header, dismissible source note, collapsible
 * KPI strip, quick filters with counts, search, a filters panel that opens and closes, the table with inline row
 * expansion and sortable heads, pagination, and the detail panel. Filters, sort and page live in the URL. What differs
 * per kind (columns, KPIs, quick filters, details) comes from its RegisterConfig (registers.tsx).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './register.module.css';
import { Badge, Banner, Collapsible, Empty, Icon, IconButton, Kbd, Skeleton, button, cx, ui } from '../ui';
import { Select } from '../Select';
import { useStoredState } from '../storage';
import type { PageProps } from '../AdminConsole';
import BuildingPanel from '../buildings/BuildingPanel';
import type { Building } from '../buildings/fields';
import RecordPanel from './RecordPanel';
import CreateRecordSheet from '../forms/CreateRecordSheet';
import { ConfirmDialog } from '../../admin/Dialog';
import { CONDITIONS, ENDPOINTS, STATUSES, kindCopy, recordTitle, statusTone } from '../../admin/model';
import type { Asset, EditableKind } from '../../admin/api';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey, type MessageParams } from '@/i18n/translate';
import { formatNumber, formatPercent, isolate, toLatinDigits } from '@/i18n/format';

export type Facets = { quick: Record<string, number>; deleted: number; total: number; filled: Record<string, number> };
export type Ctx = { t: (key: MessageKey, params?: MessageParams) => string; language: string; n: (value: number) => string };
export type Column = {
  key: string;
  label: MessageKey;
  sort?: string;
  cell: (record: Asset, ctx: Ctx) => ReactNode;
  className?: Array<'hideNarrow' | 'hideWithPanel' | 'num' | 'damageCell'>;
};
export type Kpi = { label: MessageKey; value: (facets: Facets) => number | undefined; note: MessageKey; percent?: number; quick?: string };
export type RegisterConfig = {
  kind: EditableKind;
  title: MessageKey;
  description: MessageKey;
  sourceNote?: MessageKey;
  facets: boolean;
  sortable: boolean;
  conditionFilter: boolean;
  districtFilter: boolean;
  quick: { id: string; label: MessageKey }[];
  kpis: Kpi[];
  columns: Column[];
  details: (record: Asset, ctx: Ctx) => [MessageKey, ReactNode][];
};
export type Selection = { building: Building; edit: boolean; prefill?: Record<string, string> } | null;
type PageResult = { data: Asset[]; meta?: { page: number; limit: number; total: number; pages: number } };
type Query = {
  q: string;
  quick: string;
  status: string;
  condition: string;
  district: string;
  deleted: boolean;
  sort: string;
  order: 'asc' | 'desc';
  page: number;
};

const LIMIT = 20;
const EMPTY: Query = { q: '', quick: 'all', status: '', condition: '', district: '', deleted: false, sort: 'updatedAt', order: 'desc', page: 1 };
const PAGE_PARAMS = ['q', 'quick', 'status', 'condition', 'district', 'deleted', 'sort', 'order', 'page', 'new'];

function readQuery(): Query {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') ?? '',
    quick: params.get('quick') ?? 'all',
    status: params.get('status') ?? '',
    condition: params.get('condition') ?? '',
    district: params.get('district') ?? '',
    deleted: params.get('deleted') === '1',
    sort: params.get('sort') ?? 'updatedAt',
    order: params.get('order') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Number(params.get('page')) || 1),
  };
}
function writeQuery(query: Query) {
  const params = new URLSearchParams(window.location.search);
  const set = (key: string, value: string, fallback: string) => {
    if (value && value !== fallback) params.set(key, value);
    else params.delete(key);
  };
  set('q', query.q, '');
  set('quick', query.quick, 'all');
  set('status', query.status, '');
  set('condition', query.condition, '');
  set('district', query.district, '');
  set('deleted', query.deleted ? '1' : '', '');
  set('sort', query.sort, 'updatedAt');
  set('order', query.order, 'desc');
  set('page', String(query.page), '1');
  const search = params.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}`);
}
export const clearPageParams = (params: URLSearchParams) => {
  for (const key of PAGE_PARAMS) params.delete(key);
  return params;
};

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = matchMedia('(min-width: 1280px)');
    const sync = () => setWide(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return wide;
}

export default function RegisterPage({
  config,
  request,
  can,
  access,
  selection,
  select,
  notify,
  assess,
  openMap,
  headerExtra,
}: PageProps & { config: RegisterConfig; headerExtra?: ReactNode }) {
  const { t, language } = useI18n();
  const { kind } = config;
  const wide = useWide();
  const [query, setQueryState] = useState<Query>(EMPTY);
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<PageResult | null>(null);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useStoredState(`console.${kind}.filters`, false);
  const [noteDismissed, setNoteDismissed] = useStoredState(`console.banner.${kind}-source`, false);
  const [local, setLocal] = useState<{ record: Asset; edit: boolean } | null>(null);
  const [pending, setPending] = useState<Asset | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Only the newest load may set the table: the first render loads the defaults before the URL's query arrives. */
  const loadSeq = useRef(0);
  const copy = kindCopy(kind);
  const canCreate = can(kind === 'buildings' ? 'buildings.edit' : kind === 'roads' ? 'roads.edit' : 'networks.edit');
  const canEditAny = canCreate || (kind === 'buildings' && (can('costs.edit') || can('heritage.edit')));
  const canDelete = can('records.delete');
  const assessable =
    kind === 'buildings'
      ? 'building'
      : kind === 'roads'
        ? 'road'
        : kind === 'network-nodes'
          ? 'networkNode'
          : kind === 'network-segments'
            ? 'networkSegment'
            : null;
  const canAssess = Boolean(assessable) && can('assessments.submit') && !canCreate;
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const ctx: Ctx = { t, language, n };
  // Buildings share the console's selection (the palette and the map open them); other kinds keep their own.
  const current = kind === 'buildings' ? (selection ? { record: selection.building as Asset, edit: selection.edit, prefill: selection.prefill } : null) : local;
  const choose = (next: { record: Asset; edit: boolean } | null) => {
    if (kind === 'buildings') select(next ? { building: next.record as Building, edit: next.edit } : null);
    else setLocal(next);
  };

  useEffect(() => {
    const initial = readQuery();
    setQueryState(initial);
    setSearch(initial.q);
    if (new URLSearchParams(window.location.search).get('new') === '1' && canCreate) setCreating(true);
  }, []);
  /** The create sheet lives in the URL (?new=1) while it is open, so a refresh or a shared link reopens it. */
  const openCreate = (open: boolean) => {
    setCreating(open);
    const params = new URLSearchParams(window.location.search);
    if (open) params.set('new', '1');
    else params.delete('new');
    const search = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}`);
  };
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
    const seq = ++loadSeq.current;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(query.page), limit: String(LIMIT) });
    if (config.sortable) {
      params.set('sort', query.sort);
      params.set('order', query.order);
    }
    if (query.q) params.set('search', query.q);
    if (query.quick !== 'all' && config.quick.length) params.set('quick', query.quick);
    if (query.status) params.set('status', query.status);
    if (query.condition && config.conditionFilter) params.set('condition', query.condition);
    if (query.district.trim() && config.districtFilter) params.set('district', query.district.trim());
    if (query.deleted) params.set('includeDeleted', 'true');
    try {
      const [page, counts] = await Promise.all([
        request<PageResult>(`/assets/${ENDPOINTS[kind]}?${params}`),
        config.facets
          ? request<Facets>(`/assets/${ENDPOINTS[kind]}/facets${query.q ? `?search=${encodeURIComponent(query.q)}` : ''}`).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (seq !== loadSeq.current) return;
      setResult(page);
      if (counts) setFacets(counts);
    } catch (reason) {
      if (seq === loadSeq.current) setError(reason instanceof Error ? reason.message : t('admin.error.server'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [config, kind, query, request, t]);
  useEffect(() => {
    void load();
  }, [load]);

  const title = (record: Asset) => recordTitle(t, language, kind, record);
  const rows = result?.data ?? [];
  const total = Number(result?.meta?.total ?? rows.length);
  const pages = Math.max(1, Number(result?.meta?.pages ?? 1));
  const activeFilters = Number(Boolean(query.status)) + Number(Boolean(query.condition)) + Number(Boolean(query.district)) + Number(query.deleted);
  const filtered = Boolean(query.q || activeFilters || query.quick !== 'all');
  const clearFilters = () => {
    setSearch('');
    setQuery({ q: '', quick: 'all', status: '', condition: '', district: '', deleted: false });
  };
  const toggleRow = (id: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const sortBy = (key: string) => setQuery({ sort: key, order: query.sort === key && query.order === 'desc' ? 'asc' : 'desc', page: 1 });
  const docked = wide;
  const nameSort = kind === 'networks' ? (language === 'en' ? 'name' : 'nameAr') : language === 'en' ? 'name' : 'nameAr';
  const cls = (names?: Column['className']) => cx(...(names ?? []).map((name) => styles[name]));

  const removeOrRestore = async (record: Asset) => {
    const restoring = Boolean(record.deletedAt);
    setBusy(true);
    try {
      await request(`/assets/${ENDPOINTS[kind]}/${encodeURIComponent(String(record.id))}${restoring ? '/restore' : ''}`, {
        method: restoring ? 'PATCH' : 'DELETE',
      });
      notify(t(restoring ? 'admin.notice.restored' : 'admin.notice.deleted', { name: title(record) }));
      if (current?.record.id === record.id) choose(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  const head = (key: string, label: MessageKey, sort?: string, className?: string) => {
    if (!sort || !config.sortable)
      return (
        <th key={key} scope="col" className={className}>
          {t(label)}
        </th>
      );
    const active = query.sort === sort;
    return (
      <th key={key} scope="col" className={className} aria-sort={active ? (query.order === 'asc' ? 'ascending' : 'descending') : undefined}>
        <button type="button" className={styles.sortButton} onClick={() => sortBy(sort)}>
          {t(label)}
          <Icon name={active ? (query.order === 'asc' ? 'sortUp' : 'sortDown') : 'sort'} className={cx(styles.sortIcon, active && styles.sortActive)} />
        </button>
      </th>
    );
  };
  const columns = config.columns;
  const colSpan = columns.length + 3;
  const skeleton = Array.from({ length: 8 }, (_, index) => (
    <tr key={`skeleton-${index}`} className={styles.skeletonRow} aria-hidden="true">
      <td />
      <th scope="row">
        <Skeleton width="70%" />
        <Skeleton width="40%" height={10} />
      </th>
      {columns.map((column) => (
        <td key={column.key} className={cls(column.className)}>
          <Skeleton width="60%" />
        </td>
      ))}
      <td />
    </tr>
  ));
  const showSkeleton = loading && !result;
  const kpis = config.kpis;

  return (
    <div className={styles.page} data-panel={current && docked ? 'open' : undefined}>
      <div className={styles.listColumn}>
        <header className={styles.pageHeader}>
          <div>
            <h1>{t(config.title)}</h1>
            <p>{t(config.description)}</p>
          </div>
          <div className={styles.headerActions}>
            <IconButton icon="refresh" label={t('admin.refresh')} onClick={() => void load()} disabled={loading} variant="outline" side="bottom-end" />
            {canCreate && (
              <button type="button" className={button('primary')} onClick={() => openCreate(true)}>
                <Icon name="plus" />
                {t(copy.add)}
              </button>
            )}
            {canAssess && kind === 'buildings' && (
              <button type="button" className={button('primary')} onClick={() => assess()}>
                <Icon name="plus" />
                {t('access.assessment.new')}
              </button>
            )}
          </div>
        </header>
        {headerExtra}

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
        {config.sourceNote && !noteDismissed && (
          <Banner tone="info" onDismiss={() => setNoteDismissed(true)}>
            {t(config.sourceNote)}
          </Banner>
        )}

        {kpis.length > 0 && (
          <Collapsible id={`${kind}.kpi`} persist level={2} title={t('console.buildings.kpi.title')} className={styles.kpiBlock}>
            <dl className={styles.kpis}>
              {kpis.map((kpi) => {
                const value = facets ? kpi.value(facets) : undefined;
                return (
                  <div key={kpi.label} className={styles.kpi}>
                    <dt>{t(kpi.label)}</dt>
                    <dd>{!facets ? <Skeleton width={72} height={24} /> : value == null ? <Empty /> : <bdi className={styles.kpiValue}>{n(value)}</bdi>}</dd>
                    <dd className={styles.kpiNote}>{kpi.percent == null ? t(kpi.note) : t(kpi.note, { percent: isolate(formatPercent(kpi.percent)) })}</dd>
                  </div>
                );
              })}
            </dl>
          </Collapsible>
        )}

        <section className={styles.tableCard} aria-label={t('admin.table.caption', { section: t(config.title) })}>
          {config.quick.length > 0 && (
            <div className={styles.quick} role="group" aria-label={t('console.buildings.quick.label')}>
              {config.quick.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={query.quick === item.id}
                  className={styles.quickButton}
                  onClick={() => setQuery({ quick: item.id })}
                >
                  {t(item.label)}
                  {facets?.quick[item.id] != null && <span className={styles.quickCount}>{n(facets.quick[item.id])}</span>}
                </button>
              ))}
            </div>
          )}

          <div className={styles.toolbar}>
            <div className={styles.search}>
              <Icon name="search" />
              <label htmlFor={`${kind}-search`} className={styles.srOnly}>
                {t('admin.search.label')}
              </label>
              <input
                id={`${kind}-search`}
                ref={searchRef}
                type="search"
                placeholder={t('console.buildings.searchPlaceholder')}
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
              aria-controls={`${kind}-filters`}
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <Icon name="filter" />
              {t('admin.filters.button')}
              {activeFilters > 0 && <span className={styles.quickCount}>{n(activeFilters)}</span>}
              <Icon name="chevronDown" className={cx(styles.filtersChevron, filtersOpen && styles.filtersChevronOpen)} />
            </button>
          </div>

          <div id={`${kind}-filters`} className={styles.filters} hidden={!filtersOpen} role="group" aria-label={t('admin.filters.label')}>
            <div className={ui.field}>
              <label htmlFor={`${kind}-filter-status`}>{t('admin.field.status')}</label>
              <Select
                id={`${kind}-filter-status`}
                value={query.status}
                onChange={(event) => setQuery({ status: event.target.value })}
                options={[{ value: '', label: t('admin.filters.allStatuses') }, ...STATUSES.map((value) => ({ value, label: dataLabel('admin.enum', value) }))]}
              />
            </div>
            {config.conditionFilter && (
              <div className={ui.field}>
                <label htmlFor={`${kind}-filter-condition`}>{t('admin.table.condition')}</label>
                <Select
                  id={`${kind}-filter-condition`}
                  value={query.condition}
                  onChange={(event) => setQuery({ condition: event.target.value })}
                  options={[
                    { value: '', label: t('console.buildings.allConditions') },
                    ...CONDITIONS.map((value) => ({ value, label: dataLabel('admin.enum', value) })),
                  ]}
                />
              </div>
            )}
            {config.districtFilter && (
              <div className={ui.field}>
                <label htmlFor={`${kind}-filter-district`}>{t('admin.field.district')}</label>
                <input
                  id={`${kind}-filter-district`}
                  className={ui.input}
                  value={query.district}
                  onChange={(event) => setQuery({ district: event.target.value })}
                />
              </div>
            )}
            {canDelete && (
              <label className={styles.check}>
                <input type="checkbox" checked={query.deleted} onChange={(event) => setQuery({ deleted: event.target.checked })} />
                {t('admin.filters.includeDeleted')}
              </label>
            )}
            {activeFilters > 0 && (
              <button type="button" className={button('ghost', 'sm')} onClick={() => setQuery({ status: '', condition: '', district: '', deleted: false })}>
                {t('admin.filters.clearAll')}
              </button>
            )}
          </div>

          {!filtersOpen && activeFilters > 0 && (
            <div className={styles.chips} aria-label={t('admin.filters.active')}>
              {query.status && (
                <span className={styles.chip}>
                  {t('admin.filters.statusChip', { status: dataLabel('admin.enum', query.status) })}
                  <IconButton
                    icon="close"
                    size="sm"
                    label={t('admin.filters.removeStatus', { status: dataLabel('admin.enum', query.status) })}
                    onClick={() => setQuery({ status: '' })}
                  />
                </span>
              )}
              {query.condition && (
                <span className={styles.chip}>
                  {t('console.buildings.conditionChip', { condition: dataLabel('admin.enum', query.condition) })}
                  <IconButton icon="close" size="sm" label={t('console.buildings.removeCondition')} onClick={() => setQuery({ condition: '' })} />
                </span>
              )}
              {query.district && (
                <span className={styles.chip}>
                  {t('console.buildings.districtChip', { district: query.district })}
                  <IconButton icon="close" size="sm" label={t('console.buildings.removeDistrict')} onClick={() => setQuery({ district: '' })} />
                </span>
              )}
              {query.deleted && (
                <span className={styles.chip}>
                  {t('admin.filters.deletedChip')}
                  <IconButton icon="close" size="sm" label={t('admin.filters.removeDeleted')} onClick={() => setQuery({ deleted: false })} />
                </span>
              )}
            </div>
          )}

          <div className={styles.tableScroll} aria-busy={loading}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{t('admin.table.caption', { section: t(config.title) })}</caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.expandHead}>
                    <span className={styles.srOnly}>{t('console.table.details')}</span>
                  </th>
                  {head('name', 'admin.table.asset', nameSort, styles.nameHead)}
                  {columns.map((column) => head(column.key, column.label, column.sort, cls(column.className)))}
                  <th scope="col" className={styles.actionsHead}>
                    <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {showSkeleton
                  ? skeleton
                  : rows.map((record) => {
                      const id = String(record.id),
                        open = expanded.has(id),
                        name = title(record),
                        selected = current?.record.id === record.id;
                      return [
                        <tr
                          key={id}
                          className={styles.row}
                          data-selected={selected ? 'true' : undefined}
                          data-deleted={record.deletedAt ? 'true' : undefined}
                          data-open={open ? 'true' : undefined}
                        >
                          <td className={styles.expandCell}>
                            <button
                              type="button"
                              className={styles.expandButton}
                              aria-expanded={open}
                              aria-controls={`row-${id}`}
                              aria-label={t('console.table.expandRow', { name })}
                              onClick={() => toggleRow(id)}
                            >
                              <Icon name="chevronDown" className={styles.rowChevron} />
                            </button>
                          </td>
                          <th scope="row" className={styles.nameCell}>
                            {record.deletedAt ? (
                              <span className={styles.rowTitle}>{name}</span>
                            ) : (
                              <button type="button" className={styles.rowLink} onClick={() => choose({ record, edit: false })}>
                                {name}
                              </button>
                            )}
                            <small>
                              <bdi dir="ltr">{toLatinDigits(String(record.externalId || record.id))}</bdi>
                            </small>
                          </th>
                          {columns.map((column) => (
                            <td key={column.key} className={cls(column.className)}>
                              {column.cell(record, ctx)}
                            </td>
                          ))}
                          <td className={styles.actionsCell}>
                            {record.deletedAt ? (
                              canDelete && (
                                <IconButton
                                  icon="restore"
                                  label={t('console.buildings.restoreNamed', { name })}
                                  onClick={() => setPending(record)}
                                  size="sm"
                                  side="bottom-end"
                                />
                              )
                            ) : (
                              <>
                                {canAssess && assessable && (
                                  <IconButton
                                    icon="plus"
                                    label={t('access.assessment.newNamed', { name })}
                                    onClick={() => assess({ entityType: assessable, entity: record as never })}
                                    size="sm"
                                    side="bottom-end"
                                  />
                                )}
                                {canEditAny && (
                                  <IconButton
                                    icon="edit"
                                    label={t('console.buildings.editNamed', { name })}
                                    onClick={() => choose({ record, edit: true })}
                                    size="sm"
                                    side="bottom-end"
                                  />
                                )}
                                {canDelete && (
                                  <IconButton
                                    icon="trash"
                                    label={t('console.buildings.deleteNamed', { name })}
                                    onClick={() => setPending(record)}
                                    size="sm"
                                    side="bottom-end"
                                    className={styles.dangerIcon}
                                  />
                                )}
                              </>
                            )}
                          </td>
                        </tr>,
                        open && (
                          <tr key={`${id}-details`} id={`row-${id}`} className={styles.detailRow}>
                            <td colSpan={colSpan}>
                              <div className={styles.rowDetails}>
                                <dl>
                                  {config.details(record, ctx).map(([label, value]) => (
                                    <div key={label}>
                                      <dt>{t(label)}</dt>
                                      <dd>{value ?? <Empty />}</dd>
                                    </div>
                                  ))}
                                </dl>
                                {!record.deletedAt && (
                                  <button type="button" className={button('secondary', 'sm')} onClick={() => choose({ record, edit: false })}>
                                    {t('console.buildings.openDetails')}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                {!showSkeleton && !rows.length && !error && (
                  <tr>
                    <td colSpan={colSpan} className={styles.emptyCell}>
                      <div className={styles.emptyState}>
                        <strong>{t(filtered ? 'admin.empty.filteredTitle' : copy.empty)}</strong>
                        <p>{t(filtered ? 'admin.empty.filteredBody' : 'admin.empty.body')}</p>
                        {filtered ? (
                          <button type="button" className={button('secondary')} onClick={clearFilters}>
                            {t('admin.filters.clear')}
                          </button>
                        ) : canCreate ? (
                          <button type="button" className={button('primary')} onClick={() => openCreate(true)}>
                            <Icon name="plus" />
                            {t(copy.add)}
                          </button>
                        ) : null}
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

      {current && kind === 'buildings' && (
        <BuildingPanel
          onShowOnMap={(record) => openMap(String(record.externalId || '') || undefined)}
          onEditShape={(record) => openMap(String(record.externalId || record.id), { entity: 'building', id: String(record.id) })}
          key={`${current.record.id}-${current.edit}`}
          building={current.record as Building}
          request={request}
          can={can}
          docked={docked}
          startInEdit={current.edit}
          prefill={'prefill' in current ? current.prefill : undefined}
          onAssess={assess}
          onClose={() => choose(null)}
          onSaved={(saved, message) => {
            notify(message);
            setResult((old) => old && { ...old, data: old.data.map((row) => (row.id === saved.id ? { ...row, ...(saved as Asset) } : row)) });
          }}
          onRemoved={(removed, message) => {
            notify(message);
            choose(null);
            setResult((old) => old && { ...old, data: old.data.filter((row) => row.id !== removed.id) });
            void load();
          }}
        />
      )}
      {current && kind !== 'buildings' && (
        <RecordPanel
          key={`${current.record.id}-${current.edit}`}
          kind={kind}
          record={current.record}
          request={request}
          can={can}
          utilityTypes={access.utilityTypes}
          docked={docked}
          startInEdit={current.edit}
          onAssess={assess}
          onEditShape={kind === 'roads' ? (record) => openMap(String(record.externalId || record.id), { entity: 'road', id: String(record.id) }) : undefined}
          onClose={() => choose(null)}
          onSaved={(saved, message) => {
            notify(message);
            setResult((old) => old && { ...old, data: old.data.map((row) => (row.id === saved.id ? { ...row, ...saved } : row)) });
          }}
          onRemoved={(removed, message) => {
            notify(message);
            choose(null);
            setResult((old) => old && { ...old, data: old.data.filter((row) => row.id !== removed.id) });
            void load();
          }}
        />
      )}

      <CreateRecordSheet
        kind={kind}
        open={creating && canCreate}
        request={request}
        utilityTypes={access.utilityTypes}
        onClose={() => openCreate(false)}
        onCreated={(record, message) => {
          openCreate(false);
          notify(message);
          choose({ record, edit: false });
          void load();
        }}
      />

      <ConfirmDialog
        open={pending !== null}
        busy={busy}
        title={t(pending?.deletedAt ? 'admin.confirm.restoreTitle' : 'admin.confirm.deleteTitle', { name: pending ? title(pending) : '' })}
        body={t(pending?.deletedAt ? 'admin.confirm.restoreBody' : 'admin.confirm.deleteBody')}
        confirmLabel={t(pending?.deletedAt ? 'admin.confirm.restoreAction' : copy.delete)}
        tone={pending?.deletedAt ? 'neutral' : 'danger'}
        onConfirm={() => {
          if (pending) void removeOrRestore(pending);
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}

/** Status badge used by several registers. */
export const statusCell = (record: Asset, ctx: Ctx) => (
  <Badge tone={record.deletedAt ? 'neutral' : statusTone(record.status, record.condition)}>
    {record.deletedAt ? ctx.t('admin.status.deleted') : dataLabel('admin.enum', String(record.status || 'UNKNOWN'))}
  </Badge>
);
