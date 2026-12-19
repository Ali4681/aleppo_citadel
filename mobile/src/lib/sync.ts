/**
 * Sends what was recorded on the phone, one assessment at a time, in an order that survives any interruption:
 *   1. make sure the server has the assessment (POST with the phone's id as clientId: a retry never duplicates it),
 *   2. delete photos removed here and upload new ones (each with its own clientId; the server classifies them),
 *   3. PATCH the final values, submitting when the engineer chose to.
 * A photo the server's building gate refuses (422 NOT_A_BUILDING) is flagged on the phone and never sent again; the
 * other photos still go. An assessment with a refused photo is saved on the server but not submitted: it waits as
 * "Needs attention" (lastError = NOT_A_BUILDING) until the engineer replaces or removes the photo, because a
 * submitted assessment can no longer change its photos.
 * A failure of the network, the server (5xx) or the rate limit retries later with backoff. A refusal (403, 404,
 * 409, 400) stops that assessment with the server's message until the engineer acts. A 401 stops everything until
 * the next sign-in. Nothing is deleted from the phone until the server has it.
 */
import { File } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { api, ApiError, type AiStatus, type Area, type Counts, type FieldBuilding, type Page, type ServerAssessment, type ServerPhoto } from './api';
import { kvGet, kvSet, notifyChange } from './db';
import { checkServer } from './reachability';
import { combine, suggestionFromServer, type AiResult, type Suggestion } from './damage';
import { estimateFromServer, type EstimateResult } from './estimate';
import {
  deleteAssessment,
  forgetPhoto,
  keptPhotos,
  listAssessments,
  loadAssessment,
  markPhotoRejected,
  rejectedPhotos,
  replaceBuildings,
  saveAreas,
  saveServerLists,
  updateAssessment,
  updatePhoto,
  type BuildingRef,
  type LocalAssessment,
  type ServerLists,
} from './store';

/* ---------------- status shown in the app ---------------- */

type Status = { running: boolean; lastSyncAt: string | null; lastError: string | null };
let status: Status = { running: false, lastSyncAt: null, lastError: null };
const listeners = new Set<() => void>();
const setStatus = (patch: Partial<Status>) => {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
};
export const useSyncStatus = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => status,
  );
export async function loadSyncStatus(userId: string) {
  setStatus({ lastSyncAt: await kvGet<string>(`lastSync:${userId}`) });
}

/*
 * Photos recorded offline are classified by the server when a sync uploads them. Each such result is announced once
 * per sync run (after the server lists are refreshed, so opening it finds the latest copy), for the in-app toast.
 */
export type AnalysedEvent = { localId: string; serverId: string; building: BuildingRef; suggestion: Suggestion };
let analysed: AnalysedEvent[] = [];
const analysedListeners = new Set<(events: AnalysedEvent[]) => void>();
export function subscribeAnalysed(listener: (events: AnalysedEvent[]) => void) {
  analysedListeners.add(listener);
  return () => {
    analysedListeners.delete(listener);
  };
}
function announceAnalysed(userId: string) {
  const events = analysed;
  analysed = [];
  if (!events.length) return;
  for (const listener of analysedListeners) listener(events);
  unseen = { userId, events: [...(unseen.userId === userId ? unseen.events : []), ...events] };
  for (const listener of unseenListeners) listener();
}

/*
 * The same results, kept until the engineer opens them from Home ("Needs your attention"), so a toast that was
 * missed is not lost. In memory for this session only, and per user.
 */
let unseen: { userId: string | null; events: AnalysedEvent[] } = { userId: null, events: [] };
const unseenListeners = new Set<() => void>();
export const useUnseenAnalysed = () =>
  useSyncExternalStore(
    (listener) => {
      unseenListeners.add(listener);
      return () => {
        unseenListeners.delete(listener);
      };
    },
    () => unseen,
  );
export function clearUnseenAnalysed() {
  unseen = { userId: null, events: [] };
  for (const listener of unseenListeners) listener();
}

/*
 * Photos the building gate refused during a sync, announced once per run for the toast (the engineer replaces them).
 */
