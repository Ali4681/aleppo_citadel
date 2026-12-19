'use client';
/** UI state that survives a reload (sidebar, open groups, collapsed sections, dismissed banners). DESIGN.md §11. */
import { useCallback, useEffect, useState } from 'react';

const read = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};

/**
 * Starts from the fallback on the server and in the first client render (so hydration matches), then reads the saved
 * value. Use it for state whose first paint may follow the default; the sidebar width is applied before paint instead.
 */
export function useStoredState<T>(key: string, fallback: T): [T, (next: T | ((previous: T) => T)) => void] {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    setValue(read(key, fallback));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = useCallback(
    (next: T | ((previous: T) => T)) => {
      setValue((previous) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(previous) : next;
        try {
          localStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          /* storage disabled: the choice holds for this page */
        }
        return resolved;
      });
    },
    [key],
  );
  return [value, update];
}
