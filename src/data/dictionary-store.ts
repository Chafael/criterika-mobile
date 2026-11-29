import { useSyncExternalStore } from 'react';

import {
  DICTIONARY_PAGE_SIZE,
  DictionaryError,
  getDictionaryTerm,
  listDictionaryTerms,
  validateFilter,
  type DictionaryQuery,
  type DictionaryTerm,
} from '@/data/dictionary-api';
import { currentSession, restoreSession, subscribeSession } from '@/data/session';

export type DictionaryFilters = { q: string; categoria: string };

export type DictionaryDetail =
  | { status: 'closed' }
  | { status: 'loading'; id: string }
  | { status: 'ready'; term: DictionaryTerm }
  | { status: 'error'; id: string; error: DictionaryError };

/**
 * Dictionary of the signed-in player. `draft` is what the player is typing;
 * `applied` is the query the list belongs to. `items`, `nextCursor` and the
 * errors always describe `applied`, never an older query.
 */
export type LiveDictionary = {
  mode: 'live';
  draft: DictionaryFilters;
  draftError: 'TOO_LONG' | 'NUL' | null;
  applied: DictionaryFilters;
  /** First page of `applied`. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: DictionaryError | null;
  items: DictionaryTerm[];
  nextCursor: string | null;
  /** Page after `nextCursor`. A failure keeps `items` and `nextCursor`. */
  more: 'idle' | 'loading' | 'error';
  moreError: DictionaryError | null;
  detail: DictionaryDetail;
  /** After a 429, no request starts before this local time. */
  retryAt: number | null;
};

/** `demo`: the session did not come from the server, so there is nothing to read. */
export type DictionaryState = { mode: 'demo' } | LiveDictionary;

const noFilters: DictionaryFilters = { q: '', categoria: '' };
const emptyLive: LiveDictionary = {
  mode: 'live',
  draft: noFilters,
  draftError: null,
  applied: noFilters,
  status: 'idle',
  error: null,
  items: [],
  nextCursor: null,
  more: 'idle',
  moreError: null,
  detail: { status: 'closed' },
  retryAt: null,
};

let state: DictionaryState = { mode: 'demo' };
let accountId: string | null = null;
/** Changes with each account switch (A → B → A included) and sign-out. */
let sessionGeneration = 0;
/** Changes with each new query of the list (filters, retry, restart). */
let queryGeneration = 0;
let detailGeneration = 0;
const listeners = new Set<() => void>();

function setState(next: DictionaryState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveDictionary) => Partial<LiveDictionary>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops everything when the session ends or another account signs in. Token renewal keeps it. */
function syncWithSession() {
  const backend = currentSession()?.backend;
  const nextAccount = backend?.usuario.id ?? null;
  if (nextAccount === accountId && (state.mode === 'live') === Boolean(backend)) return;
  accountId = nextAccount;
  sessionGeneration += 1;
  queryGeneration += 1;
  detailGeneration += 1;
  setState(backend ? emptyLive : { mode: 'demo' });
}

subscribeSession(syncWithSession);
syncWithSession();

function toError(error: unknown) {
  return error instanceof DictionaryError ? error : new DictionaryError('UNEXPECTED_RESPONSE');
}

function rateLimited() {
  return state.mode === 'live' && state.retryAt !== null && Date.now() < state.retryAt;
}

function retryAtFor(error: DictionaryError) {
  return error.code === 'RATE_LIMITED' ? Date.now() + (error.retryAfterSeconds ?? 5) * 1000 : null;
}

/**
 * Runs a request with the current access token. After a 401 it asks the
 * existing session code to renew once and repeats the request only when the
 * same account got a new token. Development sessions are not renewed.
 */
async function withSession<T>(run: (token: string) => Promise<T>): Promise<T> {
  const session = currentSession();
  const token = session?.backend?.accessToken;
  if (!token) throw new DictionaryError('AUTHENTICATION_REQUIRED');
  const started = sessionGeneration;
  try {
    return await run(token);
  } catch (error) {
    if (!(error instanceof DictionaryError) || error.code !== 'AUTHENTICATION_REQUIRED') throw error;
    if (session?.development) throw error;
    await restoreSession().catch(() => undefined);
    const renewed = currentSession()?.backend?.accessToken;
    if (started !== sessionGeneration || !renewed || renewed === token) throw error;
    return run(renewed);
  }
}

function queryOf(filters: DictionaryFilters, cursor?: string): DictionaryQuery {
  return {
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.categoria ? { categoria: filters.categoria } : {}),
    ...(cursor ? { cursor } : {}),
    limit: DICTIONARY_PAGE_SIZE,
  };
}

