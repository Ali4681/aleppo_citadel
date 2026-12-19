/** Local data: cached buildings and areas, and the assessments and photos recorded on this phone. */
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { db, kvGet, kvSet, notifyChange, transaction } from './db';
import { suggestionFromServer, type AiResult, type Suggestion } from './damage';
import { estimateFromServer, type EstimateResult } from './estimate';
import { toLatinDigits, today } from './i18n';
import type { Area, AssessmentStatus, FieldBuilding, ServerAssessment } from './api';

export type SyncState = 'editing' | 'pending' | 'synced' | 'error' | 'blocked';
export type Intent = 'draft' | 'submit';
export type BuildingRef = {
  id: string;
  name: string | null;
  nameAr: string | null;
  externalId: string | null;
  district: string | null;
  pendingReview?: FieldBuilding['pendingReview'];
};

/** The server refused the photo because it does not look like a building (422 NOT_A_BUILDING). */
export type PhotoRejection = { score: number | null; reason: string | null; at: string };
export type LocalPhoto = {
  localId: string;
  assessmentLocalId: string;
  uri: string;
  remote: boolean;
  serverId: string | null;
  width: number | null;
  height: number | null;
  sort: number;
  ai: AiResult | null;
  url: string | null;
  heatmapUrl: string | null;
  deleted: boolean;
  /** Refused by the building gate: kept on the phone and flagged, never sent again, not part of the assessment. */
  rejected: PhotoRejection | null;
};
export type LocalAssessment = {
  localId: string;
  userId: string;
  serverId: string | null;
  buildingId: string;
  building: BuildingRef;
  damagePercent: number | null;
  condition: string | null;
  status: string | null;
  notes: string | null;
  inspectionDate: string;
  /** Floors the engineer entered (only offered when the building has none on record). */
  levels: number | null;
  /** The server's repair-cost estimate from the last sync (null until then). */
  estimate: EstimateResult | null;
  intent: Intent;
  syncState: SyncState;
  serverStatus: AssessmentStatus | null;
  rejectionReason: string | null;
  ai: Suggestion | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  capturedAt: string | null;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  photos: LocalPhoto[];
};

type AssessmentRow = {
  local_id: string;
  user_id: string;
  server_id: string | null;
  building_id: string;
  building: string;
  damage_percent: number | null;
  condition: string | null;
  status: string | null;
  notes: string | null;
  inspection_date: string;
  intent: Intent;
  sync_state: SyncState;
  server_status: AssessmentStatus | null;
  rejection_reason: string | null;
  ai: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  captured_at: string | null;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  levels: number | null;
  estimate: string | null;
};
type PhotoRow = {
  local_id: string;
  assessment_local_id: string;
  uri: string;
  remote: number;
  server_id: string | null;
  width: number | null;
  height: number | null;
  sort: number;
  ai: string | null;
  url: string | null;
  heatmap_url: string | null;
  deleted: number;
  rejected?: string | null;
};

