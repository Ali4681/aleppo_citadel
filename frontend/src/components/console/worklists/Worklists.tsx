'use client';
/**
 * Work lists for roles that change one kind of field.
 * Costs (costs.edit): approved damaged buildings with no repair cost yet, most damaged first, and the cost totals;
 * a row opens the building panel, where only the cost fields are editable. Heritage (heritage.edit): protected
 * buildings, or protected buildings missing heritage fields (construction year, material).
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '../register/register.module.css';
import type { PageProps } from '../AdminConsole';
import BuildingPanel from '../buildings/BuildingPanel';
import { recordTitle, type Building } from '../buildings/fields';
import { Banner, DamageChip, Empty, Icon, IconButton, Skeleton, button, cx, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatDate, formatNumber } from '@/i18n/format';
import { Money } from '../Money';
import EstimateSettings from '../estimate/EstimateSettings';

type Cost = { currency: string; total: number; buildings: number };
type Result = { data: Building[]; meta: { total: number; pages: number }; costs?: Cost[]; counts?: { protected: number; missing: number } };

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

function Worklist({ props, kind }: { props: PageProps; kind: 'costs' | 'heritage' }) {
  const { request, can, notify, assess, download, openMap } = props;
  const { t, language } = useI18n();
  const wide = useWide();
  const [filter, setFilter] = useState<'protected' | 'missing'>('protected');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Building | null>(null);
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });

  const load = useCallback(() => {
    setError('');
    const path = kind === 'costs' ? `/assets/worklists/costs?page=${page}&limit=25` : `/assets/worklists/heritage?filter=${filter}&page=${page}&limit=25`;
    request<Result>(path)
      .then(setResult)
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [filter, kind, page, request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const title: MessageKey = kind === 'costs' ? 'access.nav.costs' : 'access.nav.heritage';
  const rows = result?.data ?? [];
  const pages = Math.max(1, result?.meta.pages ?? 1);
  return (
    <div className={styles.page} data-panel={open && wide ? 'open' : undefined}>
      <div className={styles.listColumn}>
        <header className={styles.pageHeader}>
          <div>
            <h1>{t(title)}</h1>
            <p>{t(kind === 'costs' ? 'access.costs.description' : 'access.heritage.description')}</p>
          </div>
          <div className={styles.headerActions}>
            <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
            {kind === 'costs' && (can('export.costs') || can('export')) && (
              <button
                type="button"
                className={button('secondary')}
                onClick={() => void download('/assets/export/costs.csv', 'aleppo-repair-costs.csv').catch((reason: Error) => setError(reason.message))}
              >
                <Icon name="download" />
                {t('access.reports.costs')}
              </button>
            )}
          </div>
        </header>
        {error && (
          <Banner tone="danger" onDismiss={() => setError('')}>
            {error}
          </Banner>
        )}

        <dl className={styles.kpis}>
          {kind === 'costs' ? (
            <>
              <div className={styles.kpi}>
                <dt>{t('access.costs.missing')}</dt>
                <dd>{result ? <bdi className={styles.kpiValue}>{n(result.meta.total)}</bdi> : <Skeleton width={56} height={24} />}</dd>
                <dd className={styles.kpiNote}>{t('access.costs.missingNote')}</dd>
              </div>
              {(result?.costs ?? []).slice(0, 3).map((cost) => (
                <div key={cost.currency} className={styles.kpi}>
                  <dt>{t('access.costs.total', { currency: cost.currency })}</dt>
                  <dd>
                    <Money className={styles.kpiValue} amount={cost.total} currency={cost.currency} compact />
                  </dd>
                  <dd className={styles.kpiNote}>{t('access.costs.buildings', { count: cost.buildings })}</dd>
                </div>
              ))}
            </>
          ) : (
            <>
              <div className={styles.kpi}>
                <dt>{t('access.heritage.protected')}</dt>
                <dd>{result?.counts ? <bdi className={styles.kpiValue}>{n(result.counts.protected)}</bdi> : <Skeleton width={56} height={24} />}</dd>
                <dd className={styles.kpiNote}>{t('access.heritage.protectedNote')}</dd>
              </div>
              <div className={styles.kpi}>
                <dt>{t('access.heritage.missing')}</dt>
                <dd>{result?.counts ? <bdi className={styles.kpiValue}>{n(result.counts.missing)}</bdi> : <Skeleton width={56} height={24} />}</dd>
                <dd className={styles.kpiNote}>{t('access.heritage.missingNote')}</dd>
              </div>
            </>
          )}
        </dl>

        {kind === 'heritage' && (
          <div className={styles.tabs} role="tablist" aria-label={t('access.heritage.tabs')}>
            {(['protected', 'missing'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={filter === item}
                className={styles.tab}
                onClick={() => {
                  setFilter(item);
                  setPage(1);
                }}
              >
                {t(item === 'protected' ? 'access.heritage.protected' : 'access.heritage.missing')}
              </button>
            ))}
          </div>
        )}

        <section className={styles.tableCard} aria-label={t(title)}>
          <div className={styles.tableScroll} aria-busy={!result}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{t(title)}</caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.nameHead}>
                    {t('admin.table.asset')}
                  </th>
                  <th scope="col" className={styles.hideNarrow}>
                    {t('admin.field.district')}
                  </th>
                  {kind === 'costs' ? (
                    <>
                      <th scope="col">{t('admin.table.damage')}</th>
                      <th scope="col" className={styles.hideNarrow}>
                        {t('admin.field.lastInspection')}
                      </th>
                    </>
                  ) : (
                    <>
                      <th scope="col">{t('admin.field.constructionYear')}</th>
                      <th scope="col">{t('admin.field.buildingMaterial')}</th>
                    </>
                  )}
                  <th scope="col" className={styles.actionsHead}>
                    <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {!result
                  ? Array.from({ length: 6 }, (_, index) => (
                      <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                        {Array.from({ length: 5 }, (__, cell) => (
                          <td key={cell}>
                            <Skeleton width="60%" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : rows.map((building) => (
                      <tr key={building.id} className={styles.row} data-selected={open?.id === building.id ? 'true' : undefined}>
                        <th scope="row" className={styles.nameCell}>
                          <button type="button" className={styles.rowLink} onClick={() => setOpen(building)}>
                            {recordTitle(building, language, t('map.info.unnamedBuilding'))}
                          </button>
                          <small>
                            <bdi dir="ltr">{String(building.externalId || building.id)}</bdi>
                          </small>
                        </th>
                        <td className={styles.hideNarrow}>{building.district ? String(building.district) : <Empty />}</td>
                        {kind === 'costs' ? (
                          <>
                            <td>
                              <DamageChip value={building.damagePercent} />
                            </td>
                            <td className={styles.hideNarrow}>
                              {building.inspectionDate ? <span className={styles.date}>{formatDate(String(building.inspectionDate))}</span> : <Empty />}
                            </td>
                          </>
                        ) : (
                          <>
                            <td>
                              {building.constructionYear ? (
                                <bdi className={styles.figure}>{String(building.constructionYear)}</bdi>
                              ) : (
                                <span className={ui.muted}>{t('access.heritage.missingValue')}</span>
                              )}
                            </td>
                            <td>
                              {building.material && building.material !== 'UNKNOWN' ? (
                                dataLabel('admin.enum', String(building.material))
                              ) : (
                                <span className={ui.muted}>{t('access.heritage.missingValue')}</span>
                              )}
                            </td>
                          </>
                        )}
                        <td className={styles.actionsCell}>
                          <button type="button" className={button('secondary', 'sm')} onClick={() => setOpen(building)}>
                            {t(kind === 'costs' ? 'access.costs.estimate' : 'access.heritage.review')}
                          </button>
                        </td>
                      </tr>
                    ))}
                {result && !rows.length && (
                  <tr>
                    <td colSpan={5} className={styles.emptyCell}>
                      <div className={styles.emptyState}>
                        <strong>{t(kind === 'costs' ? 'access.costs.emptyTitle' : 'access.heritage.emptyTitle')}</strong>
                        <p>{t(kind === 'costs' ? 'access.costs.emptyBody' : 'access.heritage.emptyBody')}</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <footer className={styles.pager}>
            <span className={ui.muted}>{t('admin.pager.shown', { shown: rows.length, total: result?.meta.total ?? 0 })}</span>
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
        {/* Cost estimators set the estimate's unit cost and factors here; administrators also have them in Settings. */}
        {kind === 'costs' && can('costs.edit') && !can('settings.manage') && <EstimateSettings request={request} notify={notify} />}
      </div>
      {open && (
        <BuildingPanel
          onShowOnMap={(record) => openMap(String(record.externalId || '') || undefined)}
          key={open.id}
          building={open}
          request={request}
          can={can}
          docked={wide}
          startInEdit
          onAssess={assess}
          onClose={() => setOpen(null)}
          onSaved={(_, message) => {
            notify(message);
            setOpen(null);
            load();
          }}
          onRemoved={(_, message) => {
            notify(message);
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}

export function CostsPage(props: PageProps) {
  return <Worklist props={props} kind="costs" />;
}
export function HeritagePage(props: PageProps) {
  return <Worklist props={props} kind="heritage" />;
}
