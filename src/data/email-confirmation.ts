import { useSyncExternalStore } from 'react';

import { createIdempotencyKey } from '@/data/idempotency-key';
import { authRequest, RegistrationError } from '@/data/registration-api';
import { currentSession } from '@/data/session';

/** Contract bounds of the single-use token (POST /privacy/email-confirmations). */
const TOKEN_MIN = 32;
const TOKEN_MAX = 4096;
const DEFAULT_LIMIT_SECONDS = 60;

export type EmailConfirmationProblem =
  | 'malformed'
  | 'invalid'
  | 'expired'
  | 'conflict'
  | 'rate-limited'
  | 'uncertain'
  | 'unavailable'
  | 'failed';

export type EmailConfirmationState =
  | { status: 'idle' }
  | { status: 'ready' }
  | { status: 'confirming' }
  | { status: 'confirmed' }
  | { status: 'failed'; problem: EmailConfirmationProblem; retryAt: number | null };

let state: EmailConfirmationState = { status: 'idle' };
/** Memory only. Kept while an outcome is unknown so the same key and token are resent. */
let intent: { key: string; token: string } | null = null;
/** The token received from a link or typed, until it is sent or discarded. Never stored or logged. */
let held: string | null = null;
/**
 * Session open when the current intent was created (null when there was none).
 * It outlives the confirmation so finishing only ends that session, and it is
 * kept across retries of the same intent.
 */
let origin: string | null = null;
let inFlight: Promise<void> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function setState(next: EmailConfirmationState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getEmailConfirmation(): EmailConfirmationState {
  return state;
}

export function useEmailConfirmation(): EmailConfirmationState {
  return useSyncExternalStore(subscribe, getEmailConfirmation, getEmailConfirmation);
}

/**
 * Reads the token out of a pasted value: the bare token, or a link that carries
 * it as `token` in its query or fragment. Anything else is not a token.
 */
export function readConfirmationToken(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  let candidate = value;
  const mark = value.search(/[?#]/);
  if (mark >= 0 || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    const pairs = value.slice(mark >= 0 ? mark + 1 : value.length).split(/[&#?]/);
    const found = pairs.find((pair) => pair.startsWith('token='));
    if (!found) return null;
    try {
      candidate = decodeURIComponent(found.slice('token='.length));
    } catch {
      return null;
    }
  }
  if (candidate.length < TOKEN_MIN || candidate.length > TOKEN_MAX || /\s/.test(candidate))
    return null;
  return candidate;
}

/**
 * Keeps the token of an opened link in memory and nowhere else. The screen
 * removes it from the route right after reading it.
 */
export function receiveConfirmationToken(raw: string | null | undefined): boolean {
  if (inFlight) return false;
  const token = readConfirmationToken(raw);
  if (!token) {
    held = null;
    intent = null;
    origin = null;
    setState({ status: 'failed', problem: 'malformed', retryAt: null });
    return false;
  }
  if (intent && intent.token !== token) {
    intent = null;
    origin = null;
  }
  held = token;
  setState({ status: 'ready' });
  return true;
}

function problemOf(error: unknown): { problem: EmailConfirmationProblem; wait: number } {
  if (!(error instanceof RegistrationError)) return { problem: 'failed', wait: 0 };
  const wait =
    error.retryAfterSeconds ?? (error.code === 'RATE_LIMITED' ? DEFAULT_LIMIT_SECONDS : 0);
  switch (error.code) {
    case 'CODE_INVALID':
      return { problem: 'invalid', wait };
    case 'CODE_EXPIRED':
      return { problem: 'expired', wait };
    case 'STATE_CONFLICT':
      return { problem: 'conflict', wait };
    case 'RATE_LIMITED':
      return { problem: 'rate-limited', wait };
    case 'VALIDATION_FAILED':
    case 'INVALID_REQUEST':
      return { problem: 'malformed', wait };
    case 'API_NOT_CONFIGURED':
    case 'API_CONFIGURATION_INVALID':
      return { problem: 'unavailable', wait };
    default:
      return { problem: error.retryable ? 'uncertain' : 'failed', wait };
  }
}

/** POST /privacy/email-confirmations: public, one use, answered with 204. */
export async function confirmRectifiedEmail(input: { key: string; token: string }): Promise<void> {
  await authRequest('/privacy/email-confirmations', {
    key: input.key,
    data: { token: input.token },
  });
}

/**
 * Sends the held token once; a double tap joins the request in flight. The
 * token never leaves the request body and is dropped on a definitive answer.
 */
export function submitEmailConfirmation(): Promise<void> {
  if (inFlight) return inFlight;
  const token = intent?.token ?? held;
  if (!token || state.status === 'confirmed') return Promise.resolve();
  if (state.status === 'failed' && state.retryAt !== null && Date.now() < state.retryAt)
    return Promise.resolve();
  if (!intent || intent.token !== token) {
    intent = { key: createIdempotencyKey(), token };
    origin = currentSession()?.backend?.sessionId ?? null;
  }
  const current = intent;
  const mine = generation;
  setState({ status: 'confirming' });
  const task: Promise<void> = (async () => {
    try {
      await confirmRectifiedEmail(current);
      if (mine !== generation) return;
      held = null;
      intent = null;
      setState({ status: 'confirmed' });
    } catch (error) {
      if (mine !== generation) return;
      const { problem, wait } = problemOf(error);
      if (problem !== 'uncertain') {
        intent = null;
        if (problem !== 'rate-limited') held = null;
      }
      setState({
        status: 'failed',
        problem,
        retryAt: wait ? Date.now() + wait * 1000 : null,
      });
    }
  })().finally(() => {
    if (inFlight === task) inFlight = null;
  });
  inFlight = task;
  return task;
}

/** Session that was open when this confirmation was sent, or null if there was none. */
export function confirmationOriginSession(): string | null {
  return origin;
}

/** True while a token is held and can be sent again (a rate limit or an unknown outcome). */
export function canRetryEmailConfirmation(): boolean {
  return held !== null || intent !== null;
}

/** Forgets the token and the result; a response still on its way is ignored. */
export function discardEmailConfirmation() {
  generation += 1;
  held = null;
  intent = null;
  origin = null;
  inFlight = null;
  setState({ status: 'idle' });
}

/** Only for tests. */
export function resetEmailConfirmationForTests() {
  discardEmailConfirmation();
}
