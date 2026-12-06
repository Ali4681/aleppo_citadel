'use client';
/**
 * Settings → Ranking evaluation (settings.manage). Draws a random sample of 30 scored buildings (shown in random order
 * and without scores, so the expert is not led by the system), lets the expert tick their 10 most urgent, then the API
 * computes Precision@10 against the system's top 10 within the same sample and saves it with who and when.
 */
import { useCallback, useEffect, useState } from 'react';
import styles from './priority.module.css';
import type { PageProps } from '../AdminConsole';
import { Banner, DamageChip, Empty, Icon, Skeleton, button, ui } from '../ui';
import { SettingsSection } from './PrioritySettings';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { Money } from '../Money';
import { formatDateTime, formatPercent, toLatinDigits } from '@/i18n/format';

type SampleBuilding = { id: string; name: string | null; nameAr: string | null; externalId: string | null; district: string | null; use: string; damagePercent: number | null; heritageProtected: boolean; repairCost: number | null; costCurrency: string | null; nearMajorRoad: boolean };
type Saved = { id: string; k: number; precision: number; expertIds: string[]; systemIds: string[]; hits: string[]; createdAt: string };
type Past = { id: string; k: number; precision: number; sampleSize: number; createdAt: string; createdByName: string | null; createdByEmail: string | null; note: string | null };
const K = 10;

