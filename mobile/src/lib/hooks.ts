/** Screens read local data through these hooks; they re-read whenever something was written (useDataVersion). */
import { useEffect, useMemo, useState } from 'react';
import type { AiStatus, Area, Counts, FieldBuilding, ServerAssessment } from './api';
import { useAuth } from './auth';
import { kvGet, useDataVersion, type Topic } from './db';
import {
  areaProgress,
  buildingsCachedAt,
  cachedAreas,
  cachedServerLists,
  listAssessments,
  listBuildings,
  type AreaProgress,
  type LocalAssessment,
  type ServerLists,
} from './store';
import { cachedAiStatus } from './sync';

function useLoad<T>(topic: Topic, load: (() => Promise<T>) | null, deps: unknown[]): T | undefined {
  const version = useDataVersion(topic);
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    if (!load) return;
    let alive = true;
    void load()
      .then((next) => {
        if (alive) setValue(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps]);
  return value;
}

export function useLocalAssessments() {
  const { user } = useAuth();
  return useLoad<LocalAssessment[]>('assessments', user ? () => listAssessments(user.id) : null, [user?.id]);
}

export function useServerLists() {
  const { user } = useAuth();
  return useLoad<ServerLists | null>('reference', user ? () => cachedServerLists(user.id) : null, [user?.id]);
}

export function useCounts() {
  const { user } = useAuth();
  return useLoad<Counts | null>('reference', user ? () => kvGet<Counts>(`counts:${user.id}`) : null, [user?.id]);
}

export function useBuildings() {
  const { user } = useAuth();
  return useLoad<{ list: (FieldBuilding & { search: string })[]; at: string | null }>(
    'buildings',
    user ? async () => ({ list: await listBuildings(user.id), at: await buildingsCachedAt(user.id) }) : null,
    [user?.id],
  );
}

export function useAreas() {
  const { user } = useAuth();
  return useLoad<{ allAreas: boolean; areas: Area[] } | null>('reference', user ? () => cachedAreas(user.id) : null, [user?.id]);
}

export function useAiStatus() {
  return useLoad<(AiStatus & { at: string }) | null>('reference', () => cachedAiStatus(), []);
}

/** Which tab a local assessment belongs to. */
export function localBucket(item: LocalAssessment): 'drafts' | 'pending' | 'done' {
  if (item.syncState === 'pending' || item.syncState === 'error' || item.syncState === 'blocked') return 'pending';
  if (item.syncState === 'editing' || item.intent === 'draft' || item.serverStatus === 'DRAFT') return 'drafts';
  return 'done';
}

export type ServerItem = ServerAssessment;

/** Drafts, waiting to sync, submitted and rejected, counted once for Home and the tab bar badge (same rules as before). */
export function workCountsFrom(local: LocalAssessment[] | undefined, server: ServerLists | null | undefined, counts: Counts | null | undefined) {
  const list = local ?? [];
  const localServerIds = new Set(list.map((item) => item.serverId).filter(Boolean));
  return {
    loaded: local !== undefined,
    drafts: list.filter((item) => localBucket(item) === 'drafts').length + (server?.DRAFT ?? []).filter((item) => !localServerIds.has(item.id)).length,
    pending: list.filter((item) => localBucket(item) === 'pending').length,
    submitted: counts?.mine.SUBMITTED ?? server?.SUBMITTED?.length ?? 0,
    rejected: counts?.mine.REJECTED ?? server?.REJECTED?.length ?? 0,
  };
}

export function useWorkCounts() {
  return workCountsFrom(useLocalAssessments(), useServerLists(), useCounts());
}

/* ---------------- Home ---------------- */

export type RecentEntry = { kind: 'local'; item: LocalAssessment; at: string } | { kind: 'server'; item: ServerAssessment; at: string };

const DAY = 86_400_000;
/** Local midnight of `now`, and of the week's first day (Sunday: the Syrian work week runs Sunday to Thursday). */
function dayBounds(now: number) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const week = new Date(day);
  week.setDate(day.getDate() - day.getDay());
  return { today: day.getTime(), week: week.getTime() };
}

/**
 * Everything Home shows about the engineer's own work, from one read of each source (this phone, the cached server
 * lists, the server's counters). Re-derived only when one of them changes or the day (`now`) moves.
 * - today / week: assessments started (created) since local midnight / since Sunday, on the phone or the server,
 *   each counted once (a local copy and its server copy are the same assessment).
 * - recent: the latest work, the server copy hidden while the phone holds unsent changes (same rule as My assessments).
 */
export function useHomeData(now: number) {
  const local = useLocalAssessments();
  const server = useServerLists();
  const counts = useCounts();
  return useMemo(() => {
    const work = workCountsFrom(local, server, counts);
    const list = local ?? [];
    const serverAll = (['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const).flatMap((status) => server?.[status] ?? []);
    const localServerIds = new Set(list.map((item) => item.serverId).filter(Boolean) as string[]);
    const localIds = new Set(list.map((item) => item.localId));
    const serverOnly = serverAll.filter((item) => !localServerIds.has(item.id) && !(item.clientId && localIds.has(item.clientId)));
    const { today, week } = dayBounds(now);
    const created = [...list.map((item) => item.createdAt), ...serverOnly.map((item) => item.createdAt)]
      .map((value) => new Date(value).getTime())
      .filter(Number.isFinite);
    const recent: RecentEntry[] = [
      ...list.map((item): RecentEntry => ({ kind: 'local', item, at: item.updatedAt })),
      ...serverOnly.map((item): RecentEntry => ({ kind: 'server', item, at: item.reviewedAt ?? item.submittedAt ?? item.updatedAt })),
    ]
      .sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : 0))
      .slice(0, 4);
    return {
      ...work,
      approved: counts?.mine.APPROVED ?? server?.APPROVED?.length ?? 0,
      today: created.filter((at) => at >= today && at < today + DAY).length,
      week: created.filter((at) => at >= week && at < today + DAY).length,
      recent,
    };
  }, [local, server, counts, now]);
}

/** Cached buildings per neighbourhood and how many are assessed (re-read only when the buildings cache changes). */
export function useAreaProgress() {
  const { user } = useAuth();
  return useLoad<AreaProgress[]>('buildings', user ? () => areaProgress(user.id) : null, [user?.id]);
}
