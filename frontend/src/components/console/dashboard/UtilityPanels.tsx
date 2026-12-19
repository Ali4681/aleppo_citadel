'use client';
/**
 * Dashboard blocks for the utility companies and the telecom view (src/lib/access.ts decides who gets them):
 * - "Your network now": per visible network, what is out of service, the buildings it leaves without service (name,
 *   location, use, status only; never damage, costs or heritage) and the critical segments.
 * - Telecom: coverage per operator and technology (buildings at good or excellent), with the estimate note.
 * Every figure comes from the backend, which already applies the utility and area scope.
 */
import { useEffect, useState } from 'react';
import styles from './dashboard.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Empty, IconButton, Skeleton, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatNumber, formatPercent, toLatinDigits } from '@/i18n/format';
import { ALL_OPERATORS, TECHNOLOGIES, operatorName, pickable, type CountTable, type Operator, type OperatorChoice, type TechnologyChoice } from '@/lib/telecom';

export type OutageRow = {
  utilityType: string;
  sampleData: boolean;
  counts: { brokenSegments: number; brokenNodes: number; buildingsWithoutService: number; kmWithoutService: number; kmTotal: number };
};
type Affected = {
  total: number;
  buildings: { id: string; externalId: string | null; name: string | null; nameAr: string | null; use: string; district: string | null }[];
};
type Critical = { total: number; segments: { rank: number; segmentId: string; externalId: string | null; lengthM: number; buildingsCutOff: number }[] };

const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
const SHOWN = 6;

