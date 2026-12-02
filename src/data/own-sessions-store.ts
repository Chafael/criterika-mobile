import { useSyncExternalStore } from 'react';

import {
  errorCode,
  isUncertainOutcome,
  listMySessions,
  revokeMySession,
  sessionBoundRequest,
  type OwnSession,
} from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { IdentityCancelledError, withRecentIdentity } from '@/data/identity-confirmation';
import { currentSession, leaveEndedSession, subscribeSession } from '@/data/session';

export const OWN_SESSIONS_PAGE_SIZE = 20;
const DEFAULT_LIMIT_SECONDS = 5;

export type RevokeProblem =
  'not-found' | 'rate-limited' | 'uncertain' | 'conflict' | 'restricted' | 'failed';

/** One revocation at a time, always of a session the list showed. */
export type RevokeState =
  | { status: 'idle' }
  | { status: 'confirming'; target: OwnSession }
  | { status: 'revoking'; target: OwnSession }
  | { status: 'failed'; target: OwnSession; problem: RevokeProblem; retryAt: number | null }
  | { status: 'revoked'; target: OwnSession };

export type LiveOwnSessions = {
  mode: 'live';
  /** First page. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: EconomyError | null;
  items: OwnSession[];
  nextCursor: string | null;
  /** Page after `nextCursor`. A failure keeps `items` and `nextCursor`. */
  more: 'idle' | 'loading' | 'error';
  moreError: EconomyError | null;
  /** After a 429 of the list, no list request starts before this local time. */
  retryAt: number | null;
  revokeRetryAt: number | null;
  revoke: RevokeState;
};

/** `demo`: the session did not come from the server, so there is nothing to list. */
export type OwnSessionsState = { mode: 'demo' } | LiveOwnSessions;

const emptyLive: LiveOwnSessions = {
  mode: 'live',
  status: 'idle',
  error: null,
  items: [],
  nextCursor: null,
  more: 'idle',
  moreError: null,
  retryAt: null,
  revokeRetryAt: null,
  revoke: { status: 'idle' },
};

let state: OwnSessionsState = { mode: 'demo' };
/** Server session the list belongs to; a token renewal keeps it. */
let ownSessionId: string | null = null;
/** Changes with each sign-in, sign-out and account switch (A → B → A included). */
let sessionGeneration = 0;
/** Changes with each new first-page query. */
let queryGeneration = 0;
/** Key and target of the revocation being tried; kept only while its outcome is unknown. */
let intent: { sessionId: string; key: string } | null = null;
let revoking: { promise: Promise<void>; session: number } | null = null;
const listeners = new Set<() => void>();

function setState(next: OwnSessionsState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveOwnSessions) => Partial<LiveOwnSessions>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops the list, the pending revocation and its key when the session changes. */
function syncWithSession() {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId && (state.mode === 'live') === Boolean(next)) return;
  ownSessionId = next;
  sessionGeneration += 1;
  queryGeneration += 1;
  intent = null;
  revoking = null;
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

function listLimited() {
  return state.mode === 'live' && state.retryAt !== null && Date.now() < state.retryAt;
}

async function loadFirstPage() {
  if (state.mode !== 'live' || !ownSessionId || listLimited()) return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = ++queryGeneration;
  update(() => ({
    status: 'loading',
    error: null,
    nextCursor: null,
    more: 'idle',
    moreError: null,
    retryAt: null,
  }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMySessions(token, { limit: OWN_SESSIONS_PAGE_SIZE }),
    );
    if (session !== sessionGeneration || query !== queryGeneration) return;
    update(() => ({ status: 'ready', items: page.items, nextCursor: page.nextCursor }));
  } catch (error) {
    if (session !== sessionGeneration || query !== queryGeneration) return;
    const failure = toError(error);
    update(() => ({ status: 'error', error: failure, items: [], retryAt: waitUntil(failure) }));
  }
}

/** Reads the first page each time the screen opens: sessions change on other devices. */
export function openOwnSessions(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live' || state.status === 'loading') return Promise.resolve();
  return loadFirstPage();
}

