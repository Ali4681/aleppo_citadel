/**
 * The phone's own copy of the work (expo-sqlite): assessments and their photos are written here first and sent when
 * the network allows, so nothing is lost offline. Buildings and areas are cached for offline viewing. Every row
 * belongs to a user id, so two engineers sharing a phone never see each other's drafts.
 */
import * as SQLite from 'expo-sqlite';
import { useSyncExternalStore } from 'react';

let opened: Promise<SQLite.SQLiteDatabase> | null = null;

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS buildings (
     id TEXT NOT NULL, user_id TEXT NOT NULL, district TEXT, search TEXT NOT NULL, lat REAL, lng REAL, data TEXT NOT NULL,
     PRIMARY KEY (user_id, id));
   CREATE TABLE IF NOT EXISTS assessments (
     local_id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, server_id TEXT, building_id TEXT NOT NULL, building TEXT NOT NULL,
     damage_percent INTEGER, condition TEXT, status TEXT, notes TEXT, inspection_date TEXT NOT NULL,
     intent TEXT NOT NULL DEFAULT 'draft', sync_state TEXT NOT NULL DEFAULT 'editing', server_status TEXT, rejection_reason TEXT,
     ai TEXT, lat REAL, lng REAL, accuracy REAL, captured_at TEXT,
     attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS assessments_user ON assessments (user_id, sync_state);
   CREATE TABLE IF NOT EXISTS photos (
     local_id TEXT PRIMARY KEY NOT NULL, assessment_local_id TEXT NOT NULL, uri TEXT NOT NULL, remote INTEGER NOT NULL DEFAULT 0,
     server_id TEXT, width INTEGER, height INTEGER, sort INTEGER NOT NULL DEFAULT 0, ai TEXT, url TEXT, heatmap_url TEXT,
     deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS photos_assessment ON photos (assessment_local_id);`,
  // 2: floors entered in the assessment (buildings with none on record) and the server's repair-cost estimate.
  `ALTER TABLE assessments ADD COLUMN levels INTEGER;
   ALTER TABLE assessments ADD COLUMN estimate TEXT;`,
  // 3: a photo the server's building gate refused (JSON: score, reason, when). It stays on the phone, flagged, until
  // the engineer retakes or removes it; it is never uploaded again.
  `ALTER TABLE photos ADD COLUMN rejected TEXT;`,
];

export function db(): Promise<SQLite.SQLiteDatabase> {
  if (!opened) {
    opened = (async () => {
      const database = await SQLite.openDatabaseAsync('field.db');
      await database.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
      const version = row?.user_version ?? 0;
      for (let index = version; index < MIGRATIONS.length; index += 1) {
        await database.execAsync(MIGRATIONS[index]);
        await database.execAsync(`PRAGMA user_version = ${index + 1}`);
      }
      return database;
    })();
  }
  return opened;
}

/**
 * Runs work in a transaction, one transaction at a time. expo-sqlite's withTransactionAsync is not exclusive: a
 * second one started while another is open on the same connection fails with "cannot start a transaction within a
 * transaction" (e.g. sync deleting a sent assessment while the buildings cache is being replaced). Never call
 * transaction() from inside work: it would wait for itself.
 */
let transactions: Promise<unknown> = Promise.resolve();
export async function transaction(work: (database: SQLite.SQLiteDatabase) => Promise<void>): Promise<void> {
  const database = await db();
  const run = transactions.then(() => database.withTransactionAsync(() => work(database)));
  transactions = run.catch(() => undefined);
  return run;
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const row = await (await db()).getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: unknown) {
  await (await db()).runAsync('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

export async function kvDelete(key: string) {
  await (await db()).runAsync('DELETE FROM kv WHERE key = ?', key);
}

/*
 * Change counters by topic: screens re-read the local data when something they show was written. Topics keep a
 * write cheap: recording an assessment must not make every mounted screen re-read thousands of cached buildings
 * (the building picker stays mounted under the assessment screen).
 */
export type Topic = 'buildings' | 'assessments' | 'reference';
const versions: Record<Topic, number> = { buildings: 0, assessments: 0, reference: 0 };
const listeners: Record<Topic, Set<() => void>> = { buildings: new Set(), assessments: new Set(), reference: new Set() };
export function notifyChange(...topics: [Topic, ...Topic[]]) {
  for (const topic of new Set(topics)) {
    versions[topic] += 1;
    for (const listener of listeners[topic]) listener();
  }
}
const subscribers = Object.fromEntries(
  (Object.keys(listeners) as Topic[]).map((topic) => [
    topic,
    (listener: () => void) => {
      listeners[topic].add(listener);
      return () => {
        listeners[topic].delete(listener);
      };
    },
  ]),
) as Record<Topic, (listener: () => void) => () => void>;
export const useDataVersion = (topic: Topic) => useSyncExternalStore(subscribers[topic], () => versions[topic]);
