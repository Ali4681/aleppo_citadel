'use client';
/**
 * The building panel's "Intervention priority" section (dashboard.view): the score with its rank, the bar split by
 * criterion and the table of value × weight = points, from GET /priorities/buildings/:id. Buildings without an
 * approved damage value have no score and the section says why.
 */
import { useEffect, useState } from 'react';
import styles from './priority.module.css';
import { Collapsible, Icon, Skeleton } from '../ui';
import { useStoredState } from '../storage';
import type { Request } from '../session';
import { Breakdown, points } from './parts';
import { useI18n } from '@/i18n/react';
import type { PriorityRow, Weights } from '@/lib/priority';

type Answer = ({ scored: true; rank: number; total: number } & PriorityRow & { weights: Weights }) | { scored: false; weights: Weights };

export default function PrioritySection({ buildingId, request, version }: { buildingId: string; request: Request; version?: unknown }) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useStoredState<boolean>('console.building.priority', true);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    request<Answer>(`/priorities/buildings/${encodeURIComponent(buildingId)}`).then((result) => { if (!cancelled) setAnswer(result); }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [buildingId, request, version]);

  return <Collapsible id="building-priority" variant="section" title={t('priority.panelTitle')} open={open} onOpenChange={setOpen}
    meta={answer?.scored ? <span className={styles.score}><bdi dir="ltr">{points(answer.score)}</bdi></span> : undefined}>
    <div className={styles.root}>
      {failed ? <p className={styles.muted}>{t('admin.error.server')}</p>
        : !answer ? <><Skeleton width={96} height={28} /><Skeleton height={10} /></>
        : answer.scored ? <Breakdown row={answer} weights={answer.weights} rank={answer.rank} total={answer.total} />
        : <p className={styles.muted}>{t('priority.panel.notScored')}</p>}
      <p className={styles.note}><Icon name="info" />{t('priority.suggestion')}</p>
    </div>
  </Collapsible>;
}