export default function PriorityEvaluation({ request, notify }: Pick<PageProps, 'request' | 'notify'>) {
  const { t, language } = useI18n();
  const [sample, setSample] = useState<SampleBuilding[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<Saved | null>(null);
  const [history, setHistory] = useState<Past[] | null>(null);
  const [busy, setBusy] = useState<'draw' | 'save' | null>(null);
  const [error, setError] = useState('');

  const loadHistory = useCallback(() => { request<Past[]>('/priorities/evaluations').then(setHistory).catch(() => setHistory([])); }, [request]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const name = (building: Pick<SampleBuilding, 'name' | 'nameAr' | 'use'>) => {
    const own = language === 'en' ? building.name || building.nameAr : building.nameAr || building.name;
    return own ? toLatinDigits(own) : building.use !== 'OTHER' ? t('admin.unnamed.buildingOfUse', { use: dataLabel('admin.enum', building.use) }) : t('admin.unnamed.building');
  };
  const draw = async () => {
    setBusy('draw'); setError(''); setResult(null); setPicked([]); setNote('');
    try { setSample((await request<{ data: SampleBuilding[] }>('/priorities/evaluations/sample?size=30')).data); }
    catch (reason) { setError((reason as { code?: string }).code === 'TOO_FEW_SCORED' ? t('priority.evaluation.tooFew') : reason instanceof Error ? reason.message : t('admin.error.server')); }
    finally { setBusy(null); }
  };
  const toggle = (id: string) => setPicked((old) => (old.includes(id) ? old.filter((item) => item !== id) : old.length < K ? [...old, id] : old));
  const save = async () => {
    if (!sample || picked.length !== K) return;
    setBusy('save'); setError('');
    try {
      const saved = await request<Saved>('/priorities/evaluations', { method: 'POST', body: JSON.stringify({ sampleIds: sample.map((item) => item.id), expertIds: picked, ...(note.trim() ? { note: note.trim() } : {}) }) });
      setResult(saved); notify(t('priority.evaluation.saved')); loadHistory();
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('admin.error.save')); }
    finally { setBusy(null); }
  };
  const byId = new Map((sample ?? []).map((item) => [item.id, item]));
  const listOf = (ids: string[], hits: Set<string>) => <ol>{ids.map((id) => { const item = byId.get(id); return <li key={id}>{item ? <>{name(item)}<small><bdi dir="ltr">{toLatinDigits(String(item.externalId || item.id))}</bdi></small></> : <code dir="ltr">{id}</code>}{hits.has(id) && <> <span className={styles.muted}>({t('priority.evaluation.inBoth')})</span></>}</li>; })}</ol>;

  return <SettingsSection id="settings-evaluation" title={t('priority.evaluation.title')} description={t('priority.evaluation.help')}>
    <div className={styles.form}>
      {error && <div className={styles.block}><Banner tone="danger" onDismiss={() => setError('')}>{error}</Banner></div>}
      <div className={`${styles.foot} ${styles.footRule}`}>
        <span className={styles.muted} role="status">{sample ? t('priority.evaluation.sample', { count: sample.length }) : ''}</span>
        <button type="button" className={button(sample ? 'secondary' : 'primary')} onClick={() => void draw()} disabled={busy !== null} aria-busy={busy === 'draw'}><Icon name="refresh" />{t(sample ? 'priority.evaluation.redraw' : 'priority.evaluation.draw')}</button>
      </div>

      {result && <div className={styles.result} role="status">
        <div className={styles.summary}>
          <span className={styles.muted}>{t('priority.evaluation.precision')}</span>
          <span className={styles.scoreBig}><bdi dir="ltr">{formatPercent(result.precision * 100)}</bdi></span>
          <span className={styles.muted}>{t('priority.evaluation.result', { hits: result.hits.length })}</span>
        </div>
        <div className={styles.compare}>
          <div><h4>{t('priority.evaluation.expertTop')}</h4>{listOf(result.expertIds, new Set(result.hits))}</div>
          <div><h4>{t('priority.evaluation.systemTop')}</h4>{listOf(result.systemIds, new Set(result.hits))}</div>
        </div>
      </div>}

      {sample && !result && <>
        <div className={styles.sampleScroll}>
          <table className={styles.sample}>
            <caption className={styles.srOnly}>{t('priority.evaluation.sample', { count: sample.length })}</caption>
            <thead><tr><th scope="col"><span className={styles.srOnly}>{t('priority.evaluation.picked', { count: picked.length })}</span></th><th scope="col">{t('priority.evaluation.building')}</th><th scope="col">{t('priority.evaluation.use')}</th><th scope="col">{t('priority.evaluation.damage')}</th><th scope="col">{t('priority.evaluation.facts')}</th></tr></thead>
            <tbody>{sample.map((item) => {
              const checked = picked.includes(item.id), title = name(item);
              return <tr key={item.id} data-picked={checked ? '' : undefined}>
                <td><input type="checkbox" checked={checked} disabled={!checked && picked.length >= K} onChange={() => toggle(item.id)} aria-label={t('priority.evaluation.pick', { name: title })} /></td>
                <th scope="row" className={styles.sampleName}><span>{title}</span><br /><small className={styles.muted}><bdi dir="ltr">{toLatinDigits(String(item.externalId || item.id))}</bdi></small></th>
                <td>{dataLabel('admin.enum', item.use)}</td>
                <td><DamageChip value={item.damagePercent} /></td>
                <td><ul className={styles.facts}>
                  {item.heritageProtected && <li>{t('priority.reason.heritage')}</li>}
                  {item.nearMajorRoad && <li>{t('priority.reason.nearRoad')}</li>}
                  {item.repairCost != null ? <li><Money amount={item.repairCost} currency={item.costCurrency || 'USD'} /></li> : null}
                  {!item.heritageProtected && !item.nearMajorRoad && item.repairCost == null && <li><Empty /></li>}
                </ul></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className={styles.block}>
          <div className={ui.field}><label htmlFor="evaluation-note">{t('priority.evaluation.note')}</label><input id="evaluation-note" className={ui.input} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></div>
        </div>
        <div className={styles.foot}>
          <span className={styles.muted} role="status">{t('priority.evaluation.picked', { count: picked.length })}</span>
          <button type="button" className={button('primary')} disabled={picked.length !== K || busy !== null} aria-busy={busy === 'save'} onClick={() => void save()}>{busy === 'save' ? t('priority.evaluation.computing') : t('priority.evaluation.compute')}</button>
        </div>
      </>}

      <div className={styles.block}><h3>{t('priority.evaluation.history')}</h3></div>
      {!history ? <div className={styles.block}><Skeleton height={16} /></div> : history.length === 0 ? <div className={styles.block}><p className={styles.muted}>{t('priority.evaluation.historyEmpty')}</p></div>
        : <table className={styles.history}>
          <thead><tr><th scope="col">{t('priority.evaluation.date')}</th><th scope="col">{t('priority.evaluation.by')}</th><th scope="col" className={styles.num}>{t('priority.evaluation.size')}</th><th scope="col" className={styles.num}>{t('priority.evaluation.precision')}</th></tr></thead>
          <tbody>{history.map((row) => <tr key={row.id} title={row.note ?? undefined}>
            <td>{formatDateTime(row.createdAt)}</td><td>{row.createdByName || row.createdByEmail || t('console.recent.system')}</td>
            <td className={styles.num}><bdi dir="ltr">{row.sampleSize}</bdi></td><td className={styles.num}><bdi dir="ltr">{formatPercent(row.precision * 100)}</bdi></td>
          </tr>)}</tbody>
        </table>}
    </div>
  </SettingsSection>;
}
