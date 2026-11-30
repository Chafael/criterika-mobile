import { useSyncExternalStore } from 'react';

import {
  COLLECTION_PAGE_SIZE,
  CollectionError,
  getCollectionCard,
  listCollectionCards,
  type CollectionCard,
} from '@/data/collection-api';
import { currentSession, restoreSession, subscribeSession } from '@/data/session';

export type CollectionDetail =
  | { status: 'closed' }
  | { status: 'loading'; id: string }
  | { status: 'ready'; card: CollectionCard }
  | { status: 'error'; id: string; error: CollectionError };

/**
 * Collection of the signed-in player, exactly as the server returns it. There
 * is no second local collection: acquisition and stage always come from the API.
 */
export type LiveCollection = {
  mode: 'live';
  /** First page. `idle` means it has not been requested yet (or was released). */
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: CollectionError | null;
  items: CollectionCard[];
  nextCursor: string | null;
  /** Page after `nextCursor`. A failure keeps `items` and `nextCursor`. */
  more: 'idle' | 'loading' | 'error';
  moreError: CollectionError | null;
  detail: CollectionDetail;
  /** After a 429, no request starts before this local time. */
  retryAt: number | null;
  /**
   * Shown data invalidated while `retryAt` was still pending: the first page
   * (and the open card, by id) are read again once, when the wait ends. This is
   * not a request in flight; `status` keeps describing what is on screen.
   */
  refresh: { list: boolean; detailId: string | null };
};

/** `demo`: the session did not come from the server, so there is nothing to read. */
export type CollectionState = { mode: 'demo' } | LiveCollection;

const emptyLive: LiveCollection = {
  mode: 'live',
  status: 'idle',
  error: null,
  items: [],
  nextCursor: null,
  more: 'idle',
  moreError: null,
  detail: { status: 'closed' },
  retryAt: null,
  refresh: { list: false, detailId: null },
};

const noRefresh = emptyLive.refresh;

let state: CollectionState = { mode: 'demo' };
let accountId: string | null = null;
/** Changes with each account switch (A → B → A included) and sign-out. */
let sessionGeneration = 0;
/** Changes with each new first page (retry, restart, invalidation, release). */
let listGeneration = 0;
let detailGeneration = 0;
/** Aborts every request of the current list or detail when it becomes obsolete. */
let listController = new AbortController();
let detailController = new AbortController();
/** The single deferred refresh waiting for `retryAt`; a new generation cancels it. */
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshGeneration = 0;
const listeners = new Set<() => void>();

function setState(next: CollectionState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveCollection) => Partial<LiveCollection>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function newListScope() {
  listGeneration += 1;
  listController.abort();
  listController = new AbortController();
  return { list: listGeneration, signal: listController.signal };
}

function newDetailScope() {
  detailGeneration += 1;
  detailController.abort();
  detailController = new AbortController();
  return { request: detailGeneration, signal: detailController.signal };
}

function cancelDeferredRefresh() {
  refreshGeneration += 1;
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = null;
}

/** Drops everything when the session ends or another account signs in. Token renewal keeps it. */
function syncWithSession() {
  const backend = currentSession()?.backend;
  const nextAccount = backend?.usuario.id ?? null;
  if (nextAccount === accountId && (state.mode === 'live') === Boolean(backend)) return;
  accountId = nextAccount;
  sessionGeneration += 1;
  cancelDeferredRefresh();
  newListScope();
  newDetailScope();
  setState(backend ? emptyLive : { mode: 'demo' });
}

subscribeSession(syncWithSession);
syncWithSession();

function toError(error: unknown) {
  return error instanceof CollectionError ? error : new CollectionError('UNEXPECTED_RESPONSE');
}

function rateLimited() {
  return state.mode === 'live' && state.retryAt !== null && Date.now() < state.retryAt;
}

function retryAtFor(error: CollectionError) {
  return error.code === 'RATE_LIMITED' ? Date.now() + (error.retryAfterSeconds ?? 5) * 1000 : null;
}

/**
 * Schedules one run of the pending refresh for when `retryAt` ends. Calling it
 * again replaces the earlier timer, so repeated invalidations never stack loads.
 * It only runs for the same session and is not retried if it fails again.
 */
