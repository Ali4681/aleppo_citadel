'use client';
/**
 * Telecom towers (towers.view and the telecommunications network): masts of every operator (the managed list, GET
 * /telecom/operators) with filters by operator (one per active operator, plus All), technology and status (only
 * matching towers are listed, with counts per operator; towers of an inactive operator show a note), and the coverage ESTIMATE per
 * operator and technology as buildings per level. towers.edit changes a tower's status here (and adds, moves and edits
 * towers on the 3D map); records.delete deletes and restores. Every change goes to the change log.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import styles from '../register/register.module.css';
import own from './telecom.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Empty, Icon, IconButton, Skeleton, button, cx, ui, type Tone } from '../ui';
import { Select } from '../Select';
import { useI18n } from '@/i18n/react';
import { formatNumber, toLatinDigits } from '@/i18n/format';
import {
  ALL_OPERATORS,
  LEVELS,
  STATUSES,
  TECHNOLOGIES,
  operatorName,
  operatorToken,
  levelToken,
  pickable,
  technologyLabel,
  towerName,
  type CountTable,
  type Operator,
  type OperatorChoice,
  type OperatorList,
  type Technology,
  type TechnologyChoice,
  type Tower,
  type TowerList,
  type TowerStatus,
} from '@/lib/telecom';

const STATUS_TONE: Record<TowerStatus, Tone> = { ACTIVE: 'success', DOWN: 'neutral', MAINTENANCE: 'warning', PLANNED: 'info' };

export default function TowersPage({ request, can, notify, openMap }: PageProps) {
  const { t, language } = useI18n();
  const [operators, setOperators] = useState<Operator[]>([]);
  const [operator, setOperator] = useState<OperatorChoice>(ALL_OPERATORS);
  const [technologies, setTechnologies] = useState<Technology[]>([]);
  const [status, setStatus] = useState<TowerStatus | ''>('');
  const [deleted, setDeleted] = useState(false);
  const [list, setList] = useState<TowerList | null>(null);
  const [counts, setCounts] = useState<CountTable | null>(null);
  const [coverageOperator, setCoverageOperator] = useState<OperatorChoice>(ALL_OPERATORS);
  const [coverageTechnology, setCoverageTechnology] = useState<TechnologyChoice>('4G');
  const [error, setError] = useState('');
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const editable = can('towers.edit'),
    removable = editable && can('records.delete');

  const load = useCallback(() => {
    setError('');
    const query = new URLSearchParams();
    if (operator !== ALL_OPERATORS) query.set('operator', operator);
    if (technologies.length) query.set('technology', technologies.join(','));
    if (status) query.set('status', status);
    if (deleted && removable) query.set('includeDeleted', 'true');
    request<TowerList>(`/telecom/towers?${query}`)
      .then(setList)
      .catch((reason: Error) => setError(reason.message));
  }, [deleted, operator, removable, request, status, technologies]);
  useEffect(() => {
    load();
  }, [load]);
  const loadOperators = useCallback(() => {
    request<OperatorList>('/telecom/operators')
      .then((result) => setOperators(result.data))
      .catch(() => setOperators([]));
  }, [request]);
  useEffect(() => {
    loadOperators();
  }, [loadOperators]);
  const loadCounts = useCallback(() => {
    request<{ counts: CountTable }>('/telecom/coverage/buildings')
      .then((result) => setCounts(result.counts))
      .catch(() => setCounts(null));
  }, [request]);
  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const change = async (tower: Tower, path: string, init: RequestInit, message: string) => {
    try {
      await request(path, init);
      notify(message);
      load();
      window.setTimeout(loadCounts, 1500);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.server'));
    }
  };
  const setTowerStatus = (tower: Tower, next: string) =>
    change(
      tower,
      `/telecom/towers/${tower.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: next }) },
      t('telecom.towers.statusChanged', { name: towerName(tower, language) }),
    );
  const remove = (tower: Tower) =>
    change(tower, `/telecom/towers/${tower.id}`, { method: 'DELETE' }, t('telecom.towers.deleted', { name: towerName(tower, language) }));
  const restore = (tower: Tower) =>
    change(tower, `/telecom/towers/${tower.id}/restore`, { method: 'POST' }, t('telecom.towers.restored', { name: towerName(tower, language) }));
  const toggleTechnology = (technology: Technology) =>
    setTechnologies((old) => (old.includes(technology) ? old.filter((item) => item !== technology) : [...old, technology]));

  const rows = list?.data ?? [];
  const level = counts?.[coverageOperator]?.[coverageTechnology];
  const levelTotal = level ? LEVELS.reduce((sum, key) => sum + level[key], 0) : 0;
  const byId = useMemo(() => new Map(operators.map((item) => [item.id, item])), [operators]);
  const active = useMemo(() => pickable(operators), [operators]);
  const nameOf = (id: string) => {
    const item = byId.get(id);
    return item ? toLatinDigits(operatorName(item, language) || item.code) : '';
  };
  const operatorLabel = (value: OperatorChoice) => (value === ALL_OPERATORS ? t('telecom.operator.all') : nameOf(value));
  const inactive = (id: string) => {
    const item = byId.get(id);
    return Boolean(item && (item.status !== 'ACTIVE' || item.deletedAt));
  };
  // Coverage: each operator the counts include (active ones), then the best of all.
  const coverageChoices = [...active.map((item) => item.id).filter((id) => counts?.[id]), ALL_OPERATORS];
  const statusOptions = useMemo(() => STATUSES.map((value) => ({ value, label: t(`telecom.status.${value}`) })), [t]);

  return (
    <div className={styles.page}>
      <div className={styles.listColumn}>
        <header className={styles.pageHeader}>
          <div>
            <h1>{t('telecom.nav.towers')}</h1>
            <p>{t('telecom.towers.description')}</p>
          </div>
          <div className={styles.headerActions}>
            <IconButton
              icon="refresh"
              label={t('admin.refresh')}
              onClick={() => {
                load();
                loadCounts();
                loadOperators();
              }}
              variant="outline"
              side="bottom-end"
            />
            <button type="button" className={button('secondary')} onClick={() => openMap('towers')}>
              <Icon name="map" />
              {t('telecom.towers.openMap')}
            </button>
            {editable && (
              <button type="button" className={button('primary')} onClick={() => openMap('tower:new')}>
                <Icon name="plus" />
                {t('telecom.towers.add')}
              </button>
            )}
          </div>
        </header>
        <Banner tone="info">{t('telecom.estimateNote')}</Banner>
        {error && (
          <Banner tone="danger" onDismiss={() => setError('')}>
            {error}
          </Banner>
        )}

        <dl className={styles.kpis}>
          <div className={styles.kpi}>
            <dt>{t('telecom.towers.shown')}</dt>
            <dd>{list ? <bdi className={styles.kpiValue}>{n(list.total)}</bdi> : <Skeleton width={56} height={24} />}</dd>
            <dd className={styles.kpiNote}>{t('telecom.towers.shownNote')}</dd>
          </div>
          {active.map((item) => (
            <div key={item.id} className={styles.kpi}>
              <dt>
                <span className={own.dot} style={{ background: `var(${operatorToken(item)})` }} aria-hidden="true" />
                <bdi>{operatorLabel(item.id)}</bdi>
              </dt>
              <dd>{list ? <bdi className={styles.kpiValue}>{n(list.counts[item.id] ?? 0)}</bdi> : <Skeleton width={56} height={24} />}</dd>
              <dd className={styles.kpiNote}>
                {t('telecom.towers.active', {
                  count: rows.filter((tower) => tower.operatorId === item.id && tower.status === 'ACTIVE' && !tower.deletedAt).length,
                })}
              </dd>
            </div>
          ))}
        </dl>

        <section className={own.card} aria-labelledby="coverage-title">
          <div className={own.cardHead}>
            <h2 id="coverage-title">{t('telecom.coverage.buildingsTitle')}</h2>
            <div className={own.choices}>
              <div className={own.segmented} role="group" aria-label={t('telecom.filter.operator')}>
                {coverageChoices.map((value) => (
                  <button key={value} type="button" aria-pressed={coverageOperator === value} onClick={() => setCoverageOperator(value)}>
                    {value === ALL_OPERATORS ? t('telecom.operator.bestOfAll') : <bdi>{operatorLabel(value)}</bdi>}
                  </button>
                ))}
              </div>
              <div className={own.segmented} role="group" aria-label={t('telecom.filter.technology')}>
                {([...TECHNOLOGIES, 'BEST'] as TechnologyChoice[]).map((value) => (
                  <button key={value} type="button" aria-pressed={coverageTechnology === value} onClick={() => setCoverageTechnology(value)}>
                    {value === 'BEST' ? t('telecom.technology.best') : <bdi dir="ltr">{value}</bdi>}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {!level ? (
            <Skeleton height={28} />
          ) : (
            <>
              <div className={own.bar} role="img" aria-label={LEVELS.map((key) => `${t(`telecom.level.${key}`)}: ${n(level[key])}`).join(', ')}>
                {LEVELS.map((key) => level[key] > 0 && <span key={key} style={{ flexGrow: level[key], background: `var(${levelToken(key)})` }} />)}
              </div>
              <ul className={own.legend}>
                {LEVELS.map((key) => (
                  <li key={key}>
                    <span className={own.swatch} style={{ background: `var(${levelToken(key)})` }} aria-hidden="true" />
                    {t(`telecom.level.${key}`)}
                    <bdi className={styles.figure}>{n(level[key])}</bdi>
                    <span className={ui.muted}>{levelTotal ? `${formatNumber((100 * level[key]) / levelTotal, { maximumFractionDigits: 1 })}%` : ''}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className={styles.tableCard} aria-label={t('telecom.nav.towers')}>
          <div className={own.filters}>
            <div className={own.segmented} role="group" aria-label={t('telecom.filter.operator')}>
              {[ALL_OPERATORS, ...active.map((item) => item.id)].map((value) => (
                <button key={value} type="button" aria-pressed={operator === value} onClick={() => setOperator(value)}>
                  <bdi>{operatorLabel(value)}</bdi>
                </button>
              ))}
            </div>
            <div className={own.segmented} role="group" aria-label={t('telecom.filter.technology')}>
              {TECHNOLOGIES.map((value) => (
                <button key={value} type="button" aria-pressed={technologies.includes(value)} onClick={() => toggleTechnology(value)}>
                  <bdi dir="ltr">{value}</bdi>
                </button>
              ))}
            </div>
            <Select
              className={own.statusFilter}
              aria-label={t('telecom.filter.status')}
              value={status}
              onChange={(event) => setStatus(event.target.value as TowerStatus | '')}
              options={[{ value: '', label: t('telecom.filter.allStatuses') }, ...statusOptions]}
            />
            {removable && (
              <label className={own.check}>
                <input type="checkbox" checked={deleted} onChange={(event) => setDeleted(event.target.checked)} />
                {t('telecom.filter.deleted')}
              </label>
            )}
          </div>
          <div className={styles.tableScroll} aria-busy={!list}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{t('telecom.nav.towers')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.nameHead}>
                    {t('telecom.field.name')}
                  </th>
                  <th scope="col">{t('telecom.field.operator')}</th>
                  <th scope="col">{t('telecom.field.technologies')}</th>
                  <th scope="col">{t('telecom.field.status')}</th>
                  <th scope="col" className={styles.hideNarrow}>
                    {t('telecom.field.height')}
                  </th>
                  <th scope="col" className={styles.hideNarrow}>
                    {t('admin.field.district')}
                  </th>
                  <th scope="col" className={styles.actionsHead}>
                    <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {!list
                  ? Array.from({ length: 6 }, (_, index) => (
                      <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                        {Array.from({ length: 7 }, (__, cell) => (
                          <td key={cell}>
                            <Skeleton width="60%" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : rows.map((tower) => (
                      <tr key={tower.id} className={cx(styles.row, tower.deletedAt && own.deletedRow)}>
                        <th scope="row" className={styles.nameCell}>
                          <button type="button" className={styles.rowLink} onClick={() => openMap(`tower:${tower.id}`)}>
                            {towerName(tower, language)}
                          </button>
                          <small>{tower.source === 'simulated' ? t('telecom.towers.sample') : t('telecom.towers.manual')}</small>
                        </th>
                        <td>
                          <span className={own.operator}>
                            <span className={own.dot} style={{ background: `var(${operatorToken(byId.get(tower.operatorId))})` }} aria-hidden="true" />
                            <bdi>{operatorLabel(tower.operatorId)}</bdi>
                          </span>
                          {inactive(tower.operatorId) && <small className={ui.muted}> · {t('telecom.towers.operatorInactive')}</small>}
                        </td>
                        <td>
                          <bdi dir="ltr" className={own.tech}>
                            {technologyLabel(tower)}
                          </bdi>
                        </td>
                        <td>
                          {editable && !tower.deletedAt ? (
                            <Select
                              className={own.statusSelect}
                              aria-label={t('telecom.towers.changeStatus', { name: towerName(tower, language) })}
                              value={tower.status}
                              onChange={(event) => void setTowerStatus(tower, event.target.value)}
                              options={statusOptions}
                            />
                          ) : (
                            <Badge tone={tower.deletedAt ? 'danger' : STATUS_TONE[tower.status]}>
                              {tower.deletedAt ? t('telecom.status.deleted') : t(`telecom.status.${tower.status}`)}
                            </Badge>
                          )}
                        </td>
                        <td className={styles.hideNarrow}>
                          <bdi className={styles.figure}>{formatNumber(tower.antennaHeightM, { maximumFractionDigits: 1 })}</bdi> {t('telecom.unit.m')}
                        </td>
                        <td className={styles.hideNarrow}>{tower.district || <Empty />}</td>
                        <td className={styles.actionsCell}>
                          <IconButton
                            icon="map"
                            label={t('telecom.towers.showOnMap', { name: towerName(tower, language) })}
                            onClick={() => openMap(`tower:${tower.id}`)}
                            side="bottom-end"
                          />
                          {removable &&
                            (tower.deletedAt ? (
                              <IconButton
                                icon="restore"
                                label={t('telecom.towers.restore', { name: towerName(tower, language) })}
                                onClick={() => void restore(tower)}
                                side="bottom-end"
                              />
                            ) : (
                              <IconButton
                                icon="trash"
                                label={t('telecom.towers.delete', { name: towerName(tower, language) })}
                                onClick={() => void remove(tower)}
                                side="bottom-end"
                              />
                            ))}
                        </td>
                      </tr>
                    ))}
                {list && !rows.length && (
                  <tr>
                    <td colSpan={7} className={styles.emptyCell}>
                      <div className={styles.emptyState}>
                        <strong>{t('telecom.towers.emptyTitle')}</strong>
                        <p>{t('telecom.towers.emptyBody')}</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
