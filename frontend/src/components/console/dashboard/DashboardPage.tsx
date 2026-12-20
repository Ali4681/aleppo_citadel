'use client';
/**
 * Admin dashboard (DESIGN.md §12): the landing page of the console. Every figure comes counted from
 * GET /assets/dashboard (PostgreSQL); the browser only lays it out. Assessment progress leads because it is the
 * register's biggest gap; damage uses the fixed red scale and nothing else does; breakdowns state their coverage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './dashboard.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, DamageChip, Empty, Icon, IconButton, Skeleton, button, cx, ui, useDismiss } from '../ui';
import MiniMap, { type Footprint } from './MiniMap';
import { DAMAGE_LABEL, DAMAGE_LEVELS, damageColor, damageShade, type DamageTone } from '@/lib/damage';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { Money } from '../Money';
import { CompanyNetworks, TelecomCoverage, type OutageRow } from './UtilityPanels';
import { operatorName, pickable, type CountTable, type Operator, type OperatorList, type TowerList } from '@/lib/telecom';
import { formatDate, formatDateTime, formatMoney, formatNumber, formatPercent, isolate, toLatinDigits } from '@/i18n/format';

type Group = { key: string; total: number; assessed: number; damaged: number; averageDamage: number | null };
type Change = {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor: string | null;
  actorName: string | null;
  building?: { name?: string | null; nameAr?: string | null; externalId?: string | null } | null;
  road?: { name?: string | null; nameAr?: string | null } | null;
};
type Top = {
  id: string;
  name: string | null;
  nameAr: string | null;
  externalId: string | null;
  district: string | null;
  use: string;
  damagePercent: number;
  repairCost: number | null;
  costCurrency: string | null;
  updatedAt: string;
};
export type Dashboard = {
  /** null when the person may not see buildings (the utility companies); roads and networks likewise. */
  buildings: null | {
    total: number;
    assessed: number;
    unassessed: number;
    damaged: number;
    severe: number;
    destroyed: number;
    heritage: number;
    averageDamage: number | null;
    distribution: Record<DamageTone, number>;
    coverage: { district: number; use: number; cost: number };
    costs: { currency: string; total: number; buildings: number }[];
  };
  byDistrict: Group[];
  byUse: Group[];
  roads: { total: number; attention: number; closed?: number; closedKm?: number } | null;
  networks: null | {
    total: number;
    nodes: number;
    segments: number;
    byType?: { utilityType: string; networks: number; nodes: number; segments: number; simulated: boolean }[];
  };
  mostDamaged: Top[];
  recentChanges: Change[] | null;
  footprint: Footprint | null;
  damagedPoints: { id: string; longitude: number; latitude: number; damagePercent: number }[];
  lastChangeAt: string | null;
  pendingReview?: number;
  includesPending?: boolean;
  scope?: { limited: boolean; districts: string[] };
};

const TONES: DamageTone[] = ['none', 'light', 'moderate', 'heavy', 'severe', 'destroyed'];
/** Swatch per level: the level's middle shade; "intact" (0%) is a neutral, never green (no green inside map data). */
const toneColor = (tone: DamageTone) => {
  const level = DAMAGE_LEVELS.find((item) => item.tone === tone)!;
  return tone === 'none' ? null : damageShade((level.min + level.max) / 2);
};
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
/** A share that would round to 0% or 100% without being either keeps two decimals: 6 of 16,017 reads 0.04%, and the rest 99.96%. */
const percentText = (value: number) =>
  formatPercent(value, undefined, (value > 0 && value < 1) || (value > 99 && value < 100) ? 2 : value < 10 && value % 1 ? 1 : 0);
const entityLabel: Record<string, MessageKey> = {
  building: 'admin.section.buildings',
  road: 'admin.section.roads',
  network: 'admin.section.networks',
  networkNode: 'admin.section.network-nodes',
  networkSegment: 'admin.section.network-segments',
  priority_config: 'access.nav.settings',
  priority_evaluation: 'access.nav.settings',
  cost_estimate_config: 'estimate.log.config',
};

function Card({
  title,
  action,
  children,
  className,
  id,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id: string;
}) {
  return (
    <section className={cx(styles.card, className)} aria-labelledby={id}>
      <header className={styles.cardHead}>
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      <div className={styles.cardBody}>{children}</div>
    </section>
  );
}

