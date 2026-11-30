import { useSyncExternalStore } from 'react';

import {
  EconomyError,
  getEconomy,
  getProgress,
  type Economy,
  type ProgressSummary,
} from '@/data/economy-api';
import { currentSession, subscribeSession } from '@/data/session';

/**
 * Economy and progress of the signed-in player, shared by every view.
 * `demo` means the session did not come from the server (no
 * EXPO_PUBLIC_API_URL), so screens must say so instead of showing real data.
 */
export type EconomyState =
  | { mode: 'demo' }
  | {
      mode: 'live';
      status: 'idle' | 'loading' | 'ready' | 'error';
      economy: Economy | null;
      progress: ProgressSummary | null;
      error: EconomyError | null;
      /** Local time when `economy` arrived, to place server instants on this clock. */
      receivedAt: number | null;
    };

type Live = Extract<EconomyState, { mode: 'live' }>;

/** Coming back to a view within this window does not repeat the query (limit: 60/min). */
export const ECONOMY_FRESH_MS = 15_000;

const demo: EconomyState = { mode: 'demo' };
const emptyLive: Live = {
  mode: 'live',
  status: 'idle',
  economy: null,
  progress: null,
  error: null,
  receivedAt: null,
};

let state: EconomyState = demo;
let accountId: string | null = null;
let inFlight: Promise<void> | null = null;
let generation = 0;
/**
 * Grows each time a server economy is applied. A query remembers the value it
 * started with: if it changed, a newer economy was confirmed meanwhile and the
 * query must not replace it. A counter, unlike the clock, cannot tie.
 */
let revision = 0;
/** Grows with each query: only the latest one may write the state. */
let reads = 0;
const listeners = new Set<() => void>();

function setState(next: EconomyState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops everything when the session ends or another account signs in. */
function syncWithSession() {
  const backend = currentSession()?.backend;
  const nextAccount = backend?.usuario.id ?? null;
  if (nextAccount === accountId && (state.mode === 'live') === Boolean(backend)) return;
  accountId = nextAccount;
  generation += 1;
  inFlight = null;
  setState(backend ? emptyLive : demo);
}

subscribeSession(syncWithSession);
syncWithSession();

export function getEconomyState(): EconomyState {
  return state;
}

/**
 * Asks the server for the current economy and progress. Concurrent calls
 * share one request, and a recent answer is reused. `force` (the retry
 * button, or a confirmed purchase) needs an answer read after the call: a
 * query already in flight may predate the change, so a new one replaces it
 * and the older answer is discarded. Answers for a previous account are
 * discarded too.
 */
export function refreshEconomy(options: { force?: boolean } = {}): Promise<void> {
  syncWithSession();
  const token = currentSession()?.backend?.accessToken;
  if (state.mode !== 'live' || !token) return Promise.resolve();
  if (inFlight && !options.force) return inFlight;
  const fresh =
    state.status === 'ready' &&
    state.receivedAt !== null &&
    Date.now() - state.receivedAt < ECONOMY_FRESH_MS;
  if (fresh && !options.force) return Promise.resolve();

  const started = generation;
  const since = revision;
  const read = ++reads;
  const current = () => started === generation && read === reads && state.mode === 'live';
  setState({ ...state, status: 'loading' });
  const request: Promise<void> = Promise.all([getEconomy(token), getProgress(token)])
    .then(([economy, progress]) => {
      if (!current() || state.mode !== 'live') return;
      // An economy confirmed while this query was in flight is newer: keep it.
      if (revision !== since) {
        setState({ ...state, status: 'ready', progress, error: null });
        return;
      }
      revision += 1;
      setState({
        mode: 'live',
        status: 'ready',
        economy,
        progress,
        error: null,
        receivedAt: Date.now(),
      });
    })
    .catch((error: unknown) => {
      if (!current() || state.mode !== 'live') return;
      // Report the failure over the current data, never over an older copy.
      setState({
        ...state,
        status: 'error',
        error: error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE'),
      });
    })
    .finally(() => {
      if (inFlight === request) inFlight = null;
    })
    // A query replaced in the same session settles with the one that replaced it.
    .then(() =>
      started === generation && inFlight && inFlight !== request ? inFlight : undefined,
    );
  inFlight = request;
  return request;
}

/** Current economy revision. A query passes it back to `applyServerEconomy` as `since`. */
export function economyRevision(): number {
  return revision;
}

/**
 * Replaces the shared economy with one the server confirmed (a purchase
 * receipt or the shop answer). Ignored when another account signed in or the
 * session is not live. With `since`, the answer of a query that started at
 * that revision is ignored if another economy was applied meanwhile. The app
 * never derives balances on its own.
 */
export function applyServerEconomy(
  economy: Economy,
  forAccount: string,
  options: { since?: number } = {},
) {
  syncWithSession();
  if (state.mode !== 'live' || accountId !== forAccount) return;
  if (options.since !== undefined && options.since !== revision) return;
  revision += 1;
  setState({
    ...state,
    // Without progress the view is not complete: keep asking for it.
    status: state.status === 'loading' || !state.progress ? state.status : 'ready',
    economy,
    error: null,
    receivedAt: Date.now(),
  });
}

/** Shared economy state. Re-renders every view on each change. */
export function useEconomy(): EconomyState {
  return useSyncExternalStore(subscribe, getEconomyState, getEconomyState);
}

/** Only for tests. */
export function resetEconomyForTests() {
  accountId = null;
  inFlight = null;
  generation += 1;
  setState(demo);
  syncWithSession();
}
