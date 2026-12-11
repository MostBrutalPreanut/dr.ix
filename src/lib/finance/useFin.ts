import { useCallback, useEffect, useRef, useState } from 'react';
import type { IdRange } from '../db';
import { poll } from '../gateway';
import type { Doc } from '../types';
import { financeApi } from './api';
import type { FinCollection } from './types';

/** Finance data changes rarely: refresh every minute and when the app comes back to the foreground. */
const FIN_POLL_MS = 60_000;

const cache = new Map<string, Doc[]>();

/** Live list of finance documents (like useCollection, through the finance functions). */
export function useFin<T extends Doc>(name: FinCollection, range?: IdRange) {
  const from = range?.from;
  const to = range?.to;
  const cacheKey = `${name}|${from ?? ''}|${to ?? ''}`;
  const [items, setItems] = useState<T[]>(() => (cache.get(cacheKey) as T[] | undefined) ?? []);
  const [loading, setLoading] = useState(() => !cache.has(cacheKey));
  const [error, setError] = useState<string | null>(null);
  const writes = useRef(0);

  const load = useCallback(async () => {
    const startedAt = writes.current;
    try {
      const rows = await financeApi.list<T>(name, from !== undefined && to !== undefined ? { from, to } : undefined);
      if (writes.current !== startedAt) return;
      cache.set(cacheKey, rows);
      setItems(rows);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [name, from, to, cacheKey]);

  useEffect(() => {
    setItems((cache.get(cacheKey) as T[] | undefined) ?? []);
    setLoading(!cache.has(cacheKey));
    void load();
    return poll(() => void load(), FIN_POLL_MS);
  }, [cacheKey, load]);

  const optimistic = useCallback(
    async (apply: (rows: T[]) => T[], send: () => Promise<void>) => {
      writes.current += 1;
      const next = apply((cache.get(cacheKey) as T[] | undefined) ?? []);
      cache.set(cacheKey, next);
      setItems(next);
      try {
        await send();
      } finally {
        writes.current += 1;
        void load();
      }
    },
    [cacheKey, load],
  );

  const save = useCallback(
    (doc: T) =>
      optimistic(
        (rows) => (rows.some((r) => r.id === doc.id) ? rows.map((r) => (r.id === doc.id ? doc : r)) : [...rows, doc]),
        () => financeApi.upsert(name, doc),
      ),
    [name, optimistic],
  );

  const remove = useCallback(
    (id: string) =>
      optimistic(
        (rows) => rows.filter((r) => r.id !== id),
        () => financeApi.remove(name, id),
      ),
    [name, optimistic],
  );

  return { items, loading, error, save, remove, reload: load };
}

/** Forget every finance answer (after an import, so all screens load again). */
export function clearFinanceCache(): void {
  cache.clear();
}