export const NOT_A_BUILDING = 'NOT_A_BUILDING';
export type RejectedEvent = { localId: string; serverId: string | null; building: BuildingRef; count: number };
let refused: RejectedEvent[] = [];
const refusedListeners = new Set<(events: RejectedEvent[]) => void>();
export function subscribeRejected(listener: (events: RejectedEvent[]) => void) {
  refusedListeners.add(listener);
  return () => {
    refusedListeners.delete(listener);
  };
}
function announceRejected() {
  const events = refused;
  refused = [];
  if (events.length) for (const listener of refusedListeners) listener(events);
}

/** The server's building gate refused this upload. */
export const isNotABuilding = (error: unknown): error is ApiError => error instanceof ApiError && error.code === NOT_A_BUILDING;

/* ---------------- payloads ---------------- */

export function changesOf(assessment: LocalAssessment): Record<string, unknown> {
  const changes: Record<string, unknown> = { inspectionDate: assessment.inspectionDate };
  if (assessment.damagePercent != null) changes.damagePercent = assessment.damagePercent;
  if (assessment.condition) changes.condition = assessment.condition;
  if (assessment.status) changes.status = assessment.status;
  if (assessment.notes?.trim()) changes.damageNotes = assessment.notes.trim();
  if (assessment.levels != null) changes.levels = assessment.levels;
  return changes;
}

const locationOf = (assessment: LocalAssessment) =>
  assessment.lat != null && assessment.lng != null && assessment.capturedAt
    ? {
        latitude: assessment.lat,
        longitude: assessment.lng,
        ...(assessment.accuracy != null ? { accuracy: Math.round(assessment.accuracy * 10) / 10 } : {}),
        capturedAt: assessment.capturedAt,
      }
    : undefined;

const backoff = (attempts: number) => Math.min(15 * 60_000, 20_000 * 2 ** Math.min(attempts, 6));

/* ---------------- steps ---------------- */

async function ensureServerDraft(assessment: LocalAssessment): Promise<LocalAssessment> {
  if (assessment.serverId) return assessment;
  const created = await api<ServerAssessment>('/assessments', {
    method: 'POST',
    body: {
      entityType: 'building',
      entityId: assessment.buildingId,
      clientId: assessment.localId,
      changes: changesOf(assessment),
      location: locationOf(assessment),
    },
  });
  await updateAssessment(assessment.localId, { serverId: created.id, serverStatus: created.status }, false);
  return { ...assessment, serverId: created.id, serverStatus: created.status };
}

type UploadResult = { photo: ServerPhoto; suggestion: unknown };

/**
 * Returns how many photos were uploaded (each one classified by the server) and how many the building gate refused
 * now. Refused photos are flagged and skipped from then on; the others are still sent.
 */
