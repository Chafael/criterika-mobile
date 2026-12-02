import { useSyncExternalStore } from 'react';

import { errorCode, isUncertainOutcome, sessionBoundRequest } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { getCurrentLegalDocuments } from '@/data/legal-api';
import {
  addMyPrivacyMessage,
  createMyPrivacyRequest,
  getMyPrivacyRequest,
  getPrivacyHelp,
  listMyPrivacyRequests,
  type PrivacyCase,
  type PrivacyHelp,
  type PrivacyReceipt,
  type PrivacyRequestBody,
} from '@/data/privacy-api';
import type { RegistrationPurpose } from '@/data/registration-api';
import { currentSession, subscribeSession } from '@/data/session';

export const PRIVACY_PAGE_SIZE = 20;
const DEFAULT_LIMIT_SECONDS = 5;

type Load = 'idle' | 'loading' | 'ready' | 'error';

/** One read from the server; `retryAt` blocks a new one after a 429. */
export type Loaded<T> = {
  status: Load;
  value: T | null;
  error: EconomyError | null;
  retryAt: number | null;
};

/** Own cases, newest first. A failure of a later page keeps the loaded ones. */
export type PrivacyRequestsList = {
  status: Load;
  error: EconomyError | null;
  items: PrivacyCase[];
  nextCursor: string | null;
  more: 'idle' | 'loading' | 'error';
  moreError: EconomyError | null;
  retryAt: number | null;
};

export type CreateProblem =
  'invalid' | 'pending' | 'rate-limited' | 'uncertain' | 'conflict' | 'failed';
export type CreateState =
  | { status: 'idle' }
  | { status: 'submitting' }
  | { status: 'failed'; problem: CreateProblem; retryAt: number | null }
  | { status: 'created'; receipt: PrivacyReceipt };

export type MessageProblem =
  'invalid' | 'closed' | 'not-found' | 'rate-limited' | 'uncertain' | 'conflict' | 'failed';
export type MessageState =
  | { status: 'idle' }
  | { status: 'sending'; requestId: string }
  | { status: 'failed'; requestId: string; problem: MessageProblem; retryAt: number | null }
  | { status: 'sent'; requestId: string };

export type LivePrivacy = {
  mode: 'live';
  help: Loaded<PrivacyHelp>;
  requests: PrivacyRequestsList;
  detail: Loaded<PrivacyCase> & { requestId: string | null };
  /** Purposes of the notice in force, offered for OPOSICION and REVOCACION. */
  purposes: Loaded<RegistrationPurpose[]>;
  create: CreateState;
  createRetryAt: number | null;
  message: MessageState;
  messageRetryAt: number | null;
};

/** `demo`: the session did not come from the server, so there are no cases to read. */
export type PrivacyStoreState = { mode: 'demo' } | LivePrivacy;

const idle = <T>(): Loaded<T> => ({ status: 'idle', value: null, error: null, retryAt: null });

const emptyLive = (): LivePrivacy => ({
  mode: 'live',
  help: idle(),
  requests: {
    status: 'idle',
    error: null,
    items: [],
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  },
  detail: { ...idle<PrivacyCase>(), requestId: null },
  purposes: idle(),
  create: { status: 'idle' },
  createRetryAt: null,
  message: { status: 'idle' },
  messageRetryAt: null,
});

let state: PrivacyStoreState = { mode: 'demo' };
let ownSessionId: string | null = null;
/** Changes with each sign-in, sign-out and account switch (A → B → A included). */
let sessionGeneration = 0;
let helpGeneration = 0;
let listGeneration = 0;
let detailGeneration = 0;
let purposesGeneration = 0;
/** Key and body of the request or message being tried; kept only while its outcome is unknown. */
let createIntent: { key: string; body: PrivacyRequestBody } | null = null;
let messageIntent: { key: string; requestId: string; text: string } | null = null;
let creating: { promise: Promise<void>; session: number } | null = null;
let sending: { promise: Promise<boolean>; session: number } | null = null;
const listeners = new Set<() => void>();