/** Starts the first page of `filters`. Results of earlier queries are discarded. */
async function loadFirstPage(filters: DictionaryFilters) {
  if (state.mode !== 'live' || rateLimited()) return;
  const session = sessionGeneration;
  const query = ++queryGeneration;
  update(() => ({
    applied: filters,
    status: 'loading',
    error: null,
    items: [],
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  }));
  try {
    const page = await withSession((token) => listDictionaryTerms(token, queryOf(filters)));
    if (session !== sessionGeneration || query !== queryGeneration) return;
    update(() => ({ status: 'ready', items: page.items, nextCursor: page.nextCursor }));
  } catch (error) {
    if (session !== sessionGeneration || query !== queryGeneration) return;
    const failure = toError(error);
    update(() => ({ status: 'error', error: failure, retryAt: retryAtFor(failure) }));
  }
}

/** Loads the first page when the view opens; later visits keep the list. */
export function ensureDictionaryLoaded(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live' || state.status !== 'idle') return Promise.resolve();
  return loadFirstPage(state.applied);
}

/** Updates what the player is typing. It never starts a request. */
export function setDraftFilters(change: Partial<DictionaryFilters>) {
  update((current) => ({ draft: { ...current.draft, ...change }, draftError: null }));
}

/** Explicit search (button or keyboard submit). A second tap while loading is ignored. */
export function applyFilters(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  const next = { q: state.draft.q.trim(), categoria: state.draft.categoria.trim() };
  const invalid = validateFilter(next.q) ?? validateFilter(next.categoria);
  if (invalid) {
    update(() => ({ draftError: invalid }));
    return Promise.resolve();
  }
  const same = next.q === state.applied.q && next.categoria === state.applied.categoria;
  if (same && state.status === 'loading') return Promise.resolve();
  return loadFirstPage(next);
}

/** Empties both filters and asks again for the whole dictionary. */
export function clearFilters(): Promise<void> {
  update(() => ({ draft: noFilters, draftError: null }));
  return applyFilters();
}

/** Next page with the cursor of the current query. */
export async function loadMoreTerms(): Promise<void> {
  if (state.mode !== 'live' || rateLimited()) return;
  const { nextCursor, more, status, applied } = state;
  if (!nextCursor || more === 'loading' || status !== 'ready') return;
  const session = sessionGeneration;
  const query = queryGeneration;
  update(() => ({ more: 'loading', moreError: null, retryAt: null }));
  try {
    const page = await withSession((token) =>
      listDictionaryTerms(token, queryOf(applied, nextCursor)),
    );
    if (session !== sessionGeneration || query !== queryGeneration) return;
    update((current) => {
      const known = new Set(current.items.map((item) => item.id));
      return {
        items: [...current.items, ...page.items.filter((item) => !known.has(item.id))],
        nextCursor: page.nextCursor,
        more: 'idle',
      };
    });
  } catch (error) {
    if (session !== sessionGeneration || query !== queryGeneration) return;
    const failure = toError(error);
    update(() => ({ more: 'error', moreError: failure, retryAt: retryAtFor(failure) }));
  }
}

/**
 * Retries what failed: the first page, or the same page after `nextCursor`.
 * An INVALID_CURSOR is not retried; the player restarts the query instead.
 */
export function retryDictionary(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  if (state.status === 'error') return loadFirstPage(state.applied);
  if (state.more === 'error' && state.moreError?.code !== 'INVALID_CURSOR') return loadMoreTerms();
  return Promise.resolve();
}

/** Starts the applied query again from the first page, without any cursor. */
export function restartDictionary(): Promise<void> {
  if (state.mode !== 'live' || state.status === 'loading') return Promise.resolve();
  return loadFirstPage(state.applied);
}

/** Seconds left before a request may start after a 429, for the disabled retry button. */
export function retryWaitSeconds(current: LiveDictionary, now = Date.now()): number | undefined {
  if (current.retryAt === null || now >= current.retryAt) return undefined;
  return Math.ceil((current.retryAt - now) / 1000);
}

/** Shows the detail of a term, read again from the server. */
export async function openTerm(id: string): Promise<void> {
  if (state.mode !== 'live' || rateLimited()) return;
  const session = sessionGeneration;
  const request = ++detailGeneration;
  update(() => ({ detail: { status: 'loading', id } }));
  try {
    const term = await withSession((token) => getDictionaryTerm(token, id));
    if (session !== sessionGeneration || request !== detailGeneration) return;
    update(() => ({ detail: { status: 'ready', term } }));
  } catch (error) {
    if (session !== sessionGeneration || request !== detailGeneration) return;
    const failure = toError(error);
    update(() => ({ detail: { status: 'error', id, error: failure }, retryAt: retryAtFor(failure) }));
  }
}

/** Back to the list, which keeps its query, results and cursor. */
export function closeTerm() {
  detailGeneration += 1;
  update(() => ({ detail: { status: 'closed' } }));
}

export function getDictionaryState(): DictionaryState {
  return state;
}

/** Shared dictionary state; re-renders on each change. */
export function useDictionary(): DictionaryState {
  return useSyncExternalStore(subscribe, getDictionaryState, getDictionaryState);
}

/** Only for tests. */
export function resetDictionaryForTests() {
  accountId = null;
  sessionGeneration += 1;
  queryGeneration += 1;
  detailGeneration += 1;
  setState({ mode: 'demo' });
  syncWithSession();
}
