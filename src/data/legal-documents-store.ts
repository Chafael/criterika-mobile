import { useSyncExternalStore } from 'react';

import type { ConsentSelection } from '@/components/auth/registration-consent';
import {
  errorCode,
  isUncertainOutcome,
  sessionBoundRequest,
} from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import {
  acceptanceBody,
  createMyAcceptance,
  getCurrentLegalDocuments,
  listMyAcceptances,
  type AcceptanceBody,
  type LegalAcceptance,
} from '@/data/legal-api';
import type { RegistrationDocuments } from '@/data/registration-api';
import { currentSession, subscribeSession } from '@/data/session';

export const ACCEPTANCES_PAGE_SIZE = 20;
const DEFAULT_LIMIT_SECONDS = 5;

type Load = 'idle' | 'loading' | 'ready' | 'error';

/** Current Terms and Privacy Notice, always read from the server. */
export type LegalDocumentsLoad = {
  status: Load;
  value: RegistrationDocuments | null;
  error: EconomyError | null;
  /** After a 429, no request starts before this local time. */
  retryAt: number | null;
};

/** Own acceptances, newest first. A failure of a later page keeps the loaded ones. */
export type AcceptanceHistory = {
  status: Load;
  error: EconomyError | null;
  items: LegalAcceptance[];
  nextCursor: string | null;
  more: 'idle' | 'loading' | 'error';
  moreError: EconomyError | null;
  retryAt: number | null;
};

export type AcceptProblem =
  | 'outdated'
  | 'rate-limited'
  | 'uncertain'
  | 'conflict'
  | 'restricted'
  | 'failed';

export type AcceptState =
  | { status: 'idle' }
  | { status: 'submitting' }
  | { status: 'failed'; problem: AcceptProblem; retryAt: number | null }
  | { status: 'accepted'; acceptance: LegalAcceptance };

export type LiveLegal = {
  mode: 'live';
  documents: LegalDocumentsLoad;
  history: AcceptanceHistory;
  /** The two checkboxes of registration, for the documents on screen. */
  selection: ConsentSelection;
  acceptRetryAt: number | null;
  accept: AcceptState;
};

/** `demo`: the session did not come from the server, so there is no history to read. */
export type LegalState = { mode: 'demo' } | LiveLegal;

/** Whether the account accepted the versions in force; unknown until both reads finish. */
export type AcceptanceStatus =
  | { kind: 'unknown' }
  | { kind: 'current' }
  | { kind: 'pending'; required: boolean };

const noSelection: ConsentSelection = { terms: false, privacy: false };

const emptyLive: LiveLegal = {
  mode: 'live',
  documents: { status: 'idle', value: null, error: null, retryAt: null },
  history: {
    status: 'idle',
    error: null,
    items: [],
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  },
  selection: noSelection,
  acceptRetryAt: null,
  accept: { status: 'idle' },
};

let state: LegalState = { mode: 'demo' };
let ownSessionId: string | null = null;
/** Changes with each sign-in, sign-out and account switch (A → B → A included). */
let sessionGeneration = 0;
let documentsGeneration = 0;
let historyGeneration = 0;
/** Key and body of the acceptance being tried; kept only while its outcome is unknown. */
let intent: { key: string; body: AcceptanceBody } | null = null;
let accepting: { promise: Promise<void>; session: number } | null = null;
const listeners = new Set<() => void>();