function setState(next: PrivacyStoreState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LivePrivacy) => Partial<LivePrivacy>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function updateList(change: (current: PrivacyRequestsList) => Partial<PrivacyRequestsList>) {
  update((current) => ({ requests: { ...current.requests, ...change(current.requests) } }));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops cases, messages and pending keys when the session changes. */
function syncWithSession() {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId && (state.mode === 'live') === Boolean(next)) return;
  ownSessionId = next;
  sessionGeneration += 1;
  helpGeneration += 1;
  listGeneration += 1;
  detailGeneration += 1;
  purposesGeneration += 1;
  createIntent = null;
  messageIntent = null;
  creating = null;
  sending = null;
  setState(next ? emptyLive() : { mode: 'demo' });
}

subscribeSession(syncWithSession);
syncWithSession();

function toError(error: unknown) {
  return error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE');
}

function waitUntil(error: EconomyError) {
  return error.code === 'RATE_LIMITED'
    ? Date.now() + (error.retryAfterSeconds ?? DEFAULT_LIMIT_SECONDS) * 1000
    : null;
}

const limited = (retryAt: number | null) => retryAt !== null && Date.now() < retryAt;

async function loadHelp() {
  if (state.mode !== 'live' || limited(state.help.retryAt)) return;
  const session = sessionGeneration;
  const query = ++helpGeneration;
  update((current) => ({
    help: { ...current.help, status: 'loading', error: null, retryAt: null },
  }));
  try {
    const value = await getPrivacyHelp();
    if (session !== sessionGeneration || query !== helpGeneration) return;
    update(() => ({ help: { status: 'ready', value, error: null, retryAt: null } }));
  } catch (error) {
    if (session !== sessionGeneration || query !== helpGeneration) return;
    const failure = toError(error);
    // A 503 means the deployment lacks its real data: nothing is shown in its place.
    update(() => ({
      help: { status: 'error', value: null, error: failure, retryAt: waitUntil(failure) },
    }));
  }
}

async function loadFirstPage() {
  if (state.mode !== 'live' || !ownSessionId || limited(state.requests.retryAt)) return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = ++listGeneration;
  updateList(() => ({
    status: 'loading',
    error: null,
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMyPrivacyRequests(token, { limit: PRIVACY_PAGE_SIZE }),
    );
    if (session !== sessionGeneration || query !== listGeneration) return;
    updateList(() => ({ status: 'ready', items: page.items, nextCursor: page.nextCursor }));
  } catch (error) {
    if (session !== sessionGeneration || query !== listGeneration) return;
    const failure = toError(error);
    updateList(() => ({ status: 'error', error: failure, items: [], retryAt: waitUntil(failure) }));
  }
}

/** Reads help and own cases each time the center opens: both change on the server. */
export async function openPrivacyCenter(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live') return;
  const reads: Promise<void>[] = [];
  if (state.help.status !== 'loading') reads.push(loadHelp());
  if (state.requests.status !== 'loading') reads.push(loadFirstPage());
  await Promise.all(reads);
}

export function retryPrivacyHelp(): Promise<void> {
  if (state.mode !== 'live' || state.help.status === 'loading') return Promise.resolve();
  return loadHelp();
}

/** Next page with the cursor of the current query. */
export async function loadMorePrivacyRequests(): Promise<void> {
  if (state.mode !== 'live' || !ownSessionId || limited(state.requests.retryAt)) return;
  const { nextCursor, more, status } = state.requests;
  if (!nextCursor || more === 'loading' || status !== 'ready') return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = listGeneration;
  updateList(() => ({ more: 'loading', moreError: null, retryAt: null }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMyPrivacyRequests(token, { limit: PRIVACY_PAGE_SIZE, cursor: nextCursor }),
    );
    if (session !== sessionGeneration || query !== listGeneration) return;
    updateList((current) => {
      const known = new Set(current.items.map((item) => item.id));
      return {
        items: [...current.items, ...page.items.filter((item) => !known.has(item.id))],
        nextCursor: page.nextCursor,
        more: 'idle',
      };
    });
  } catch (error) {
    if (session !== sessionGeneration || query !== listGeneration) return;
    const failure = toError(error);
    updateList(() => ({ more: 'error', moreError: failure, retryAt: waitUntil(failure) }));
  }
}

/** Retries what failed in the list; an INVALID_CURSOR starts again from the first page. */
export function retryPrivacyRequests(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  const { requests } = state;
  if (requests.status === 'error') return loadFirstPage();
  if (requests.more === 'error')
    return requests.moreError?.code === 'INVALID_CURSOR'
      ? loadFirstPage()
      : loadMorePrivacyRequests();
  return Promise.resolve();
}

/** Reads one own case. Opening another one discards a late answer for the previous. */
export async function openPrivacyRequest(requestId: string): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live' || !ownSessionId) return;
  const sameCase = state.detail.requestId === requestId;
  if (sameCase && limited(state.detail.retryAt)) return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = ++detailGeneration;
  update((current) => ({
    detail: {
      requestId,
      status: 'loading',
      value: sameCase ? current.detail.value : null,
      error: null,
      retryAt: null,
    },
  }));
  try {
    const value = await sessionBoundRequest(own, (token) => getMyPrivacyRequest(token, requestId));
    if (session !== sessionGeneration || query !== detailGeneration) return;
    update(() => ({ detail: { requestId, status: 'ready', value, error: null, retryAt: null } }));
  } catch (error) {
    if (session !== sessionGeneration || query !== detailGeneration) return;
    const failure = toError(error);
    update((current) => ({
      detail: {
        requestId,
        status: 'error',
        value: failure.code === 'RESOURCE_NOT_FOUND' ? null : current.detail.value,
        error: failure,
        retryAt: waitUntil(failure),
      },
    }));
  }
}