async function syncPhotos(assessment: LocalAssessment, onProgress?: (done: number, total: number) => void): Promise<{ uploaded: number; rejected: number }> {
  for (const photo of assessment.photos.filter((item) => item.deleted && item.serverId)) {
    try {
      await api(`/assessments/${assessment.serverId}/photos/${photo.serverId}`, { method: 'DELETE' });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
    await forgetPhoto(photo.localId);
  }
  const uploads = assessment.photos.filter((item) => !item.deleted && !item.serverId && !item.remote && !item.rejected);
  let done = 0,
    rejected = 0;
  onProgress?.(done, uploads.length);
  for (const photo of uploads) {
    // The global fetch is expo/fetch: it sends FormData parts that are strings or Blob-like objects with bytes().
    // React Native's { uri, name, type } part is not supported there (it throws before anything is sent), so the
    // photo goes as an expo-file-system File, which implements Blob.
    const file = new File(photo.uri);
    if (!file.exists)
      throw new ApiError(`The photo file is missing on this phone (${photo.uri}).`, 0, 'PHOTO_FILE_MISSING', undefined, 'request', 'photo file missing');
    const form = new FormData();
    form.append('clientId', photo.localId);
    form.append('photo', file, `${photo.localId}.jpg`);
    // Upload plus the server's classification of the photo (the first one also loads the model).
    try {
      const result = await api<UploadResult>(`/assessments/${assessment.serverId}/photos`, { method: 'POST', body: form, timeoutMs: 120_000 });
      await updatePhoto(photo.localId, {
        serverId: result.photo.id,
        url: result.photo.url,
        heatmapUrl: result.photo.heatmapUrl ?? undefined,
        ai: result.photo.ai ?? undefined,
      });
    } catch (error) {
      if (!isNotABuilding(error)) throw error;
      const score = typeof error.body?.score === 'number' ? error.body.score : null;
      const reason = typeof error.body?.reason === 'string' ? error.body.reason : null;
      await markPhotoRejected(photo.localId, { score, reason, at: new Date().toISOString() });
      rejected += 1;
    }
    done += 1;
    onProgress?.(done, uploads.length);
  }
  return { uploaded: done - rejected, rejected };
}

async function refreshFromServer(assessment: LocalAssessment) {
  const server = await api<ServerAssessment>(`/assessments/${assessment.serverId}`);
  await updateAssessment(assessment.localId, { serverStatus: server.status, rejectionReason: server.rejectionReason }, false);
  return server;
}

/**
 * Steps 1 and 2 now, for the AI suggestion while recording (the server classifies photos on upload). Returns the
 * per-photo results; throws ApiError when offline or refused.
 */
export async function analysePhotos(localId: string, onProgress?: (done: number, total: number) => void) {
  let assessment = await loadAssessment(localId);
  if (!assessment) throw new Error('missing');
  assessment = await ensureServerDraft(assessment);
  const { rejected } = await syncPhotos(assessment, onProgress);
  const fresh = (await loadAssessment(localId))!;
  const photos = keptPhotos(fresh.photos);
  // The server's combined suggestion (its threshold decides "confident"); the local average only if that read fails.
  const server = await api<ServerAssessment>(`/assessments/${assessment.serverId}`).catch(() => null);
  const threshold = (await cachedAiStatus())?.confidenceThreshold;
  const suggestion = server
    ? suggestionFromServer(server, photos.filter((photo) => photo.ai).length)
    : combine(
        photos.map((photo) => photo.ai as AiResult | null),
        threshold,
      );
  if (server) {
    // Heatmaps and per-photo results as the server has them now.
    for (const photo of photos) {
      const match = server.photos?.find((item) => item.id === photo.serverId);
      if (match) await updatePhoto(photo.localId, { url: match.url, heatmapUrl: match.heatmapUrl ?? undefined, ai: match.ai ?? undefined });
    }
  }
  await updateAssessment(localId, { ai: suggestion }, false);
  return { assessment: (await loadAssessment(localId))!, suggestion, rejected, kept: photos.length };
}

/**
 * Fresh signed links (photo and heatmap) for an assessment the phone has a copy of. Links expire after about a day;
 * screens call this when a stored link is stale or an image fails to load. False when there is nothing to refresh.
 */
export async function refreshPhotoLinks(localId: string): Promise<boolean> {
  const assessment = await loadAssessment(localId);
  if (!assessment?.serverId) return false;
  const server = await api<ServerAssessment>(`/assessments/${assessment.serverId}`);
  for (const photo of assessment.photos) {
    const match = server.photos?.find((item) => item.id === photo.serverId);
    if (match) await updatePhoto(photo.localId, { url: match.url, heatmapUrl: match.heatmapUrl ?? undefined, ai: match.ai ?? undefined });
  }
  return true;
}

/**
 * The repair-cost estimate for the review step, with the values on the phone now (the server's draft may still hold
 * older ones; nothing is saved). Creates the server draft first if needed, as the AI step does. Throws ApiError offline.
 */
export async function previewEstimate(localId: string, values: { damagePercent: number | null; levels: number | null }): Promise<EstimateResult> {
  let assessment = await loadAssessment(localId);
  if (!assessment) throw new Error('missing');
  assessment = await ensureServerDraft(assessment);
  const body = {
    ...(values.damagePercent != null ? { damagePercent: values.damagePercent } : {}),
    ...(values.levels != null ? { levels: values.levels } : {}),
  };
  const result = await api<EstimateResult>(`/assessments/${assessment.serverId}/estimate`, { method: 'POST', body, timeoutMs: 15_000 });
  return result.available ? { available: true, estimate: result.estimate } : { available: false, missing: result.missing ?? [] };
}

async function syncOne(localId: string) {
  let assessment = await loadAssessment(localId);
  if (!assessment || (assessment.syncState !== 'pending' && assessment.syncState !== 'error' && assessment.syncState !== 'blocked')) return;
  try {
    assessment = await ensureServerDraft(assessment);
    if (assessment.serverStatus === 'SUBMITTED' || assessment.serverStatus === 'APPROVED') {
      // Already sent before (a lost answer): nothing more to do.
      await updateAssessment(localId, { syncState: 'synced', lastError: null, attempts: 0 }, false);
      return;
    }
    const { uploaded, rejected } = await syncPhotos(assessment);
    // A refused photo holds the submit back (the values are still saved): the engineer replaces it first.
    const after = (await loadAssessment(localId))?.photos ?? [];
    const holdBack = rejectedPhotos(after).length > 0 && assessment.intent === 'submit';
    const saved = await api<ServerAssessment>(`/assessments/${assessment.serverId}`, {
      method: 'PATCH',
      body: { changes: changesOf(assessment), location: locationOf(assessment), submit: assessment.intent === 'submit' && !holdBack },
    });
    const suggestion = suggestionFromServer(saved, keptPhotos(after).length);
    await updateAssessment(
      localId,
      {
        syncState: holdBack ? 'blocked' : 'synced',
        serverStatus: saved.status,
        rejectionReason: saved.rejectionReason,
        lastError: holdBack ? NOT_A_BUILDING : null,
        attempts: 0,
        nextAttemptAt: 0,
        ai: suggestion ?? undefined,
        estimate: estimateFromServer(saved as unknown as Record<string, unknown>) ?? undefined,
      },
      false,
    );
    if (rejected > 0) refused.push({ localId, serverId: assessment.serverId, building: assessment.building, count: rejected });
    // Photos analysed during the AI step were uploaded then, so only results new to the engineer are announced.
    if (uploaded > 0 && suggestion && assessment.serverId) analysed.push({ localId, serverId: assessment.serverId, building: assessment.building, suggestion });
  } catch (error) {
    if (!(error instanceof ApiError)) {
      await updateAssessment(
        localId,
        { syncState: 'error', lastError: String(error), attempts: assessment.attempts + 1, nextAttemptAt: Date.now() + backoff(assessment.attempts) },
        false,
      );
      return;
    }
    if (error.status === 401) throw error;
    if (error.retryable) {
      await updateAssessment(
        localId,
        {
          syncState: 'error',
          lastError: error.network ? 'network' : error.message,
          attempts: assessment.attempts + 1,
          nextAttemptAt: Date.now() + backoff(assessment.attempts),
        },
        false,
      );
      if (error.network) throw error;
      return;
    }
    if (error.code === 'ASSESSMENT_LOCKED' && assessment.serverId) {
      // The server already has it submitted (an earlier attempt got through).
      const server = await refreshFromServer(assessment).catch(() => null);
      if (server && server.status !== 'DRAFT' && server.status !== 'REJECTED') {
        await updateAssessment(localId, { syncState: 'synced', lastError: null, attempts: 0 }, false);
        return;
      }
    }
    await updateAssessment(localId, { syncState: 'blocked', lastError: error.message, attempts: assessment.attempts + 1 }, false);
  }
}

/* ---------------- whole sync ---------------- */

let running: Promise<void> | null = null;

/** Sends everything due (or everything, with force), then refreshes the server lists. One run at a time. */
export function syncNow(userId: string, options: { force?: boolean } = {}): Promise<void> {
  if (running) return running;
  running = (async () => {
    setStatus({ running: true, lastError: null });
    try {
      // Same test as the rest of the app: only send when our server answers (internet access is not required).
      if (!(await checkServer())) {
        setStatus({ lastError: 'network' });
        return;
      }
      await flushDeletes(userId);
      const now = Date.now();
      const due = (await listAssessments(userId)).filter(
        (item) =>
          item.syncState === 'pending' ||
          (item.syncState === 'error' && (options.force || item.nextAttemptAt <= now)) ||
          (item.syncState === 'blocked' && options.force),
      );
      for (const item of due) await syncOne(item.localId);
      await refreshServerLists(userId);
      const at = new Date().toISOString();
      await kvSet(`lastSync:${userId}`, at);
      setStatus({ lastSyncAt: at });
    } catch (error) {
      setStatus({ lastError: error instanceof ApiError ? (error.network ? 'network' : error.message) : String(error) });
    } finally {
      setStatus({ running: false });
      running = null;
      notifyChange('assessments', 'reference');
      announceAnalysed(userId);
      announceRejected();
    }
  })();
  return running;
}

/** True when something is waiting to be sent (drives the periodic retry). */
export async function hasPending(userId: string) {
  return (await listAssessments(userId)).some((item) => item.syncState === 'pending' || item.syncState === 'error');
}

/* ---------------- discarding ---------------- */

/** Deletes a draft here and on the server; if the server cannot be reached, the delete is sent later. */
export async function discardAssessment(userId: string, assessment: LocalAssessment) {
  if (assessment.serverId && (assessment.serverStatus === 'DRAFT' || assessment.serverStatus === null)) {
    try {
      await api(`/assessments/${assessment.serverId}`, { method: 'DELETE' });
    } catch (error) {
      if (error instanceof ApiError && error.retryable) {
        const queue = (await kvGet<string[]>(`deletes:${userId}`)) ?? [];
        await kvSet(`deletes:${userId}`, [...new Set([...queue, assessment.serverId])]);
      } else if (!(error instanceof ApiError && (error.status === 404 || error.status === 409))) throw error;
    }
  }
  await deleteAssessment(assessment.localId);
}

async function flushDeletes(userId: string) {
  const queue = (await kvGet<string[]>(`deletes:${userId}`)) ?? [];
  const left: string[] = [];
  for (const id of queue) {
    try {
      await api(`/assessments/${id}`, { method: 'DELETE' });
    } catch (error) {
      if (error instanceof ApiError && error.retryable) left.push(id);
    }
  }
  await kvSet(`deletes:${userId}`, left);
}

/* ---------------- reference data ---------------- */

const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;

/** The engineer's assessments on the server by status (cached for offline viewing), and the counters. */
export async function refreshServerLists(userId: string) {
  const pages = await Promise.all(STATUSES.map((value) => api<Page<ServerAssessment>>(`/assessments?mine=true&status=${value}&limit=100&page=1`)));
  const lists: ServerLists = { at: new Date().toISOString() };
  STATUSES.forEach((value, index) => {
    lists[value] = pages[index].data;
  });
  await saveServerLists(userId, lists);
  // Local copies that the server now holds in a later state are no longer needed on the phone.
  const onServer = new Map(STATUSES.flatMap((value) => (lists[value] ?? []).map((item) => [item.id, item.status] as const)));
  for (const local of await listAssessments(userId)) {
    if (local.syncState !== 'synced' || !local.serverId) continue;
    const state = onServer.get(local.serverId);
    if (state && state !== 'DRAFT') await deleteAssessment(local.localId);
  }
  const counts = await api<Counts>('/assessments/counts').catch(() => null);
  if (counts) await kvSet(`counts:${userId}`, counts);
}

/** Areas and every building in them, for offline viewing. */
export async function refreshBuildings(userId: string) {
  const areas = await api<{ allAreas: boolean; areas: Area[] }>('/field/areas');
  await saveAreas(userId, areas);
  const all: FieldBuilding[] = [];
  for (let page = 1; page <= 40; page += 1) {
    const result = await api<Page<FieldBuilding>>(`/field/buildings?page=${page}&limit=1000`, { timeoutMs: 60_000 });
    all.push(...result.data);
    if (page >= result.meta.pages) break;
  }
  await replaceBuildings(userId, all);
}

export async function refreshAiStatus() {
  const value = await api<AiStatus>('/ai/status', { timeoutMs: 8_000 });
  await kvSet('aiStatus', { ...value, at: new Date().toISOString() });
  notifyChange('reference');
  return value;
}
export const cachedAiStatus = () => kvGet<AiStatus & { at: string }>('aiStatus');
