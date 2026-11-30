import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { EconomyError } from '@/data/economy-api';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';

type QueryState<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; error: unknown; retryAt?: number };

export function useLearningQuery<T>(load: () => Promise<T>) {
  const [state, setState] = useState<QueryState<T>>({ status: 'loading' });
  const retryAt = useRef(0);
  const generation = useRef(0);

  const reload = useCallback(() => {
    if (Date.now() < retryAt.current) return;
    const request = ++generation.current;
    setState({ status: 'loading' });
    void load().then(
      (value) => {
        if (request === generation.current) setState({ status: 'ready', value });
      },
      (error: unknown) => {
        if (request !== generation.current) return;
        const wait = error instanceof EconomyError ? error.retryAfterSeconds : undefined;
        retryAt.current = wait ? Date.now() + wait * 1_000 : 0;
        setState({ status: 'error', error, retryAt: retryAt.current || undefined });
      },
    );
  }, [load]);
  useFocusEffect(
    useCallback(() => {
      reload();
      return () => {
        generation.current += 1;
      };
    }, [reload]),
  );

  return {
    state,
    wait: useRetryCountdown(state.status === 'error' ? state : null),
    retry: reload,
  };
}