/** Purposes of the notice in force; if they fail the form still works with a description. */
export async function openPrivacyForm(): Promise<void> {
  syncWithSession();
  if (
    state.mode !== 'live' ||
    state.purposes.status === 'loading' ||
    limited(state.purposes.retryAt)
  )
    return;
  const session = sessionGeneration;
  const query = ++purposesGeneration;
  update((current) => ({ purposes: { ...current.purposes, status: 'loading', error: null } }));
  try {
    const documents = await getCurrentLegalDocuments();
    if (session !== sessionGeneration || query !== purposesGeneration) return;
    const value = documents.avisoPrivacidad.finalidades;
    update(() => ({ purposes: { status: 'ready', value, error: null, retryAt: null } }));
  } catch (error) {
    if (session !== sessionGeneration || query !== purposesGeneration) return;
    const failure = toError(error);
    update((current) => ({
      purposes: {
        ...current.purposes,
        status: 'error',
        error: failure,
        retryAt: waitUntil(failure),
      },
    }));
  }
}

function createProblem(error: unknown): CreateProblem {
  const code = errorCode(error);
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST') return 'invalid';
  if (code === 'PRIVACY_REQUEST_PENDING') return 'pending';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'IDEMPOTENCY_KEY_REUSED' || code === 'STATE_CONFLICT') return 'conflict';
  if (isUncertainOutcome(error)) return 'uncertain';
  return 'failed';
}

/**
 * Sends a new request. The same body keeps its key while the outcome is
 * unknown; a double tap joins the request in flight and a changed body gets
 * a new key. The server sets folio, dates and state.
 */
export function submitPrivacyRequest(body: PrivacyRequestBody): Promise<void> {
  if (creating && creating.session === sessionGeneration) return creating.promise;
  if (state.mode !== 'live' || !ownSessionId) return Promise.resolve();
  if (limited(state.createRetryAt)) return Promise.resolve();
  if (!createIntent || JSON.stringify(createIntent.body) !== JSON.stringify(body))
    createIntent = { key: createIdempotencyKey(), body };
  const input = createIntent;
  const own = ownSessionId;
  const session = sessionGeneration;
  update(() => ({ create: { status: 'submitting' } }));
  const task: Promise<void> = (async () => {
    try {
      const result = await sessionBoundRequest(own, (token) =>
        createMyPrivacyRequest(token, input),
      );
      if (session !== sessionGeneration) return;
      createIntent = null;
      update(() => ({
        create: { status: 'created', receipt: result.receipt },
        createRetryAt: null,
      }));
      // The server is the proof: read the list again instead of adding the case locally.
      await loadFirstPage();
    } catch (error) {
      if (session !== sessionGeneration) return;
      const problem = createProblem(error);
      if (problem !== 'uncertain') createIntent = null;
      const wait = waitUntil(toError(error));
      update((current) => ({
        create: { status: 'failed', problem, retryAt: wait },
        createRetryAt: wait ?? current.createRetryAt,
      }));
    }
  })().finally(() => {
    if (creating?.promise === task) creating = null;
  });
  creating = { promise: task, session };
  return task;
}