function setState(next: LegalState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveLegal) => Partial<LiveLegal>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function updateHistory(change: (current: AcceptanceHistory) => Partial<AcceptanceHistory>) {
  update((current) => ({ history: { ...current.history, ...change(current.history) } }));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops documents, history, checkboxes and the pending key when the session changes. */
function syncWithSession() {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId && (state.mode === 'live') === Boolean(next)) return;
  ownSessionId = next;
  sessionGeneration += 1;
  documentsGeneration += 1;
  historyGeneration += 1;
  intent = null;
  accepting = null;
  setState(next ? emptyLive : { mode: 'demo' });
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

const sameVersions = (a: RegistrationDocuments | null, b: RegistrationDocuments) =>
  a?.terminos.id === b.terminos.id && a.avisoPrivacidad.id === b.avisoPrivacidad.id;

async function loadDocuments() {
  if (state.mode !== 'live' || limited(state.documents.retryAt)) return;
  const session = sessionGeneration;
  const query = ++documentsGeneration;
  update((current) => ({
    documents: { ...current.documents, status: 'loading', error: null, retryAt: null },
  }));
  try {
    const value = await getCurrentLegalDocuments();
    if (session !== sessionGeneration || query !== documentsGeneration) return;
    update((current) => {
      if (sameVersions(current.documents.value, value))
        return { documents: { status: 'ready', value, error: null, retryAt: null } };
      // Other versions are on screen now: nothing marked for the old ones carries over.
      intent = null;
      return {
        documents: { status: 'ready', value, error: null, retryAt: null },
        selection: noSelection,
      };
    });
  } catch (error) {
    if (session !== sessionGeneration || query !== documentsGeneration) return;
    const failure = toError(error);
    update((current) => ({
      documents: {
        status: 'error',
        value: current.documents.value,
        error: failure,
        retryAt: waitUntil(failure),
      },
    }));
  }
}

async function loadFirstPage() {
  if (state.mode !== 'live' || !ownSessionId || limited(state.history.retryAt)) return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = ++historyGeneration;
  updateHistory(() => ({
    status: 'loading',
    error: null,
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMyAcceptances(token, { limit: ACCEPTANCES_PAGE_SIZE }),
    );
    if (session !== sessionGeneration || query !== historyGeneration) return;
    updateHistory(() => ({ status: 'ready', items: page.items, nextCursor: page.nextCursor }));
  } catch (error) {
    if (session !== sessionGeneration || query !== historyGeneration) return;
    const failure = toError(error);
    updateHistory(() => ({ status: 'error', error: failure, items: [], retryAt: waitUntil(failure) }));
  }
}

/** Reads documents and history each time the screen opens: both change on the server. */
export async function openLegalDocuments(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live') return;
  const reads: Promise<void>[] = [];
  if (state.documents.status !== 'loading') reads.push(loadDocuments());
  if (state.history.status !== 'loading') reads.push(loadFirstPage());
  await Promise.all(reads);
}

export function retryLegalDocuments(): Promise<void> {
  if (state.mode !== 'live' || state.documents.status === 'loading') return Promise.resolve();
  return loadDocuments();
}

/** Next page with the cursor of the current query. */
export async function loadMoreAcceptances(): Promise<void> {
  if (state.mode !== 'live' || !ownSessionId || limited(state.history.retryAt)) return;
  const { nextCursor, more, status } = state.history;
  if (!nextCursor || more === 'loading' || status !== 'ready') return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = historyGeneration;
  updateHistory(() => ({ more: 'loading', moreError: null, retryAt: null }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMyAcceptances(token, { limit: ACCEPTANCES_PAGE_SIZE, cursor: nextCursor }),
    );
    if (session !== sessionGeneration || query !== historyGeneration) return;
    updateHistory((current) => {
      const known = new Set(current.items.map((item) => item.id));
      return {
        items: [...current.items, ...page.items.filter((item) => !known.has(item.id))],
        nextCursor: page.nextCursor,
        more: 'idle',
      };
    });
  } catch (error) {
    if (session !== sessionGeneration || query !== historyGeneration) return;
    const failure = toError(error);
    updateHistory(() => ({ more: 'error', moreError: failure, retryAt: waitUntil(failure) }));
  }
}

/** Retries what failed in the history; an INVALID_CURSOR starts again from the first page. */
export function retryAcceptances(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  const { history } = state;
  if (history.status === 'error') return loadFirstPage();
  if (history.more === 'error')
    return history.moreError?.code === 'INVALID_CURSOR' ? loadFirstPage() : loadMoreAcceptances();
  return Promise.resolve();
}

/**
 * Whether the latest acceptance covers the versions in force. `required`
 * comes from the published documents: a new version may not need acceptance.
 */
export function acceptanceStatus(current: LiveLegal): AcceptanceStatus {
  const documents = current.documents.value;
  if (!documents || current.history.status !== 'ready') return { kind: 'unknown' };
  const covered = current.history.items.some(
    (item) =>
      item.termsVersionId === documents.terminos.id &&
      item.noticeVersionId === documents.avisoPrivacidad.id,
  );
  if (covered) return { kind: 'current' };
  return {
    kind: 'pending',
    required:
      documents.terminos.requiereNuevaAceptacion !== false ||
      documents.avisoPrivacidad.requiereNuevaAceptacion !== false,
  };
}

/** Seconds left before `retryAt`, or undefined when there is nothing to wait for. */
export function waitSeconds(retryAt: number | null, now = Date.now()): number | undefined {
  if (retryAt === null || now >= retryAt) return undefined;
  return Math.ceil((retryAt - now) / 1000);
}

export function setAcceptanceSelection(selection: ConsentSelection) {
  if (state.mode !== 'live' || state.accept.status === 'submitting') return;
  update(() => ({ selection }));
}

/** Closes the result of an acceptance. One in flight is not interrupted. */
export function dismissAcceptance() {
  if (state.mode !== 'live' || state.accept.status === 'submitting') return;
  update(() => ({ accept: { status: 'idle' } }));
}

function problemOf(error: unknown): AcceptProblem {
  const code = errorCode(error);
  if (code === 'LEGAL_VERSION_OUTDATED') return 'outdated';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'IDEMPOTENCY_KEY_REUSED' || code === 'STATE_CONFLICT') return 'conflict';
  if (code === 'ACCOUNT_RESTRICTED' || code === 'OPERATION_FORBIDDEN') return 'restricted';
  if (isUncertainOutcome(error)) return 'uncertain';
  return 'failed';
}

/**
 * Accepts the documents on screen with both checkboxes marked. The body names
 * exactly those versions and the notice's necessary purposes; the date and the
 * IP are set by the server. An uncertain outcome keeps key and body, and a
 * publication made meanwhile reloads the documents instead of accepting them unseen.
 */
export function confirmAcceptance(): Promise<void> {
  if (accepting && accepting.session === sessionGeneration) return accepting.promise;
  if (state.mode !== 'live' || !ownSessionId) return Promise.resolve();
  const { acceptRetryAt, selection, documents } = state;
  if (!selection.terms || !selection.privacy || !documents.value) return Promise.resolve();
  if (limited(acceptRetryAt)) return Promise.resolve();
  const body = acceptanceBody(documents.value);
  if (!intent || JSON.stringify(intent.body) !== JSON.stringify(body))
    intent = { key: createIdempotencyKey(), body };
  const input = intent;
  const own = ownSessionId;
  const session = sessionGeneration;
  update(() => ({ accept: { status: 'submitting' } }));
  const task: Promise<void> = (async () => {
    try {
      const result = await sessionBoundRequest(own, (token) => createMyAcceptance(token, input));
      if (session !== sessionGeneration) return;
      intent = null;
      update(() => ({
        accept: { status: 'accepted', acceptance: result.acceptance },
        acceptRetryAt: null,
        selection: noSelection,
      }));
      // The server is the proof: read the history again instead of adding it locally.
      await loadFirstPage();
    } catch (error) {
      if (session !== sessionGeneration) return;
      const problem = problemOf(error);
      if (problem !== 'uncertain') intent = null;
      const failure = toError(error);
      update((current) => ({
        accept: { status: 'failed', problem, retryAt: waitUntil(failure) },
        acceptRetryAt: waitUntil(failure) ?? current.acceptRetryAt,
        ...(problem === 'outdated' ? { selection: noSelection } : {}),
      }));
      if (problem === 'outdated') await loadDocuments();
    }
  })().finally(() => {
    if (accepting?.promise === task) accepting = null;
  });
  accepting = { promise: task, session };
  return task;
}

export function getLegalState(): LegalState {
  return state;
}

/** Shared state of the documents screen; re-renders on each change. */
export function useLegalDocuments(): LegalState {
  return useSyncExternalStore(subscribe, getLegalState, getLegalState);
}

/** Only for tests. */
export function resetLegalDocumentsForTests() {
  ownSessionId = null;
  intent = null;
  accepting = null;
  sessionGeneration += 1;
  documentsGeneration += 1;
  historyGeneration += 1;
  setState({ mode: 'demo' });
  syncWithSession();
}
