import { useCallback, useEffect, useRef, useState } from 'react';

import { EconomyError, getGemMovements, type GemMovement } from '@/data/economy-api';
import { useSession } from '@/data/session';

export const GEM_MOVEMENTS_PAGE_SIZE = 20;

export type GemMovementsState = {
  items: GemMovement[];
  nextCursor: string | null;
  /** `first` loads the first page; `more` loads the page after `nextCursor`. */
  loading: 'first' | 'more' | null;
  error: EconomyError | null;
  /** True once the first page arrived. */
  loaded: boolean;
};

const initial: GemMovementsState = {
  items: [],
  nextCursor: null,
  loading: null,
  error: null,
  loaded: false,
};

/**
 * Gem movements of the signed-in account, paged by cursor. The list starts
 * again when the account changes and is never filled with demo data.
 */
export function useGemMovements() {
  const token = useSession()?.backend?.accessToken ?? null;
  const [state, setState] = useState<GemMovementsState>(initial);
  const generation = useRef(0);

  const load = useCallback(
    async (cursor: string | null) => {
      if (!token) return;
      const started = ++generation.current;
      setState((current) => ({
        ...(cursor ? current : initial),
        loading: cursor ? 'more' : 'first',
        error: null,
      }));
      try {
        const page = await getGemMovements(token, {
          ...(cursor ? { cursor } : {}),
          limit: GEM_MOVEMENTS_PAGE_SIZE,
        });
        if (started !== generation.current) return;
        setState((current) => ({
          items: cursor ? [...current.items, ...page.items] : page.items,
          nextCursor: page.nextCursor,
          loading: null,
          error: null,
          loaded: true,
        }));
      } catch (error) {
        if (started !== generation.current) return;
        setState((current) => ({
          ...current,
          loading: null,
          error: error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE'),
        }));
      }
    },
    [token],
  );

  useEffect(() => {
    void load(null);
    return () => {
      generation.current += 1;
    };
  }, [load]);

  return {
    state,
    demo: token === null,
    /** Next page with the current cursor. */
    loadMore: () => {
      if (state.nextCursor && !state.loading) void load(state.nextCursor);
    },
    /** Retries what failed: the first page, or the same cursor. */
    retry: () => void load(state.loaded ? state.nextCursor : null),
    /** Starts again from the first page (used after INVALID_CURSOR). */
    reload: () => void load(null),
  };
}