function scheduleDeferredRefresh() {
  cancelDeferredRefresh();
  if (state.mode !== 'live' || state.retryAt === null) return;
  const session = sessionGeneration;
  const generation = refreshGeneration;
  refreshTimer = setTimeout(
    () => {
      refreshTimer = null;
      if (session !== sessionGeneration || generation !== refreshGeneration) return;
      void runDeferredRefresh();
    },
    Math.max(0, state.retryAt - Date.now()),
  );
}

async function runDeferredRefresh() {
  if (state.mode !== 'live') return;
  const { list, detailId } = state.refresh;
  update(() => ({ refresh: noRefresh }));
  await Promise.all([list ? loadFirstPage() : undefined, detailId ? openCard(detailId) : undefined]);
}

/**
 * Runs a request with the current access token. After a 401 it asks the
 * existing session code to renew once and repeats the request only when the
 * same account got a new token.
 */
async function withSession<T>(run: (token: string) => Promise<T>): Promise<T> {
  const session = currentSession();
  const token = session?.backend?.accessToken;
  if (!token) throw new CollectionError('AUTHENTICATION_REQUIRED');
  const started = sessionGeneration;
  try {
    return await run(token);
  } catch (error) {
    if (!(error instanceof CollectionError) || error.code !== 'AUTHENTICATION_REQUIRED') throw error;
    await restoreSession().catch(() => undefined);
    const renewed = currentSession()?.backend?.accessToken;
    if (started !== sessionGeneration || !renewed || renewed === token) throw error;
    return run(renewed);
  }
}

/** Starts the first page again. Results of earlier pages are discarded. */
async function loadFirstPage() {
  if (state.mode !== 'live' || rateLimited()) return;
  const session = sessionGeneration;
  const { list, signal } = newListScope();
  update((now) => ({
    status: 'loading',
    error: null,
    items: [],
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
    refresh: { ...now.refresh, list: false },
  }));
  const current = () => session === sessionGeneration && list === listGeneration;
  try {
    const page = await withSession((token) =>
      listCollectionCards(token, { limit: COLLECTION_PAGE_SIZE }, signal),
    );
    if (!current()) return;
    update(() => ({ status: 'ready', items: page.items, nextCursor: page.nextCursor }));
  } catch (error) {
    if (!current()) return;
    const failure = toError(error);
    update(() => ({ status: 'error', error: failure, retryAt: retryAtFor(failure) }));
  }
}

/** Loads the first page when the view opens; later visits keep the list. */
export function ensureCollectionLoaded(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live' || state.status !== 'idle') return Promise.resolve();
  if (rateLimited()) {
    if (!state.refresh.list) {
      update((now) => ({ refresh: { ...now.refresh, list: true } }));
      scheduleDeferredRefresh();
    }
    return Promise.resolve();
  }
  return loadFirstPage();
}

/** Next page with the cursor the server returned. A second tap while loading is ignored. */
export async function loadMoreCards(): Promise<void> {
  if (state.mode !== 'live' || rateLimited()) return;
  const { nextCursor, more, status } = state;
  if (!nextCursor || more === 'loading' || status !== 'ready') return;
  const session = sessionGeneration;
  const list = listGeneration;
  const signal = listController.signal;
  update(() => ({ more: 'loading', moreError: null, retryAt: null }));
  const current = () => session === sessionGeneration && list === listGeneration;
  try {
    const page = await withSession((token) =>
      listCollectionCards(token, { cursor: nextCursor, limit: COLLECTION_PAGE_SIZE }, signal),
    );
    if (!current()) return;
    update((now) => {
      const known = new Set(now.items.map((item) => item.id));
      return {
        items: [...now.items, ...page.items.filter((item) => !known.has(item.id))],
        nextCursor: page.nextCursor,
        more: 'idle',
      };
    });
  } catch (error) {
    if (!current()) return;
    const failure = toError(error);
    update(() => ({ more: 'error', moreError: failure, retryAt: retryAtFor(failure) }));
  }
}