function ExportMenu({ download, full }: { download: PageProps['download']; full: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const panel = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, panel, trigger);
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }, [open]);
  const run = async (key: string, path: string, filename: string) => {
    setOpen(false);
    setBusy(key);
    setError('');
    try {
      await download(path, filename);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('console.dashboard.exportError'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={styles.menuHost}>
      <button
        ref={trigger}
        type="button"
        className={button('secondary')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        disabled={busy !== null}
        aria-busy={busy !== null}
      >
        <Icon name="download" />
        {busy ? t('console.dashboard.exporting') : t('console.dashboard.export')}
        <Icon name="chevronDown" />
      </button>
      {open && (
        <div ref={panel} className={styles.menu} role="menu" aria-label={t('console.dashboard.export')}>
          {full && (
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => void run('csv', '/assets/export/buildings.csv', 'aleppo-buildings.csv')}
            >
              <Icon name="building" />
              <span>
                <strong>{t('console.dashboard.exportCsv')}</strong>
                <small>{t('console.dashboard.exportCsvHelp')}</small>
              </span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => void run('costs', '/assets/export/costs.csv', 'aleppo-repair-costs.csv')}
          >
            <Icon name="coin" />
            <span>
              <strong>{t('access.reports.costs')}</strong>
              <small>{t('access.reports.costsHelp')}</small>
            </span>
          </button>
          {full && (
            <button type="button" role="menuitem" className={styles.menuItem} onClick={() => void run('geojson', '/assets/geojson', 'aleppo-assets.geojson')}>
              <Icon name="map" />
              <span>
                <strong>{t('console.dashboard.exportGeojson')}</strong>
                <small>{t('console.dashboard.exportGeojsonHelp')}</small>
              </span>
            </button>
          )}
        </div>
      )}
      {error && (
        <p className={styles.menuError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export default function DashboardPage({ request, navigate, openMap, select, download, can, access }: PageProps) {
  const { t, language } = useI18n();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const approver = can('assessments.approve');
  const [includePending, setIncludePending] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    setError('');
    request<Dashboard>(`/assets/dashboard${includePending ? '?includePending=true' : ''}`)
      .then(setData)
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')))
      .finally(() => setLoading(false));
  }, [includePending, request, t]);
  useEffect(() => {
    load();
  }, [load]);
  // Buildings without service per network now (GET /networks/outage), for people who can see the networks.
  type Outage = { networks: OutageRow[]; buildingsWithoutService: number; buildingsNotCovered?: number; sampleData: boolean };
  const [outage, setOutage] = useState<Outage | null>(null);
  const seesNetworks = can('networks.view');
  useEffect(() => {
    if (!seesNetworks) return;
    let cancelled = false;
    request<Outage>('/networks/outage')
      .then((value) => {
        if (!cancelled) setOutage(value);
      })
      .catch(() => {
        if (!cancelled) setOutage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [request, seesNetworks, data]);
  // Telecom: towers per operator and status, and the coverage estimate per operator and technology.
  const seesTowers = access.canSeeTowers;
  const [towers, setTowers] = useState<TowerList | null>(null);
  const [coverage, setCoverage] = useState<CountTable | null>(null);
  const [operators, setOperators] = useState<Operator[] | null>(null);
  useEffect(() => {
    if (!seesTowers) return;
    let cancelled = false;
    request<OperatorList>('/telecom/operators')
      .then((value) => {
        if (!cancelled) setOperators(value.data);
      })
      .catch(() => {
        if (!cancelled) setOperators(null);
      });
    request<TowerList>('/telecom/towers')
      .then((value) => {
        if (!cancelled) setTowers(value);
      })
      .catch(() => {
        if (!cancelled) setTowers(null);
      });
    request<{ counts: CountTable }>('/telecom/coverage/buildings')
      .then((value) => {
        if (!cancelled) setCoverage(value.counts);
      })
      .catch(() => {
        if (!cancelled) setCoverage(null);
      });
    return () => {
      cancelled = true;
    };
  }, [request, seesTowers, data]);

  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const range = (tone: DamageTone) => {
    const level = DAMAGE_LEVELS.find((item) => item.tone === tone)!;
    return level.min === level.max ? t('damage.range.single', { min: level.min }) : t('damage.range.span', { min: level.min, max: level.max });
  };
  const b = data?.buildings;
  const name = (record: { name?: string | null; nameAr?: string | null }) =>
    toLatinDigits(String((language === 'en' ? record.name || record.nameAr : record.nameAr || record.name) || ''));

  const kpis = useMemo(() => {
    if (!data) return null;
    // One tower KPI and one 4G coverage KPI per active operator, from the managed operator list.
    const active = operators ? pickable(operators) : [];
    const operatorLabel = (operator: Operator) => toLatinDigits(operatorName(operator, language) || operator.code);
    const towerKpis = towers
      ? active.map((operator) => {
          const list = towers.data.filter((tower) => tower.operatorId === operator.id),
            count = (status: string) => list.filter((tower) => tower.status === status).length;
          return {
            id: `towers-${operator.id}`,
            label: 'telecom.dashboard.towersOf' as MessageKey,
            text: t('telecom.dashboard.towersOf', { operator: operatorLabel(operator) }),
            value: n(list.length),
            note: t('telecom.dashboard.towersNote', { active: count('ACTIVE'), down: count('DOWN'), maintenance: count('MAINTENANCE') }),
            go: () => navigate('towers'),
          };
        })
      : [];
    const coverageKpis = coverage
      ? active.flatMap((operator) => {
          const level = coverage[operator.id]?.['4G'];
          if (!level) return [];
          const total = level.excellent + level.good + level.weak + level.none;
          return [
            {
              id: `coverage-${operator.id}`,
              label: 'telecom.dashboard.coverage4GOf' as MessageKey,
              text: t('telecom.dashboard.coverage4GOf', { operator: operatorLabel(operator) }),
              value: total ? percentText(share(level.excellent + level.good, total)) : null,
              note: t('telecom.dashboard.coverageKpiNote', { count: level.excellent + level.good }),
              go: () => navigate('towers'),
            },
          ];
        })
      : [];
    const outageKpi =
      outage && outage.networks.length
        ? [
            {
              id: 'outage',
              label: 'outage.kpi.label' as MessageKey,
              value: n(outage.buildingsWithoutService),
              note: [
                ...outage.networks.map((row) => `${t(`outage.type.${row.utilityType}` as MessageKey)} ${n(row.counts.buildingsWithoutService)}`),
                ...(outage.buildingsNotCovered ? [t('outage.kpi.notCovered', { count: n(outage.buildingsNotCovered) })] : []),
                t(outage.sampleData ? 'outage.kpi.note' : 'outage.kpi.noteReal'),
              ].join(' · '),
              go: () => openMap(),
            },
          ]
        : [];
    // A utility company sees its own network's state as KPIs (one network: its figures; several: the summary KPI).
    const companyKpis =
      !b && outage && outage.networks.length === 1
        ? (() => {
            const row = outage.networks[0];
            return [
              {
                id: 'without',
                label: 'outage.company.buildingsWithout' as MessageKey,
                value: n(row.counts.buildingsWithoutService),
                note: t(`outage.type.${row.utilityType}` as MessageKey),
                go: () => openMap('analysis'),
              },
              {
                id: 'segmentsOut',
                label: 'outage.company.segmentsOut' as MessageKey,
                value: n(row.counts.brokenSegments),
                note: t('outage.company.nodesOutNote', { count: n(row.counts.brokenNodes) }),
                go: () => openMap('analysis'),
              },
              {
                id: 'kmOut',
                label: 'outage.company.kmWithout' as MessageKey,
                value: t('outage.company.km', { value: formatNumber(row.counts.kmWithoutService, { maximumFractionDigits: 1 }) }),
                note: t('outage.company.kmTotal', { value: formatNumber(row.counts.kmTotal, { maximumFractionDigits: 1 }) }),
                go: () => openMap('analysis'),
              },
            ];
          })()
        : outageKpi;
    if (!b)
      return [
        ...companyKpis,
        ...(data.networks
          ? [
              {
                id: 'networks',
                label: 'console.dashboard.kpi.networks' as MessageKey,
                value: n(data.networks.total),
                note: t('console.dashboard.kpi.networksNote', { nodes: data.networks.nodes, segments: data.networks.segments }),
                go: () => navigate('networks'),
              },
            ]
          : []),
        ...towerKpis,
        ...coverageKpis,
      ] as { id: string; label: MessageKey; text?: string; value: string | null; exact?: string; note: string; go: () => void }[];
    return [
      {
        id: 'total',
        label: 'console.dashboard.kpi.total',
        value: n(b.total),
        note: t('console.dashboard.kpi.totalNote', { heritage: b.heritage }),
        go: () => navigate('buildings'),
      },
      {
        id: 'damaged',
        label: 'console.dashboard.kpi.damaged',
        value: n(b.damaged),
        note: t('console.dashboard.kpi.damagedNote', { severe: b.severe, percent: isolate(formatPercent(75)) }),
        go: () => navigate('buildings', { quick: 'damaged', sort: 'damagePercent' }),
      },
      {
        id: 'average',
        label: 'console.dashboard.kpi.average',
        value: b.averageDamage == null ? null : formatPercent(b.averageDamage),
        note: t('console.dashboard.kpi.averageNote', { assessed: b.assessed }),
        go: () => navigate('buildings', { quick: 'damaged', sort: 'damagePercent' }),
      },
      {
        id: 'destroyed',
        label: 'console.dashboard.kpi.destroyed',
        value: n(b.destroyed),
        note: t('console.dashboard.kpi.destroyedNote', { percent: isolate(formatPercent(100)) }),
        go: () => navigate('buildings', { quick: 'destroyed' }),
      },
      {
        id: 'unassessed',
        label: 'console.dashboard.kpi.unassessed',
        value: n(b.unassessed),
        note: t('console.dashboard.kpi.unassessedNote', { percent: isolate(percentText(share(b.unassessed, b.total))) }),
        go: () => navigate('buildings', { quick: 'unassessed' }),
      },
      ...(data.roads
        ? [
            {
              id: 'roads',
              label: 'console.dashboard.kpi.roads' as MessageKey,
              value: n(data.roads.total),
              note: t('console.dashboard.kpi.roadsNote', { count: data.roads.attention }),
              go: () => navigate('roads'),
            },
            // Roads closed now (rubble, barriers, maintenance…): how many, and the closed length in km.
            {
              id: 'closedRoads',
              label: 'console.dashboard.kpi.closedRoads' as MessageKey,
              value: n(data.roads.closed ?? 0),
              note: t('console.dashboard.kpi.closedRoadsNote', {
                km: isolate(formatNumber(data.roads.closedKm ?? 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 })),
              }),
              go: () => navigate('roads', { quick: 'closed' }),
            },
          ]
        : []),
      ...(data.networks
        ? [
            {
              id: 'networks',
              label: 'console.dashboard.kpi.networks' as MessageKey,
              value: n(data.networks.total),
              note: t('console.dashboard.kpi.networksNote', { nodes: data.networks.nodes, segments: data.networks.segments }),
              go: () => navigate('networks'),
            },
          ]
        : []),
      ...outageKpi,
      ...(approver
        ? [
            {
              id: 'pending',
              label: 'access.dashboard.pending',
              value: n(data.pendingReview ?? 0),
              note: t('access.dashboard.pendingNote'),
              go: () => navigate('review'),
            },
          ]
        : []),
      ...b.costs.slice(0, 1).map((cost) => ({
        id: 'cost',
        label: 'access.dashboard.repairCost',
        value: formatMoney(cost.total, cost.currency, { compact: true }),
        exact: formatMoney(cost.total, cost.currency),
        note: t('access.costs.buildings', { count: cost.buildings }),
        go: () => navigate(can('costs.edit') ? 'costs' : 'buildings', can('costs.edit') ? {} : { sort: 'repairCost' }),
      })),
      ...towerKpis,
    ] as { id: string; label: MessageKey; text?: string; value: string | null; exact?: string; note: string; go: () => void }[];
  }, [approver, b, can, coverage, data, language, navigate, operators, outage, t, towers]); // eslint-disable-line react-hooks/exhaustive-deps

  const assessedShare = b ? share(b.assessed, b.total) : 0;
  const levels = b ? TONES.map((tone) => ({ tone, count: b.distribution[tone] ?? 0 })) : [];
  const levelMax = Math.max(1, ...levels.map((level) => level.count));
  const groupList = (groups: Group[], total: number, label: (key: string) => string, onPick?: (key: string) => void) => {
    const max = Math.max(1, ...groups.map((group) => group.total));
    return (
      <ol className={styles.bars}>
        {groups.map((group) => {
          const content = (
            <>
              <span className={styles.barLabel}>{label(group.key)}</span>
              <span className={styles.barTrack} aria-hidden="true">
                <span style={{ inlineSize: `${Math.max(2, share(group.total, max))}%` }} />
              </span>
              <span className={styles.barValue}>
                <bdi>{n(group.total)}</bdi>
                <small>{t('console.dashboard.breakdown.damaged', { count: group.damaged })}</small>
              </span>
            </>
          );
          return (
            <li key={group.key}>
              {onPick ? (
                <button type="button" className={styles.barRow} onClick={() => onPick(group.key)}>
                  {content}
                </button>
              ) : (
                <div className={styles.barRow}>{content}</div>
              )}
            </li>
          );
        })}
        {total > 0 && (
          <li className={styles.barNote}>
            {t('console.dashboard.breakdown.share', {
              percent: isolate(
                percentText(
                  share(
                    groups.reduce((sum, group) => sum + group.total, 0),
                    total,
                  ),
                ),
              ),
            })}
          </li>
        )}
      </ol>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>{t('console.nav.dashboard')}</h1>
          <p>{t(access.canSeeBuildings ? 'console.dashboard.description' : 'console.dashboard.descriptionUtility')}</p>
          {data?.scope?.limited && (
            <p className={styles.meta}>
              <Icon name="pin" />
              {t('access.dashboard.scope', { areas: data.scope.districts.join(language === 'en' ? ', ' : '، ') || t('access.users.noAreas') })}
            </p>
          )}
          {data?.includesPending && (
            <p className={styles.meta}>
              <Badge tone="warning">{t('access.dashboard.withPending')}</Badge>
            </p>
          )}
          {data?.lastChangeAt && (
            <p className={styles.meta}>
              {t('console.dashboard.lastChange')} <time dateTime={data.lastChangeAt}>{formatDateTime(data.lastChangeAt)}</time>
            </p>
          )}
        </div>
        <div className={styles.actions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} disabled={loading} variant="outline" side="bottom-end" />
          {approver && (
            <label className={styles.meta}>
              <input type="checkbox" checked={includePending} onChange={(event) => setIncludePending(event.target.checked)} />{' '}
              {t('access.dashboard.includePending')}
            </label>
          )}
          {(can('export') || can('export.costs')) && <ExportMenu download={download} full={can('export')} />}
          {can('map.view') && (
            <button type="button" className={button('secondary')} onClick={() => openMap()}>
              <Icon name="map" />
              {t('console.dashboard.openMap')}
            </button>
          )}
          {can('buildings.edit') && (
            <button type="button" className={button('primary')} onClick={() => navigate('buildings', { new: '1' })}>
              <Icon name="plus" />
              {t('admin.kind.buildings.add')}
            </button>
          )}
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

      <ul className={styles.kpis} data-count={kpis?.length ?? 7} aria-label={t('console.dashboard.kpi.label')} aria-busy={loading && !data}>
        {(kpis ?? Array.from({ length: 7 }, (_, index) => ({ id: `s${index}`, label: null, value: null, note: '', go: () => {} }))).map((kpi) => (
          <li key={kpi.id}>
            {kpi.label ? (
              <button type="button" className={styles.kpi} data-kpi={kpi.id} onClick={kpi.go}>
                <span className={styles.kpiLabel}>{kpi.text ?? t(kpi.label)}</span>
                <span className={styles.kpiValue} style={kpi.value ? ({ '--len': [...kpi.value].length } as React.CSSProperties) : undefined}>
                  {kpi.value == null ? (
                    <Empty />
                  ) : (
                    <bdi className={styles.money} title={kpi.exact && kpi.exact !== kpi.value ? kpi.exact : undefined}>
                      {kpi.value}
                    </bdi>
                  )}
                </span>
                <span className={styles.kpiNote}>
                  {kpi.exact && kpi.exact !== kpi.value && (
                    <>
                      <bdi className={styles.money}>{kpi.exact}</bdi>
                      <span aria-hidden="true"> · </span>
                    </>
                  )}
                  {kpi.note}
                </span>
              </button>
            ) : (
              <div className={styles.kpi} aria-hidden="true">
                <Skeleton width="60%" />
                <Skeleton width={88} height={28} />
                <Skeleton width="80%" height={10} />
              </div>
            )}
          </li>
        ))}
      </ul>

      {data && !b && seesNetworks && <CompanyNetworks rows={outage?.networks ?? null} request={request} openMap={openMap} />}
      {seesTowers && <TelecomCoverage counts={coverage} operators={operators} />}

      {(!data || b) && (
        <>
          <div className={styles.rowA}>
            <Card
              id="dash-progress"
              title={t('console.dashboard.progress.title')}
              action={
                b && b.unassessed > 0 ? (
                  <button type="button" className={styles.link} onClick={() => navigate('buildings', { quick: 'unassessed' })}>
                    {t('console.dashboard.progress.action')}
                  </button>
                ) : undefined
              }
            >
              {!b ? (
                <div className={styles.skeletonStack}>
                  <Skeleton width={120} height={36} />
                  <Skeleton height={10} />
                  <Skeleton width="70%" />
                </div>
              ) : b.total === 0 ? (
                <p className={ui.muted}>{t('console.dashboard.empty.register')}</p>
              ) : (
                <div className={styles.progress}>
                  <p className={styles.progressFigure}>
                    <bdi>{percentText(assessedShare)}</bdi>
                    <span>{t('console.dashboard.progress.assessed')}</span>
                  </p>
                  <div
                    className={styles.progressBar}
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(assessedShare.toFixed(2))}
                    aria-label={t('console.dashboard.progress.title')}
                    aria-valuetext={t('console.dashboard.progress.sentence', { assessed: b.assessed, total: b.total })}
                  >
                    <span style={{ inlineSize: `${Math.max(assessedShare > 0 ? 1 : 0, assessedShare)}%` }} />
                  </div>
                  <dl className={styles.progressLegend}>
                    <div>
                      <dt>
                        <i className={styles.swatchAccent} aria-hidden="true" />
                        {t('console.dashboard.progress.assessedLabel')}
                      </dt>
                      <dd>
                        <bdi>{n(b.assessed)}</bdi>
                      </dd>
                    </div>
                    <div>
                      <dt>
                        <i className={styles.swatchMuted} aria-hidden="true" />
                        {t('console.dashboard.progress.unassessedLabel')}
                      </dt>
                      <dd>
                        <bdi>{n(b.unassessed)}</bdi>
                      </dd>
                    </div>
                  </dl>
                  <p className={ui.muted}>{t('console.dashboard.progress.sentence', { assessed: b.assessed, total: b.total })}</p>
                </div>
              )}
            </Card>

            <Card id="dash-distribution" title={t('console.dashboard.distribution.title')} className={styles.wide}>
              {!b ? (
                <div className={styles.skeletonStack}>
                  <Skeleton height={20} />
                  <Skeleton height={120} />
                </div>
              ) : b.assessed === 0 ? (
                <div className={styles.empty}>
                  <strong>{t('console.dashboard.empty.damageTitle')}</strong>
                  <p>{t('console.dashboard.empty.damageBody')}</p>
                  <button type="button" className={button('secondary', 'sm')} onClick={() => navigate('buildings', { quick: 'unassessed' })}>
                    {t('console.dashboard.progress.action')}
                  </button>
                </div>
              ) : (
                <>
                  <p className={styles.chartCaption}>{t('console.dashboard.distribution.caption', { assessed: b.assessed })}</p>
                  <div className={styles.stack} aria-hidden="true">
                    {levels
                      .filter((level) => level.count > 0)
                      .map((level) => (
                        <span
                          key={level.tone}
                          className={cx(styles.segment, 'damage-edge')}
                          style={{ flexGrow: level.count, background: toneColor(level.tone) ?? undefined }}
                          data-intact={level.tone === 'none' ? '' : undefined}
                        >
                          <span className={styles.tip}>
                            {t(DAMAGE_LABEL[level.tone])} <bdi dir="ltr">{range(level.tone)}</bdi>:{' '}
                            {t('console.dashboard.distribution.count', { count: level.count, percent: isolate(percentText(share(level.count, b.assessed))) })}
                          </span>
                        </span>
                      ))}
                  </div>
                  <div className={styles.columns} aria-hidden="true">
                    {levels.map((level) => (
                      <div key={level.tone} className={styles.column}>
                        <span className={styles.columnValue}>{n(level.count)}</span>
                        <span className={styles.columnTrack}>
                          <span
                            className={cx(styles.columnBar, level.count > 0 && 'damage-edge')}
                            data-intact={level.tone === 'none' ? '' : undefined}
                            style={{
                              blockSize: `${level.count ? Math.max(4, share(level.count, levelMax)) : 0}%`,
                              background: toneColor(level.tone) ?? undefined,
                            }}
                          />
                          <span className={styles.tip}>
                            {t(DAMAGE_LABEL[level.tone])}:{' '}
                            {t('console.dashboard.distribution.count', { count: level.count, percent: isolate(percentText(share(level.count, b.assessed))) })}
                          </span>
                        </span>
                        <span className={styles.columnLabel}>
                          {t(DAMAGE_LABEL[level.tone])}
                          <bdi dir="ltr">{range(level.tone)}</bdi>
                        </span>
                      </div>
                    ))}
                  </div>
                  <table className={styles.srOnly}>
                    <caption>{t('console.dashboard.distribution.title')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('console.dashboard.distribution.level')}</th>
                        <th scope="col">{t('console.dashboard.distribution.buildings')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {levels.map((level) => (
                        <tr key={level.tone}>
                          <th scope="row">
                            {t(DAMAGE_LABEL[level.tone])} ({range(level.tone)})
                          </th>
                          <td>{level.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {b.costs.length > 0 && (
                    <p className={styles.costLine}>
                      {t('console.dashboard.distribution.cost')}{' '}
                      {b.costs.map((cost) => (
                        <Money key={cost.currency} amount={cost.total} currency={cost.currency} className={styles.mono} />
                      ))}{' '}
                      <span className={ui.muted}>{t('console.dashboard.distribution.costCoverage', { count: b.coverage.cost })}</span>
                    </p>
                  )}
                </>
              )}
            </Card>
          </div>

          <div className={styles.rowB}>
            <Card
              id="dash-top"
              title={t('console.dashboard.top.title')}
              className={styles.wide}
              action={
                data && data.mostDamaged.length > 0 ? (
                  <button type="button" className={styles.link} onClick={() => navigate('buildings', { quick: 'damaged', sort: 'damagePercent' })}>
                    {t('console.dashboard.top.all')}
                  </button>
                ) : undefined
              }
            >
              {!data ? (
                <div className={styles.skeletonStack}>
                  {Array.from({ length: 5 }, (_, index) => (
                    <Skeleton key={index} height={20} />
                  ))}
                </div>
              ) : data.mostDamaged.length === 0 ? (
                <div className={styles.empty}>
                  <strong>{t('console.dashboard.empty.topTitle')}</strong>
                  <p>{t('console.dashboard.empty.damageBody')}</p>
                </div>
              ) : (
                <ol className={styles.top}>
                  {data.mostDamaged.map((building, index) => {
                    const title =
                      name(building) ||
                      (building.use && building.use !== 'OTHER'
                        ? t('admin.unnamed.buildingOfUse', { use: dataLabel('admin.enum', building.use) })
                        : t('admin.unnamed.building'));
                    return (
                      <li key={building.id}>
                        <span className={styles.rank}>
                          <bdi>{n(index + 1)}</bdi>
                        </span>
                        <div className={styles.topName}>
                          <button
                            type="button"
                            className={styles.rowLink}
                            onClick={() => {
                              navigate('buildings');
                              select({ building: { ...building, id: building.id }, edit: false });
                            }}
                          >
                            {title}
                          </button>
                          <small>
                            <bdi dir="ltr">{building.externalId || building.id}</bdi>
                            {building.district ? (
                              <>
                                {' '}
                                <span aria-hidden="true">/</span> {toLatinDigits(building.district)}
                              </>
                            ) : null}
                          </small>
                        </div>
                        <div className={styles.topDamage}>
                          <DamageChip value={building.damagePercent} />
                          <span className={styles.meter} aria-hidden="true">
                            <span
                              className="damage-edge"
                              style={{ inlineSize: `${building.damagePercent}%`, background: damageColor(building.damagePercent) ?? undefined }}
                            />
                          </span>
                        </div>
                        <span className={styles.topCost}>
                          {building.repairCost != null ? <Money amount={building.repairCost} currency={building.costCurrency || 'USD'} compact /> : <Empty />}
                        </span>
                        <IconButton
                          icon="locate"
                          label={t('console.dashboard.top.viewOnMap', { name: title })}
                          onClick={() => openMap(building.externalId || undefined)}
                          size="sm"
                          side="bottom-end"
                          disabled={!building.externalId}
                        />
                      </li>
                    );
                  })}
                </ol>
              )}
            </Card>

            <section className={styles.card} aria-labelledby="dash-map">
              <header className={styles.cardHead}>
                <h2 id="dash-map">{t('console.dashboard.map.title')}</h2>
                <button type="button" className={styles.link} onClick={() => openMap()}>
                  {t('console.dashboard.openMap')}
                </button>
              </header>
              <div className={styles.cardBody}>
                {!data ? (
                  <Skeleton height={220} />
                ) : data.footprint ? (
                  <MiniMap
                    footprint={data.footprint}
                    points={data.damagedPoints}
                    onOpen={() => openMap()}
                    label={t('console.dashboard.map.label', { buildings: b?.total ?? 0, damaged: data.damagedPoints.length })}
                  />
                ) : (
                  <p className={ui.muted}>{t('console.dashboard.empty.register')}</p>
                )}
                {data?.footprint && (
                  <p className={styles.mapLegend}>
                    <span>
                      <i className={styles.swatchDensity} aria-hidden="true" />
                      {t('console.dashboard.map.density')}
                    </span>
                    <span>
                      <i className={cx(styles.swatchDamage, 'damage-edge')} aria-hidden="true" />
                      {t('console.dashboard.map.damaged')}
                    </span>
                  </p>
                )}
              </div>
            </section>
          </div>
        </>
      )}

      <div className={styles.rowC} data-cards={!data || b ? undefined : 1 + (data.networks ? 1 : 0)}>
        <Card
          id="dash-changes"
          title={t('console.dashboard.changes.title')}
          action={
            can('audit.view') || can('audit.view_own') ? (
              <button type="button" className={styles.link} onClick={() => navigate('audit')}>
                {t('console.recent.openLog')}
              </button>
            ) : undefined
          }
        >
          {!data ? (
            <div className={styles.skeletonStack}>
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} height={18} />
              ))}
            </div>
          ) : data.recentChanges === null ? (
            <p className={ui.muted}>{t('console.dashboard.changes.adminOnly')}</p>
          ) : data.recentChanges.length === 0 ? (
            <p className={ui.muted}>{t('console.recent.empty')}</p>
          ) : (
            <ol className={styles.changes}>
              {data.recentChanges.map((change) => {
                const record = change.building ?? change.road;
                const recordName: string = record ? name(record) || String((record as { externalId?: string | null }).externalId ?? '') : '';
                return (
                  <li key={change.id}>
                    <Badge
                      tone={change.action === 'DELETE' ? 'danger' : change.action === 'CREATE' ? 'success' : change.action === 'RESTORE' ? 'info' : 'neutral'}
                    >
                      {dataLabel('admin.enum', change.action)}
                    </Badge>
                    <div>
                      <strong>{recordName || t(entityLabel[change.entityType] ?? 'admin.section.buildings')}</strong>
                      <span>{change.actorName || change.actor || t('console.recent.system')}</span>
                    </div>
                    <time dateTime={change.createdAt}>{formatDateTime(change.createdAt)}</time>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        {(!data || b) && (
          <Card id="dash-breakdown" title={t('console.dashboard.breakdown.title')} className={styles.wide}>
            {!data || !b ? (
              <div className={styles.skeletonStack}>
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} height={16} />
                ))}
              </div>
            ) : (
              <div className={styles.breakdown}>
                <div>
                  <h3>{t('console.dashboard.breakdown.district')}</h3>
                  <p className={styles.coverage}>{t('console.dashboard.breakdown.coverage', { count: b.coverage.district, total: b.total })}</p>
                  {data.byDistrict.length ? (
                    groupList(
                      data.byDistrict,
                      b.total,
                      (key) => toLatinDigits(key),
                      (key) => navigate('buildings', { district: key }),
                    )
                  ) : (
                    <p className={ui.muted}>{t('console.dashboard.empty.district')}</p>
                  )}
                </div>
                <div>
                  <h3>{t('console.dashboard.breakdown.use')}</h3>
                  <p className={styles.coverage}>{t('console.dashboard.breakdown.useCoverage', { count: b.coverage.use, total: b.total })}</p>
                  {data.byUse.length ? (
                    groupList(data.byUse, 0, (key) => dataLabel('admin.enum', key))
                  ) : (
                    <p className={ui.muted}>{t('console.dashboard.empty.register')}</p>
                  )}
                </div>
              </div>
            )}
          </Card>
        )}

        {(!data || data.networks) && (
          <Card
            id="dash-networks"
            title={t('access.dashboard.networks')}
            action={data?.networks?.byType?.some((row) => row.simulated) ? <Badge tone="warning">{t('access.sample.badge')}</Badge> : undefined}
          >
            {!data ? (
              <div className={styles.skeletonStack}>
                {Array.from({ length: 4 }, (_, index) => (
                  <Skeleton key={index} height={16} />
                ))}
              </div>
            ) : !data.networks?.byType?.length ? (
              <p className={ui.muted}>{t('console.dashboard.empty.register')}</p>
            ) : (
              <ol className={styles.bars}>
                {data.networks.byType.map((row) => (
                  <li key={row.utilityType}>
                    <button type="button" className={styles.barRow} onClick={() => navigate('networks')}>
                      <span className={styles.barLabel}>{dataLabel('admin.enum', row.utilityType)}</span>
                      <span className={styles.barTrack} aria-hidden="true">
                        <span
                          style={{ inlineSize: `${Math.max(2, share(row.segments, Math.max(1, ...data.networks!.byType!.map((item) => item.segments))))}%` }}
                        />
                      </span>
                      <span className={styles.barValue}>
                        <bdi>{n(row.segments)}</bdi>
                        <small>{t('access.dashboard.networkParts', { nodes: row.nodes })}</small>
                      </span>
                    </button>
                  </li>
                ))}
                {data.networks.byType.some((row) => row.simulated) && <li className={styles.barNote}>{t('access.sample.note')}</li>}
              </ol>
            )}
          </Card>
        )}
      </div>
      {data && <p className={styles.footnote}>{t('console.dashboard.footnote', { date: formatDate(new Date()) })}</p>}
    </div>
  );
}