const parse = <T>(text: string | null): T | null => {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

const toPhoto = (row: PhotoRow): LocalPhoto => ({
  localId: row.local_id,
  assessmentLocalId: row.assessment_local_id,
  uri: row.uri,
  remote: row.remote === 1,
  serverId: row.server_id,
  width: row.width,
  height: row.height,
  sort: row.sort,
  ai: parse<AiResult>(row.ai),
  url: row.url,
  heatmapUrl: row.heatmap_url,
  deleted: row.deleted === 1,
  rejected: parse<PhotoRejection>(row.rejected ?? null),
});

/** The photos that belong to the assessment (not removed, not refused by the building gate). */
export const keptPhotos = (photos: LocalPhoto[]) => photos.filter((photo) => !photo.deleted && !photo.rejected);
/** Photos the building gate refused, still on the phone for the engineer to retake or remove. */
export const rejectedPhotos = (photos: LocalPhoto[]) => photos.filter((photo) => !photo.deleted && photo.rejected);
const toAssessment = (row: AssessmentRow, photos: LocalPhoto[]): LocalAssessment => ({
  localId: row.local_id,
  userId: row.user_id,
  serverId: row.server_id,
  buildingId: row.building_id,
  building: parse<BuildingRef>(row.building) ?? { id: row.building_id, name: null, nameAr: null, externalId: null, district: null },
  damagePercent: row.damage_percent,
  condition: row.condition,
  status: row.status,
  notes: row.notes,
  inspectionDate: row.inspection_date,
  levels: row.levels ?? null,
  estimate: parse<EstimateResult>(row.estimate),
  intent: row.intent,
  syncState: row.sync_state,
  serverStatus: row.server_status,
  rejectionReason: row.rejection_reason,
  ai: parse<Suggestion>(row.ai),
  lat: row.lat,
  lng: row.lng,
  accuracy: row.accuracy,
  capturedAt: row.captured_at,
  attempts: row.attempts,
  nextAttemptAt: row.next_attempt_at,
  lastError: row.last_error,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  photos,
});

/* ---------------- buildings and areas (offline cache) ---------------- */

export const searchText = (building: Pick<FieldBuilding, 'name' | 'nameAr' | 'externalId' | 'address' | 'district'>) =>
  toLatinDigits([building.name, building.nameAr, building.externalId, building.address, building.district].filter(Boolean).join(' ')).toLowerCase();

export async function replaceBuildings(userId: string, buildings: FieldBuilding[]) {
  await transaction(async (database) => {
    await database.runAsync('DELETE FROM buildings WHERE user_id = ?', userId);
    for (const building of buildings) {
      await database.runAsync(
        'INSERT OR REPLACE INTO buildings (id, user_id, district, search, lat, lng, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
        building.id,
        userId,
        building.district,
        searchText(building),
        building.latitude,
        building.longitude,
        JSON.stringify(building),
      );
    }
  });
  await kvSet(`buildingsAt:${userId}`, new Date().toISOString());
  notifyChange('buildings');
}

export async function upsertBuilding(userId: string, building: FieldBuilding) {
  await (
    await db()
  ).runAsync(
    'INSERT OR REPLACE INTO buildings (id, user_id, district, search, lat, lng, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
    building.id,
    userId,
    building.district,
    searchText(building),
    building.latitude,
    building.longitude,
    JSON.stringify(building),
  );
}

export async function listBuildings(userId: string): Promise<(FieldBuilding & { search: string })[]> {
  const rows = await (await db()).getAllAsync<{ data: string; search: string }>('SELECT data, search FROM buildings WHERE user_id = ?', userId);
  return rows.map((row) => ({ ...(JSON.parse(row.data) as FieldBuilding), search: row.search }));
}

export async function getBuilding(userId: string, id: string): Promise<FieldBuilding | null> {
  const row = await (await db()).getFirstAsync<{ data: string }>('SELECT data FROM buildings WHERE user_id = ? AND id = ?', userId, id);
  return row ? (JSON.parse(row.data) as FieldBuilding) : null;
}

export const buildingsCachedAt = (userId: string) => kvGet<string>(`buildingsAt:${userId}`);

/** Per neighbourhood: cached buildings and how many have a damage level (same rule as the Buildings "Not assessed" filter). One aggregate, no JSON parsing in JS. */
export type AreaProgress = { district: string | null; total: number; assessed: number };
export async function areaProgress(userId: string): Promise<AreaProgress[]> {
  return (await db()).getAllAsync<AreaProgress>(
    `SELECT district, COUNT(*) AS total, SUM(CASE WHEN json_extract(data, '$.damagePercent') IS NOT NULL THEN 1 ELSE 0 END) AS assessed
     FROM buildings WHERE user_id = ? GROUP BY district`,
    userId,
  );
}
export const cachedAreas = (userId: string) => kvGet<{ allAreas: boolean; areas: Area[] }>(`areas:${userId}`);
export const saveAreas = async (userId: string, value: { allAreas: boolean; areas: Area[] }) => {
  await kvSet(`areas:${userId}`, value);
  notifyChange('reference');
};

/* ---------------- photo files ---------------- */

const photoDir = (assessmentLocalId: string) => new Directory(Paths.document, 'assessments', assessmentLocalId);

/** Moves a processed photo out of the cache (which the OS may clear) into the app's documents. */
export async function keepPhotoFile(sourceUri: string, assessmentLocalId: string, photoLocalId: string) {
  const directory = photoDir(assessmentLocalId);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const target = new File(directory, `${photoLocalId}.jpg`);
  if (target.exists) target.delete();
  await new File(sourceUri).copy(target);
  return target.uri;
}

function deletePhotoFiles(assessmentLocalId: string) {
  try {
    const directory = photoDir(assessmentLocalId);
    if (directory.exists) directory.delete();
  } catch {
    /* already gone */
  }
}

/* ---------------- assessments ---------------- */

export async function loadAssessment(localId: string): Promise<LocalAssessment | null> {
  const database = await db();
  const row = await database.getFirstAsync<AssessmentRow>('SELECT * FROM assessments WHERE local_id = ?', localId);
  if (!row) return null;
  const photos = await database.getAllAsync<PhotoRow>('SELECT * FROM photos WHERE assessment_local_id = ? ORDER BY sort, created_at', localId);
  return toAssessment(row, photos.map(toPhoto));
}

export async function listAssessments(userId: string): Promise<LocalAssessment[]> {
  const database = await db();
  const rows = await database.getAllAsync<AssessmentRow>('SELECT * FROM assessments WHERE user_id = ? ORDER BY updated_at DESC', userId);
  const photos = await database.getAllAsync<PhotoRow>(
    `SELECT p.* FROM photos p JOIN assessments a ON a.local_id = p.assessment_local_id WHERE a.user_id = ? ORDER BY p.sort`,
    userId,
  );
  return rows.map((row) => toAssessment(row, photos.filter((photo) => photo.assessment_local_id === row.local_id).map(toPhoto)));
}

export async function findByServerId(userId: string, serverId: string) {
  const row = await (await db()).getFirstAsync<{ local_id: string }>('SELECT local_id FROM assessments WHERE user_id = ? AND server_id = ?', userId, serverId);
  return row ? loadAssessment(row.local_id) : null;
}

/** A new assessment being recorded (shown in Drafts until it is saved and queued). */
export async function createAssessment(userId: string, building: BuildingRef): Promise<string> {
  const localId = Crypto.randomUUID();
  const now = new Date().toISOString();
  await (
    await db()
  ).runAsync(
    'INSERT INTO assessments (local_id, user_id, building_id, building, inspection_date, intent, sync_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    localId,
    userId,
    building.id,
    JSON.stringify(building),
    today(),
    'draft',
    'editing',
    now,
    now,
  );
  notifyChange('assessments');
  return localId;
}

/** A rejected (or server-side draft) assessment opened for editing: its server photos stay remote. */
export async function importServerAssessment(userId: string, server: ServerAssessment, building: BuildingRef): Promise<string> {
  const existing = await findByServerId(userId, server.id);
  if (existing && existing.syncState !== 'synced') return existing.localId;
  const localId = existing?.localId ?? server.clientId ?? Crypto.randomUUID();
  const now = new Date().toISOString();
  const changes = server.changes ?? {};
  await transaction(async (database) => {
    await database.runAsync('DELETE FROM photos WHERE assessment_local_id = ?', localId);
    await database.runAsync(
      `INSERT OR REPLACE INTO assessments (local_id, user_id, server_id, building_id, building, damage_percent, condition, status, notes, inspection_date, intent, sync_state, server_status, rejection_reason, ai, created_at, updated_at, levels, estimate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      localId,
      userId,
      server.id,
      server.entityId,
      JSON.stringify(building),
      typeof changes.damagePercent === 'number' ? changes.damagePercent : null,
      (changes.condition as string) ?? null,
      (changes.status as string) ?? null,
      (changes.damageNotes as string) ?? null,
      today(),
      server.status === 'REJECTED' ? 'submit' : 'draft',
      'editing',
      server.status,
      server.rejectionReason,
      JSON.stringify(suggestionFromServer(server, server.photos?.filter((photo) => photo.ai).length ?? 0)),
      server.createdAt ?? now,
      now,
      typeof changes.levels === 'number' ? changes.levels : null,
      JSON.stringify(estimateFromServer(server as unknown as Record<string, unknown>)),
    );
    for (const [index, photo] of (server.photos ?? []).entries()) {
      await database.runAsync(
        'INSERT INTO photos (local_id, assessment_local_id, uri, remote, server_id, width, height, sort, ai, url, heatmap_url, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)',
        photo.clientId ?? Crypto.randomUUID(),
        localId,
        photo.url,
        photo.id,
        photo.width,
        photo.height,
        index,
        photo.ai ? JSON.stringify(photo.ai) : null,
        photo.url,
        photo.heatmapUrl,
        now,
      );
    }
  });
  notifyChange('assessments');
  return localId;
}

export type AssessmentPatch = Partial<
  Pick<
    LocalAssessment,
    | 'serverId'
    | 'damagePercent'
    | 'levels'
    | 'estimate'
    | 'condition'
    | 'status'
    | 'notes'
    | 'intent'
    | 'syncState'
    | 'serverStatus'
    | 'rejectionReason'
    | 'ai'
    | 'lat'
    | 'lng'
    | 'accuracy'
    | 'capturedAt'
    | 'attempts'
    | 'nextAttemptAt'
    | 'lastError'
    | 'inspectionDate'
  >
>;
const COLUMN: Record<keyof AssessmentPatch, string> = {
  serverId: 'server_id',
  damagePercent: 'damage_percent',
  levels: 'levels',
  estimate: 'estimate',
  condition: 'condition',
  status: 'status',
  notes: 'notes',
  intent: 'intent',
  syncState: 'sync_state',
  serverStatus: 'server_status',
  rejectionReason: 'rejection_reason',
  ai: 'ai',
  lat: 'lat',
  lng: 'lng',
  accuracy: 'accuracy',
  capturedAt: 'captured_at',
  attempts: 'attempts',
  nextAttemptAt: 'next_attempt_at',
  lastError: 'last_error',
  inspectionDate: 'inspection_date',
};

export async function updateAssessment(localId: string, patch: AssessmentPatch, touch = true) {
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined) as [keyof AssessmentPatch, unknown][];
  if (!entries.length) return;
  const sets = entries.map(([key]) => `${COLUMN[key]} = ?`);
  const values = entries.map(([key, value]) =>
    key === 'ai' || key === 'estimate' ? (value ? JSON.stringify(value) : null) : (value as string | number | null),
  );
  if (touch) {
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
  }
  await (await db()).runAsync(`UPDATE assessments SET ${sets.join(', ')} WHERE local_id = ?`, ...values, localId);
  notifyChange('assessments');
}

export async function addPhoto(assessmentLocalId: string, photo: { localId: string; uri: string; width: number; height: number }) {
  const database = await db();
  const row = await database.getFirstAsync<{ next: number }>(
    'SELECT COALESCE(MAX(sort) + 1, 0) AS next FROM photos WHERE assessment_local_id = ?',
    assessmentLocalId,
  );
  await database.runAsync(
    'INSERT INTO photos (local_id, assessment_local_id, uri, remote, width, height, sort, created_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
    photo.localId,
    assessmentLocalId,
    photo.uri,
    photo.width,
    photo.height,
    row?.next ?? 0,
    new Date().toISOString(),
  );
  notifyChange('assessments');
}

export type PhotoPatch = Partial<Pick<LocalPhoto, 'serverId' | 'ai' | 'url' | 'heatmapUrl'>>;
export async function updatePhoto(localId: string, patch: PhotoPatch) {
  // A photo that came from the server is shown from its (signed) link, so a fresh link replaces `uri` too.
  await (
    await db()
  ).runAsync(
    `UPDATE photos SET server_id = COALESCE(?, server_id), ai = COALESCE(?, ai), url = COALESCE(?, url), heatmap_url = COALESCE(?, heatmap_url),
      uri = CASE WHEN remote = 1 AND ? IS NOT NULL THEN ? ELSE uri END WHERE local_id = ?`,
    patch.serverId ?? null,
    patch.ai ? JSON.stringify(patch.ai) : null,
    patch.url ?? null,
    patch.heatmapUrl ?? null,
    patch.url ?? null,
    patch.url ?? null,
    localId,
  );
  notifyChange('assessments');
}

/** A photo already on the server is only marked; the next sync deletes it there, then here. */
export async function removePhoto(photo: LocalPhoto) {
  const database = await db();
  if (photo.serverId) await database.runAsync('UPDATE photos SET deleted = 1 WHERE local_id = ?', photo.localId);
  else {
    await database.runAsync('DELETE FROM photos WHERE local_id = ?', photo.localId);
    if (!photo.remote) {
      try {
        const file = new File(photo.uri);
        if (file.exists) file.delete();
      } catch {
        /* already gone */
      }
    }
  }
  notifyChange('assessments');
}

/** Flags a photo the server's building gate refused. It stays on the phone (the engineer sees it) but is not sent. */
export async function markPhotoRejected(localId: string, rejection: PhotoRejection) {
  await (await db()).runAsync('UPDATE photos SET rejected = ? WHERE local_id = ?', JSON.stringify(rejection), localId);
  notifyChange('assessments');
}

export async function forgetPhoto(localId: string) {
  await (await db()).runAsync('DELETE FROM photos WHERE local_id = ?', localId);
  notifyChange('assessments');
}

/** Deletes an assessment and its photo files from the phone (the server copy is handled by the caller). */
export async function deleteAssessment(localId: string) {
  await transaction(async (database) => {
    await database.runAsync('DELETE FROM photos WHERE assessment_local_id = ?', localId);
    await database.runAsync('DELETE FROM assessments WHERE local_id = ?', localId);
  });
  deletePhotoFiles(localId);
  notifyChange('assessments');
}

/** Once the server has an assessment and every photo, the local photo files are no longer needed after review. */
export async function pruneSyncedFiles(userId: string) {
  const rows = await (
    await db()
  ).getAllAsync<{ local_id: string }>("SELECT local_id FROM assessments WHERE user_id = ? AND sync_state = 'synced' AND server_status IN ('APPROVED')", userId);
  for (const row of rows) await deleteAssessment(row.local_id);
}

/** A server assessment's photos in the phone's shape (remote: their links are relative to the API base and signed). */
export const photosFromServer = (server: ServerAssessment): LocalPhoto[] =>
  (server.photos ?? []).map((photo, index) => ({
    localId: photo.clientId ?? photo.id,
    assessmentLocalId: server.clientId ?? server.id,
    uri: photo.url,
    remote: true,
    serverId: photo.id,
    width: photo.width,
    height: photo.height,
    sort: index,
    ai: photo.ai,
    url: photo.url,
    heatmapUrl: photo.heatmapUrl,
    deleted: false,
    rejected: null,
  }));

/* ---------------- server lists (cached for offline viewing) ---------------- */

export type ServerLists = Partial<Record<AssessmentStatus, ServerAssessment[]>> & { at?: string };
export const cachedServerLists = (userId: string) => kvGet<ServerLists>(`serverLists:${userId}`);
export const saveServerLists = async (userId: string, lists: ServerLists) => {
  await kvSet(`serverLists:${userId}`, lists);
  notifyChange('reference');
};
