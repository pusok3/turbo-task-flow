import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { subscribeDataChanged } from '@/lib/syncEvents';

export type LiveDataState<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

/**
 * Loads data from SQLite and reloads after committed local/remote changes,
 * on screen focus, and when the route key changes. Data lives in the database;
 * this hook only mirrors the latest read for rendering.
 */
export function useLiveData<T>(
  loader: () => Promise<T>,
  initial: T,
  resetKey?: string | number,
): LiveDataState<T> {
  const [state, setState] = useState<{ data: T; loading: boolean; error: string | null }>({
    data: initial,
    loading: true,
    error: null,
  });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const reload = useCallback(async () => {
    try {
      const data = await loaderRef.current();
      setState({ data, loading: false, error: null });
    } catch (error) {
      setState((current) => ({
        ...current,
        loading: false,
        error: error instanceof Error ? error.message : 'The data could not be loaded.',
      }));
    }
  }, []);

  useEffect(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    reload().catch(() => undefined);
  }, [reload, resetKey]);

  useEffect(() => {
    const unsubscribe = subscribeDataChanged(() => {
      reload().catch(() => undefined);
    });
    return unsubscribe;
  }, [reload]);

  useFocusEffect(
    useCallback(() => {
      reload().catch(() => undefined);
    }, [reload]),
  );

  return { ...state, reload };
}
