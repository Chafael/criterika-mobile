import { useSyncExternalStore } from 'react';

import { errorCode, isUncertainOutcome, sessionBoundRequest } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { IdentityCancelledError, withRecentIdentity } from '@/data/identity-confirmation';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { requestMyDeletion, type DeletionReceipt } from '@/data/privacy-api';
import {
  announceEndedSession,
  currentSession,
  leaveEndedSession,
  subscribeSession,
} from '@/data/session';

const DEFAULT_LIMIT_SECONDS = 60;

export type DeletionProblem =
  | 'cancelled'
  | 'rate-limited'
  | 'pending'
  | 'invalid'
  | 'session'
  | 'uncertain'
  | 'probably-done'
  | 'failed';

export type AccountDeletionState =
  | { status: 'idle' }
  | { status: 'submitting' }
  | { status: 'failed'; problem: DeletionProblem; retryAt: number | null }
  | { status: 'done'; receipt: DeletionReceipt };

let state: AccountDeletionState = { status: 'idle' };
let ownSessionId: string | null = null;
let generation = 0;
let inFlight: Promise<void> | null = null;
/** The screen was left while the request was on its way; its result is settled without it. */
let abandoned = false;
/** Key of a request whose outcome is unknown; resent unchanged. Memory only. */
let intent: { key: string; sessionId: string; unknown: boolean } | null = null;
const listeners = new Set<() => void>();

function setState(next: AccountDeletionState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAccountDeletion(): AccountDeletionState {
  return state;
}

export function useAccountDeletion(): AccountDeletionState {
  return useSyncExternalStore(subscribe, getAccountDeletion, getAccountDeletion);
}

function problemOf(
  error: unknown,
  unknownBefore: boolean,
): { problem: DeletionProblem; wait: number } {
  if (error instanceof IdentityCancelledError) return { problem: 'cancelled', wait: 0 };
  const code = errorCode(error);
  if (code === 'AUTHENTICATION_REQUIRED')
    // After an unknown outcome the request itself may have closed this session.
    return { problem: unknownBefore ? 'probably-done' : 'session', wait: 0 };
  if (code === 'PRIVACY_REQUEST_PENDING') return { problem: 'pending', wait: 0 };
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST')
    return { problem: 'invalid', wait: 0 };
  if (code === 'RATE_LIMITED') {
    const wait = error instanceof EconomyError ? (error.retryAfterSeconds ?? 0) : 0;
    return { problem: 'rate-limited', wait: wait || DEFAULT_LIMIT_SECONDS };
  }
  if (isUncertainOutcome(error)) return { problem: 'uncertain', wait: 0 };
  return { problem: 'failed', wait: 0 };
}

/**
 * Sends the confirmed request. Identity is confirmed with the reusable dialog
 * when the server asks (the same key and body are repeated after it). A result
 * that may have committed keeps its key, so a retry can never open a second
 * request; a 401 after such a result means the request most likely closed this
 * very session.
 */
export function submitAccountDeletion(): Promise<void> {
  if (inFlight) return inFlight;
  const own = currentSession()?.backend?.sessionId ?? null;
  if (!own || state.status === 'submitting' || state.status === 'done') return Promise.resolve();
  if (state.status === 'failed' && state.retryAt !== null && Date.now() < state.retryAt)
    return Promise.resolve();
  if (!intent || intent.sessionId !== own)
    intent = { key: createIdempotencyKey(), sessionId: own, unknown: false };
  const current = intent;
  const mine = ++generation;
  ownSessionId = own;
  abandoned = false;
  setState({ status: 'submitting' });
  const task: Promise<void> = (async () => {
    try {
      const { receipt } = await withRecentIdentity(own, () =>
        sessionBoundRequest(own, (token) => requestMyDeletion(token, { key: current.key })),
      );
      if (mine !== generation) return;
      intent = null;
      if (!abandoned) return setState({ status: 'done', receipt });
      setState({ status: 'idle' });
      await settleRequested(own);
    } catch (error) {
      if (mine !== generation) return;
      const { problem, wait } = problemOf(error, current.unknown);
      if (problem === 'uncertain') current.unknown = true;
      else if (problem !== 'rate-limited') intent = null;
      setState({
        status: 'failed',
        problem,
        retryAt: wait ? Date.now() + wait * 1000 : null,
      });
      if (problem === 'probably-done') await leaveEndedSession(own, 'deletion-unconfirmed');
    }
  })().finally(() => {
    if (inFlight === task) inFlight = null;
  });
  inFlight = task;
  return task;
}

/**
 * The server accepted the request and closed `sessionId`: drop the local
 * session if it is still the open one, or leave the notice if it already
 * ended. Another account's session is never touched.
 */
async function settleRequested(sessionId: string) {
  if (currentSession()?.backend?.sessionId === sessionId)
    await leaveEndedSession(sessionId, 'deletion-requested');
  else announceEndedSession('deletion-requested');
}

/** The server already closed this session: drop the local one and go to sign-in. */
export async function finishAccountDeletion() {
  if (state.status !== 'done' || !ownSessionId) return;
  const sessionId = ownSessionId;
  setState({ status: 'idle' });
  intent = null;
  await settleRequested(sessionId);
}

/** The screen is shown again: a request still on its way is followed by it. */
export function attachAccountDeletion() {
  abandoned = false;
}

/**
 * The screen is left. A failure message is closed; a request on its way is not
 * cancelled (the server may accept it) and is settled without the screen. A key
 * of unknown outcome is kept.
 */
export function dismissAccountDeletion() {
  if (state.status === 'submitting') {
    abandoned = true;
    return;
  }
  if (state.status === 'done') return;
  setState({ status: 'idle' });
}

subscribeSession(() => {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId) return;
  if (next === null && ownSessionId) {
    // The session of this very request ended: its renewal found it revoked.
    if (state.status === 'done') announceEndedSession('deletion-requested');
    if (inFlight && intent?.unknown) {
      announceEndedSession('deletion-unconfirmed');
      return;
    }
  }
  ownSessionId = next;
  generation += 1;
  intent = null;
  inFlight = null;
  if (state.status !== 'idle') setState({ status: 'idle' });
});

/** Only for tests. */
export function resetAccountDeletionForTests() {
  generation += 1;
  inFlight = null;
  intent = null;
  abandoned = false;
  ownSessionId = currentSession()?.backend?.sessionId ?? null;
  setState({ status: 'idle' });
}
