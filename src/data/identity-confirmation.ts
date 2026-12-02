import { useSyncExternalStore } from 'react';

import {
  confirmIdentity,
  errorCode,
  isUncertainOutcome,
  sessionBoundRequest,
} from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { currentSession, subscribeSession } from '@/data/session';

export type IdentityProblem = 'invalid' | 'rate-limited' | 'uncertain' | 'restricted' | 'failed';

export type IdentityConfirmationState =
  | { status: 'idle' }
  | {
      status: 'asking';
      sessionId: string;
      busy: boolean;
      problem?: IdentityProblem;
      retryAt?: number;
    };

/** The person closed the confirmation: the sensitive operation did not run again. */
export class IdentityCancelledError extends Error {
  constructor() {
    super('IDENTITY_CANCELLED');
    this.name = 'IdentityCancelledError';
  }
}

/** Confirmations one operation may ask for before giving the server error back. */
const MAX_CONFIRMATIONS = 2;
const DEFAULT_LIMIT_SECONDS = 60;

let state: IdentityConfirmationState = { status: 'idle' };
let waiters: { resolve: () => void; reject: (error: unknown) => void }[] = [];
/** Body and key of an uncertain confirmation, resent unchanged. Memory only. */
let intent: { key: string; password: string } | null = null;
let inFlight: Promise<void> | null = null;
let epoch = 0;
/**
 * Retry-After the server asked for, kept apart from the dialog: closing and
 * reopening it must not skip the wait. It belongs to one session and is
 * dropped when the session changes or the wait is over.
 */
let limit: { sessionId: string; until: number } | null = null;
const listeners = new Set<() => void>();

function setState(next: IdentityConfirmationState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getIdentityConfirmation(): IdentityConfirmationState {
  return state;
}

export function useIdentityConfirmation(): IdentityConfirmationState {
  return useSyncExternalStore(subscribe, getIdentityConfirmation, getIdentityConfirmation);
}

function settle(outcome: { ok: true } | { ok: false; error: unknown }) {
  const pending = waiters;
  waiters = [];
  intent = null;
  inFlight = null;
  epoch += 1;
  setState({ status: 'idle' });
  pending.forEach((waiter) => (outcome.ok ? waiter.resolve() : waiter.reject(outcome.error)));
}

function activeLimit(sessionId: string): number | undefined {
  if (!limit) return undefined;
  if (limit.sessionId !== sessionId || Date.now() >= limit.until) {
    limit = null;
    return undefined;
  }
  return limit.until;
}

function isCurrentSession(sessionId: string) {
  return currentSession()?.backend?.sessionId === sessionId;
}

function ask(sessionId: string): Promise<void> {
  if (!isCurrentSession(sessionId)) return Promise.reject(new IdentityCancelledError());
  if (state.status === 'asking' && state.sessionId !== sessionId)
    settle({ ok: false, error: new IdentityCancelledError() });
  const waiting = new Promise<void>((resolve, reject) => waiters.push({ resolve, reject }));
  if (state.status !== 'asking') {
    const retryAt = activeLimit(sessionId);
    setState({
      status: 'asking',
      sessionId,
      busy: false,
      ...(retryAt === undefined ? {} : { problem: 'rate-limited' as const, retryAt }),
    });
  }
  return waiting;
}

/**
 * Runs a sensitive operation. Whether this session confirmed its identity
 * recently is decided by the server: when it answers REAUTHENTICATION_REQUIRED
 * the person is asked for the password and the same operation (same key and
 * body, held by the caller's closure) runs again. Concurrent operations share
 * one confirmation. Cancelling rejects with `IdentityCancelledError`.
 */
export async function withRecentIdentity<T>(
  sessionId: string,
  operation: () => Promise<T>,
): Promise<T> {
  for (let asked = 0; ; asked += 1) {
    try {
      return await operation();
    } catch (error) {
      if (errorCode(error) !== 'REAUTHENTICATION_REQUIRED' || asked >= MAX_CONFIRMATIONS)
        throw error;
      if (!isCurrentSession(sessionId)) throw new IdentityCancelledError();
      await ask(sessionId);
    }
  }
}

function problemOf(error: unknown): IdentityProblem {
  const code = errorCode(error);
  if (code === 'INVALID_CREDENTIALS' || code === 'VALIDATION_FAILED') return 'invalid';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'ACCOUNT_RESTRICTED' || code === 'OPERATION_FORBIDDEN') return 'restricted';
  if (isUncertainOutcome(error)) return 'uncertain';
  return 'failed';
}

/** Sends the password once. A double tap joins the request in flight. */
export function submitIdentityConfirmation(password: string): Promise<void> {
  if (inFlight) return inFlight;
  const asking = state;
  if (asking.status !== 'asking') return Promise.resolve();
  if (activeLimit(asking.sessionId) !== undefined) return Promise.resolve();
  if (intent?.password !== password) intent = { key: createIdempotencyKey(), password };
  const current = intent;
  const { sessionId } = asking;
  const mine = epoch;
  setState({ status: 'asking', sessionId, busy: true });
  const task: Promise<void> = (async () => {
    try {
      await sessionBoundRequest(sessionId, (token) => confirmIdentity(token, current));
      if (mine === epoch && state.status === 'asking' && state.sessionId === sessionId) {
        limit = null;
        settle({ ok: true });
      }
    } catch (error) {
      if (mine !== epoch || state.status !== 'asking' || state.sessionId !== sessionId) return;
      if (errorCode(error) === 'AUTHENTICATION_REQUIRED') {
        // The session itself is gone; the operation cannot continue under it.
        limit = null;
        settle({ ok: false, error });
        return;
      }
      const problem = problemOf(error);
      // Only an unknown outcome keeps its key and body for a resend.
      if (problem !== 'uncertain') intent = null;
      const wait =
        error instanceof EconomyError && error.retryAfterSeconds
          ? error.retryAfterSeconds
          : problem === 'rate-limited'
            ? DEFAULT_LIMIT_SECONDS
            : 0;
      if (wait) limit = { sessionId, until: Date.now() + wait * 1000 };
      setState({
        status: 'asking',
        sessionId,
        busy: false,
        problem,
        ...(wait ? { retryAt: Date.now() + wait * 1000 } : {}),
      });
    }
  })().finally(() => {
    if (inFlight === task) inFlight = null;
  });
  inFlight = task;
  return task;
}

export function cancelIdentityConfirmation() {
  if (state.status !== 'asking') return;
  settle({ ok: false, error: new IdentityCancelledError() });
}

/** A pending confirmation never survives a sign-out or a change of account or session. */
subscribeSession(() => {
  if (limit && currentSession()?.backend?.sessionId !== limit.sessionId) limit = null;
  if (state.status !== 'asking') return;
  if (currentSession()?.backend?.sessionId !== state.sessionId) cancelIdentityConfirmation();
});

/** Only for tests. */
export function resetIdentityConfirmationForTests() {
  waiters = [];
  intent = null;
  inFlight = null;
  limit = null;
  epoch += 1;
  state = { status: 'idle' };
}