/**
 * Retries what failed: the first page, or the same page after `nextCursor`.
 * An INVALID_CURSOR is not retried; the player restarts from the first page instead.
 */
export function retryCollection(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  if (state.status === 'error') return loadFirstPage();
  if (state.more === 'error' && state.moreError?.code !== 'INVALID_CURSOR') return loadMoreCards();
  return Promise.resolve();
}

/** Starts again from the first page, without any cursor. */
export function restartCollection(): Promise<void> {
  if (state.mode !== 'live' || state.status === 'loading') return Promise.resolve();
  return loadFirstPage();
}

/** Seconds left before a request may start after a 429, for the disabled retry button. */
export function retryWaitSeconds(current: LiveCollection, now = Date.now()): number | undefined {
  if (current.retryAt === null || now >= current.retryAt) return undefined;
  return Math.ceil((current.retryAt - now) / 1000);
}

/** Shows the detail of a card, read again from the server. */
export async function openCard(id: string): Promise<void> {
  if (state.mode !== 'live' || rateLimited()) return;
  const session = sessionGeneration;
  const { request, signal } = newDetailScope();
  update((now) => ({
    detail: { status: 'loading', id },
    refresh: { ...now.refresh, detailId: null },
  }));
  const current = () => session === sessionGeneration && request === detailGeneration;
  try {
    const card = await withSession((token) => getCollectionCard(token, id, signal));
    if (!current()) return;
    update(() => ({ detail: { status: 'ready', card } }));
  } catch (error) {
    if (!current()) return;
    const failure = toError(error);
    update(() => ({ detail: { status: 'error', id, error: failure }, retryAt: retryAtFor(failure) }));
  }
}

/** Back to the list, which keeps its results and cursor. */
export function closeCard() {
  newDetailScope();
  update((now) => ({ detail: { status: 'closed' }, refresh: { ...now.refresh, detailId: null } }));
}

/**
 * Common refresh point after a confirmed purchase or reward: call it only once
 * the server confirmed the effect. A list already shown is read again from the
 * first page (and the open card, if any); otherwise the next visit loads it.
 * Requests in flight from before the call are discarded. During a 429 wait it
 * keeps what is shown and refreshes once when `retryAt` ends, never earlier.
 */
export async function invalidateCollection(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live') return;
  const detail = state.detail;
  const openId =
    detail.status === 'ready' ? detail.card.id : detail.status === 'closed' ? null : detail.id;
  const shown = state.status !== 'idle' || state.refresh.list;
  cancelDeferredRefresh();
  newListScope();
  newDetailScope();
  if (rateLimited()) {
    update((now) => ({
      more: now.more === 'loading' ? 'idle' : now.more,
      refresh: { list: shown, detailId: openId },
    }));
    if (shown || openId) scheduleDeferredRefresh();
    return;
  }
  update((now) => ({ ...emptyLive, retryAt: now.retryAt }));
  await Promise.all([shown ? loadFirstPage() : undefined, openId ? openCard(openId) : undefined]);
}

/**
 * Called when the collection view unmounts: aborts what is in flight and the
 * deferred refresh so no late answer lands. An unfinished or invalidated first
 * page loads again on the next visit, still not before `retryAt`.
 */
export function releaseCollection() {
  if (state.mode !== 'live') return;
  cancelDeferredRefresh();
  const unfinished = state.status === 'loading' || state.refresh.list;
  newListScope();
  newDetailScope();
  update((current) => ({
    ...(unfinished ? { status: 'idle' as const, error: null, items: [], nextCursor: null } : {}),
    more: current.more === 'loading' ? 'idle' : current.more,
    detail: { status: 'closed' },
    refresh: noRefresh,
  }));
}

export function getCollectionState(): CollectionState {
  return state;
}

/** Shared collection state; re-renders on each change. */
export function useCollection(): CollectionState {
  return useSyncExternalStore(subscribe, getCollectionState, getCollectionState);
}

/** Only for tests. */
export function resetCollectionForTests() {
  accountId = null;
  sessionGeneration += 1;
  cancelDeferredRefresh();
  newListScope();
  newDetailScope();
  setState({ mode: 'demo' });
  syncWithSession();
}