/** One network's state for the company that runs it. */
function NetworkCard({ row, request, openMap }: { row: OutageRow } & Pick<PageProps, 'request' | 'openMap'>) {
  const { t, language } = useI18n();
  const [affected, setAffected] = useState<Affected | null>(null);
  const [critical, setCritical] = useState<Critical | null>(null);
  useEffect(() => {
    let cancelled = false;
    const type = encodeURIComponent(row.utilityType);
    request<Affected>(`/networks/outage/affected?type=${type}`)
      .then((value) => {
        if (!cancelled) setAffected(value);
      })
      .catch(() => {
        if (!cancelled) setAffected({ total: 0, buildings: [] });
      });
    request<Critical>(`/networks/outage/critical?type=${type}&limit=${SHOWN}`)
      .then((value) => {
        if (!cancelled) setCritical(value);
      })
      .catch(() => {
        if (!cancelled) setCritical({ total: 0, segments: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [request, row.utilityType]);
  const id = `dash-network-${row.utilityType}`;
  const title = t(`outage.type.${row.utilityType}` as MessageKey);
  const name = (building: Affected['buildings'][number]) =>
    toLatinDigits(String((language === 'en' ? building.name || building.nameAr : building.nameAr || building.name) || '')) ||
    t('admin.unnamed.buildingOfUse', { use: dataLabel('admin.enum', building.use) });
  const figures: [MessageKey, string][] = [
    ['outage.company.segmentsOut', n(row.counts.brokenSegments)],
    ['outage.company.nodesOut', n(row.counts.brokenNodes)],
    ['outage.company.buildingsWithout', n(row.counts.buildingsWithoutService)],
    ['outage.company.kmWithout', t('outage.company.km', { value: formatNumber(row.counts.kmWithoutService, { maximumFractionDigits: 1 }) })],
  ];
  return (
    <section className={styles.card} aria-labelledby={id} data-network={row.utilityType}>
      <header className={styles.cardHead}>
        <h2 id={id}>
          {t('outage.company.title')} <span aria-hidden="true">·</span> {title}
        </h2>
        {row.sampleData ? <Badge tone="warning">{t('access.sample.badge')}</Badge> : undefined}
      </header>
      <div className={styles.cardBody}>
        <dl className={styles.networkFigures}>
          {figures.map(([label, value]) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        <div className={styles.networkLists}>
          <div>
            <h3>{t('outage.company.affected')}</h3>
            {!affected ? (
              <Skeleton height={60} />
            ) : affected.buildings.length === 0 ? (
              <p className={ui.muted}>{t('outage.company.affectedEmpty')}</p>
            ) : (
              <>
                <ol className={styles.plainList}>
                  {affected.buildings.slice(0, SHOWN).map((building) => (
                    <li key={building.id}>
                      <span>
                        <strong>{name(building)}</strong>
                        <small>
                          <bdi dir="ltr">{building.externalId || building.id.slice(0, 8)}</bdi>
                          {building.district ? (
                            <>
                              {' '}
                              <span aria-hidden="true">/</span> {toLatinDigits(building.district)}
                            </>
                          ) : null}
                        </small>
                      </span>
                      <IconButton
                        icon="locate"
                        label={t('console.dashboard.top.viewOnMap', { name: name(building) })}
                        onClick={() => openMap(building.externalId || undefined)}
                        size="sm"
                        side="bottom-end"
                        disabled={!building.externalId}
                      />
                    </li>
                  ))}
                </ol>
                {affected.total > SHOWN && <p className={ui.muted}>{t('outage.company.more', { count: n(affected.total - SHOWN) })}</p>}
              </>
            )}
          </div>
          <div>
            <h3>{t('outage.company.critical')}</h3>
            <p className={styles.coverage}>{t('outage.company.criticalNote')}</p>
            {!critical ? (
              <Skeleton height={60} />
            ) : critical.segments.length === 0 ? (
              <p className={ui.muted}>{t('outage.company.criticalEmpty')}</p>
            ) : (
              <>
                <ol className={styles.plainList}>
                  {critical.segments.map((segment) => (
                    <li key={segment.segmentId}>
                      <span>
                        <strong>
                          <bdi dir="ltr">{segment.externalId || segment.segmentId.slice(0, 8)}</bdi>
                        </strong>
                        <small>{t('outage.company.criticalCuts', { count: n(segment.buildingsCutOff) })}</small>
                      </span>
                    </li>
                  ))}
                </ol>
                {critical.total > critical.segments.length && (
                  <p className={ui.muted}>{t('outage.company.more', { count: n(critical.total - critical.segments.length) })}</p>
                )}
              </>
            )}
            <button type="button" className={styles.link} onClick={() => openMap('analysis')}>
              {t('outage.company.openAnalysis')}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

export function CompanyNetworks({ rows, request, openMap }: { rows: OutageRow[] | null } & Pick<PageProps, 'request' | 'openMap'>) {
  const { t } = useI18n();
  if (!rows)
    return (
      <div className={styles.networkGrid}>
        <Skeleton height={220} />
      </div>
    );
  if (!rows.length) return <p className={ui.muted}>{t('console.dashboard.empty.register')}</p>;
  return (
    <div className={styles.networkGrid}>
      {rows.map((row) => (
        <NetworkCard key={row.utilityType} row={row} request={request} openMap={openMap} />
      ))}
    </div>
  );
}

/** Share of buildings at good or excellent, per active operator (and the best of all) and technology. */
export function TelecomCoverage({ counts, operators: list }: { counts: CountTable | null; operators: Operator[] | null }) {
  const { t, language } = useI18n();
  const byId = new Map((list ?? []).map((operator) => [operator.id, operator]));
  const operators: OperatorChoice[] = [
    ...pickable(list ?? [])
      .map((operator) => operator.id)
      .filter((id) => counts?.[id]),
    ALL_OPERATORS,
  ];
  const technologies: TechnologyChoice[] = [...TECHNOLOGIES, 'BEST'];
  const cell = (operator: OperatorChoice, technology: TechnologyChoice) => {
    const level = counts?.[operator]?.[technology];
    if (!level) return null;
    const total = level.excellent + level.good + level.weak + level.none;
    return total ? ((level.excellent + level.good) / total) * 100 : null;
  };
  return (
    <section className={styles.card} aria-labelledby="dash-telecom">
      <header className={styles.cardHead}>
        <h2 id="dash-telecom">{t('telecom.dashboard.coverageTable')}</h2>
      </header>
      <div className={styles.cardBody}>
        {!counts || !list ? (
          <Skeleton height={120} />
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.coverageTable}>
              <caption className={styles.srOnly}>{t('telecom.dashboard.coverageTable')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('telecom.dashboard.operator')}</th>
                  {technologies.map((technology) => (
                    <th key={technology} scope="col">
                      {technology === 'BEST' ? t('telecom.technology.best') : <bdi dir="ltr">{technology}</bdi>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {operators.map((operator) => (
                  <tr key={operator}>
                    <th scope="row">
                      {operator === ALL_OPERATORS ? (
                        t('telecom.operator.bestOfAll')
                      ) : (
                        <bdi>{toLatinDigits(operatorName(byId.get(operator), language) || byId.get(operator)?.code || '')}</bdi>
                      )}
                    </th>
                    {technologies.map((technology) => {
                      const value = cell(operator, technology);
                      return (
                        <td key={technology}>{value == null ? <Empty /> : <bdi>{formatPercent(value, undefined, value < 10 && value % 1 ? 1 : 0)}</bdi>}</td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className={styles.coverage}>{t('telecom.dashboard.coverageTableNote')}</p>
        <p className={ui.muted}>{t('telecom.estimateNote')}</p>
      </div>
    </section>
  );
}
