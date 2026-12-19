/** In-memory stand-in for src/lib/db.ts (the same exports), so tests run without SQLite. */
import { useSyncExternalStore } from 'react';

export type Topic = 'buildings' | 'assessments' | 'reference';
const kv = new Map<string, string>();

export const memory = {
  clear: () => kv.clear(),
  set: (key: string, value: unknown) => kv.set(key, JSON.stringify(value)),
};

export async function kvGet<T>(key: string): Promise<T | null> {
  const value = kv.get(key);
  return value === undefined ? null : (JSON.parse(value) as T);
}
export async function kvSet(key: string, value: unknown) {
  kv.set(key, JSON.stringify(value));
}
export async function kvDelete(key: string) {
  kv.delete(key);
}
export function db(): never {
  throw new Error('SQLite is not available in unit tests: mock the store module');
}
export async function transaction(): Promise<void> {
  throw new Error('SQLite is not available in unit tests: mock the store module');
}

const versions: Record<Topic, number> = { buildings: 0, assessments: 0, reference: 0 };
const listeners: Record<Topic, Set<() => void>> = { buildings: new Set(), assessments: new Set(), reference: new Set() };
export const notified: Topic[] = [];
export function notifyChange(...topics: [Topic, ...Topic[]]) {
  for (const topic of topics) {
    notified.push(topic);
    versions[topic] += 1;
    for (const listener of listeners[topic]) listener();
  }
}
export const useDataVersion = (topic: Topic) =>
  useSyncExternalStore(
    (listener) => {
      listeners[topic].add(listener);
      return () => listeners[topic].delete(listener);
    },
    () => versions[topic],
  );