/** Next page with the cursor of the current query. */
export async function loadMoreOwnSessions(): Promise<void> {
  if (state.mode !== 'live' || !ownSessionId || listLimited()) return;
  const { nextCursor, more, status } = state;
  if (!nextCursor || more === 'loading' || status !== 'ready') return;
  const own = ownSessionId;
  const session = sessionGeneration;
  const query = queryGeneration;
  update(() => ({ more: 'loading', moreError: null, retryAt: null }));
  try {
    const page = await sessionBoundRequest(own, (token) =>
      listMySessions(token, { limit: OWN_SESSIONS_PAGE_SIZE, cursor: nextCursor }),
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
    update(() => ({ more: 'error', moreError: failure, retryAt: waitUntil(failure) }));
  }
}

/** Retries what failed; an INVALID_CURSOR starts again from the first page. */
export function retryOwnSessions(): Promise<void> {
  if (state.mode !== 'live') return Promise.resolve();
  if (state.status === 'error') return loadFirstPage();
  if (state.more === 'error')
    return state.moreError?.code === 'INVALID_CURSOR' ? loadFirstPage() : loadMoreOwnSessions();
  return Promise.resolve();
}

/** Seconds left before the list may be read again after a 429. */
export function listWaitSeconds(current: LiveOwnSessions, now = Date.now()): number | undefined {
  if (current.retryAt === null || now >= current.retryAt) return undefined;
  return Math.ceil((current.retryAt - now) / 1000);
}

/** Seconds left before a revocation may be sent again after a 429, whatever dialog is open. */
export function revokeWaitSeconds(current: LiveOwnSessions, now = Date.now()): number | undefined {
  if (current.revokeRetryAt === null || now >= current.revokeRetryAt) return undefined;
  return Math.ceil((current.revokeRetryAt - now) / 1000);
}

/** Opens the confirmation for one listed session. Ignored while a revocation runs. */
export function askRevokeSession(id: string) {
  if (state.mode !== 'live' || state.revoke.status === 'revoking') return;
  const target = state.items.find((item) => item.id === id);
  if (target) update(() => ({ revoke: { status: 'confirming', target } }));
}

/** Closes the confirmation or the result. A revocation in flight is not interrupted. */
export function cancelRevokeSession() {
  if (state.mode !== 'live' || state.revoke.status === 'revoking') return;
  update(() => ({ revoke: { status: 'idle' } }));
}

function problemOf(error: unknown): RevokeProblem {
  const code = errorCode(error);
  if (code === 'RESOURCE_NOT_FOUND') return 'not-found';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'IDEMPOTENCY_KEY_REUSED' || code === 'STATE_CONFLICT') return 'conflict';
  if (code === 'ACCOUNT_RESTRICTED' || code === 'OPERATION_FORBIDDEN') return 'restricted';
  if (isUncertainOutcome(error)) return 'uncertain';
  return 'failed';
}

/**
 * Revokes the confirmed session. The server asks for a recent identity
 * confirmation when needed; the same intent keeps its key across that and any
 * uncertain retry. Revoking this device's own session reuses the local
 * sign-out cleanup, so the app goes back to the sign-in screen.
 */
export function confirmRevokeSession(): Promise<void> {
  if (revoking && revoking.session === sessionGeneration) return revoking.promise;
  if (state.mode !== 'live' || !ownSessionId) return Promise.resolve();
  const { revoke, revokeRetryAt } = state;
  if (revoke.status !== 'confirming' && revoke.status !== 'failed') return Promise.resolve();
  if (revokeRetryAt !== null && Date.now() < revokeRetryAt) return Promise.resolve();
  const { target } = revoke;
  if (intent?.sessionId !== target.id)
    intent = { sessionId: target.id, key: createIdempotencyKey() };
  const input = intent;
  const own = ownSessionId;
  const session = sessionGeneration;
  update(() => ({ revoke: { status: 'revoking', target } }));
  const task: Promise<void> = (async () => {
    try {
      await withRecentIdentity(own, () =>
        sessionBoundRequest(own, (token) => revokeMySession(token, input)),
      );
      if (session !== sessionGeneration) return;
      intent = null;
      if (target.current) {
        await leaveEndedSession(own, 'session-revoked');
        return;
      }
      update((current) => ({
        items: current.items.filter((item) => item.id !== target.id),
        revokeRetryAt: null,
        revoke: { status: 'revoked', target },
      }));
      // The server is the proof: read the list again instead of trusting the local removal.
      await loadFirstPage();
    } catch (error) {
      if (session !== sessionGeneration) return;
      if (error instanceof IdentityCancelledError) {
        intent = null;
        update(() => ({ revoke: { status: 'idle' } }));
        return;
      }
      if (errorCode(error) === 'AUTHENTICATION_REQUIRED') {
        // This session no longer authenticates. For its own revocation that is
        // the expected end of an uncertain first attempt.
        intent = null;
        if (target.current) await leaveEndedSession(own, 'session-revoked');
        else update(() => ({ revoke: { status: 'idle' } }));
        return;
      }
      const problem = problemOf(error);
      if (problem !== 'uncertain') intent = null;
      const failure = toError(error);
      update((current) => ({
        items:
          problem === 'not-found'
            ? current.items.filter((item) => item.id !== target.id)
            : current.items,
        revokeRetryAt: waitUntil(failure) ?? current.revokeRetryAt,
        revoke: { status: 'failed', target, problem, retryAt: waitUntil(failure) },
      }));
      if (problem === 'not-found') await loadFirstPage();
    }
  })().finally(() => {
    if (revoking?.promise === task) revoking = null;
  });
  revoking = { promise: task, session };
  return task;
}

export function getOwnSessionsState(): OwnSessionsState {
  return state;
}

/** Shared state of the sessions screen; re-renders on each change. */
export function useOwnSessions(): OwnSessionsState {
  return useSyncExternalStore(subscribe, getOwnSessionsState, getOwnSessionsState);
}

/** Only for tests. */
export function resetOwnSessionsForTests() {
  ownSessionId = null;
  intent = null;
  revoking = null;
  sessionGeneration += 1;
  queryGeneration += 1;
  setState({ mode: 'demo' });
  syncWithSession();
}