/** Closes the result of a submission. One in flight is not interrupted. */
export function dismissPrivacySubmission() {
  if (state.mode !== 'live' || state.create.status === 'submitting') return;
  update(() => ({ create: { status: 'idle' } }));
}

function messageProblem(error: unknown): MessageProblem {
  const code = errorCode(error);
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST') return 'invalid';
  if (code === 'STATE_CONFLICT') return 'closed';
  if (code === 'RESOURCE_NOT_FOUND') return 'not-found';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'IDEMPOTENCY_KEY_REUSED') return 'conflict';
  if (isUncertainOutcome(error)) return 'uncertain';
  return 'failed';
}

/** Reads the case again only while it is still the selected detail; a late answer never changes the selection. */
function refreshIfSelected(requestId: string): Promise<void> {
  if (state.mode !== 'live' || state.detail.requestId !== requestId) return Promise.resolve();
  return openPrivacyRequest(requestId);
}

/**
 * Adds a clarification to an own case and, if that case is still open, reads
 * it again from the server. Resolves `true` only when the server saved the message.
 */
export function sendPrivacyMessage(requestId: string, raw: string): Promise<boolean> {
  if (sending && sending.session === sessionGeneration) return sending.promise;
  const text = raw.trim();
  if (state.mode !== 'live' || !ownSessionId || !text) return Promise.resolve(false);
  if (limited(state.messageRetryAt)) return Promise.resolve(false);
  if (!messageIntent || messageIntent.requestId !== requestId || messageIntent.text !== text)
    messageIntent = { key: createIdempotencyKey(), requestId, text };
  const input = messageIntent;
  const own = ownSessionId;
  const session = sessionGeneration;
  update(() => ({ message: { status: 'sending', requestId } }));
  const task: Promise<boolean> = (async () => {
    try {
      await sessionBoundRequest(own, (token) => addMyPrivacyMessage(token, input));
      if (session !== sessionGeneration) return false;
      messageIntent = null;
      update(() => ({ message: { status: 'sent', requestId }, messageRetryAt: null }));
      await refreshIfSelected(requestId);
      return true;
    } catch (error) {
      if (session !== sessionGeneration) return false;
      const problem = messageProblem(error);
      if (problem !== 'uncertain') messageIntent = null;
      const wait = waitUntil(toError(error));
      update((current) => ({
        message: { status: 'failed', requestId, problem, retryAt: wait },
        messageRetryAt: wait ?? current.messageRetryAt,
      }));
      if (problem === 'closed' || problem === 'not-found') await refreshIfSelected(requestId);
      return false;
    }
  })().finally(() => {
    if (sending?.promise === task) sending = null;
  });
  sending = { promise: task, session };
  return task;
}

/** Closes the result of a message. One in flight is not interrupted. */
export function dismissPrivacyMessage() {
  if (state.mode !== 'live' || state.message.status === 'sending') return;
  update(() => ({ message: { status: 'idle' } }));
}

/** Seconds left before `retryAt`, or undefined when there is nothing to wait for. */
export function waitSeconds(retryAt: number | null, now = Date.now()): number | undefined {
  if (retryAt === null || now >= retryAt) return undefined;
  return Math.ceil((retryAt - now) / 1000);
}

export function getPrivacyState(): PrivacyStoreState {
  return state;
}

/** Shared state of the privacy screens; re-renders on each change. */
export function usePrivacy(): PrivacyStoreState {
  return useSyncExternalStore(subscribe, getPrivacyState, getPrivacyState);
}

/** Only for tests. */
export function resetPrivacyForTests() {
  ownSessionId = null;
  createIntent = null;
  messageIntent = null;
  creating = null;
  sending = null;
  sessionGeneration += 1;
  helpGeneration += 1;
  listGeneration += 1;
  detailGeneration += 1;
  purposesGeneration += 1;
  setState({ mode: 'demo' });
  syncWithSession();
}
