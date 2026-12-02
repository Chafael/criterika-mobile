import { useSyncExternalStore } from 'react';

import { createIdempotencyKey } from '@/data/idempotency-key';
import type { PrivacyReceipt } from '@/data/privacy-api';
import {
  createExternalRequest,
  getExternalStatus,
  listExternalStatuses,
  resendIntakeChallenge,
  startIntakeChallenge,
  verifyIntakeChallenge,
  type ExternalRequestBody,
  type ExternalStatus,
  type IntakeChallenge,
} from '@/data/privacy-intake-api';
import { EconomyError } from '@/data/economy-api';
import { RegistrationError } from '@/data/registration-api';

export const INTAKE_PAGE_SIZE = 20;
const DEFAULT_LIMIT_SECONDS = 60;
/** Seconds before the end of the token in which it is no longer used. */
const TOKEN_MARGIN_MS = 5000;

export type IntakeProblem =
  | 'invalid'
  | 'rate-limited'
  | 'wrong-code'
  | 'expired-code'
  | 'challenge-closed'
  | 'pending'
  | 'uncertain'
  | 'unavailable'
  | 'failed';

/** One write of the channel: idle, running, or failed with the wait the server asked for. */
export type IntakeAction =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'failed'; problem: IntakeProblem; retryAt: number | null };

type Load = 'idle' | 'loading' | 'ready' | 'error';

export type IntakeState = {
  stage: 'email' | 'code' | 'verified';
  email: string;
  challenge: IntakeChallenge | null;
  /** Why the token stopped working, shown on the access screens. */
  notice: 'token-expired' | null;
  start: IntakeAction;
  verify: IntakeAction;
  create: IntakeAction;
  created: PrivacyReceipt | null;
  list: {
    status: Load;
    items: ExternalStatus[];
    nextCursor: string | null;
    more: 'idle' | 'loading' | 'error';
    problem: IntakeProblem | null;
    retryAt: number | null;
  };
  detail: {
    requestId: string | null;
    status: Load;
    value: ExternalStatus | null;
    problem: IntakeProblem | 'not-found' | null;
    retryAt: number | null;
  };
};

const idleAction: IntakeAction = { status: 'idle' };

const emptyList = (): IntakeState['list'] => ({
  status: 'idle',
  items: [],
  nextCursor: null,
  more: 'idle',
  problem: null,
  retryAt: null,
});

const emptyState = (): IntakeState => ({
  stage: 'email',
  email: '',
  challenge: null,
  notice: null,
  start: idleAction,
  verify: idleAction,
  create: idleAction,
  created: null,
  list: emptyList(),
  detail: { requestId: null, status: 'idle', value: null, problem: null, retryAt: null },
});

let state: IntakeState = emptyState();
/** The credential of this channel. Memory only; never written, logged or shared with the player session. */
let token: { value: string; expiresAt: number } | null = null;
/** Changes whenever the channel is left or the token is dropped, so late answers are ignored. */
let generation = 0;
let listGeneration = 0;
let detailGeneration = 0;
/** Keys of writes whose outcome is unknown, resent unchanged. */
let startIntent: { key: string; email: string } | null = null;
let resendIntent: { key: string; challengeId: string } | null = null;
let verifyIntent: { key: string; challengeId: string; code: string } | null = null;
let createIntent: { key: string; body: string } | null = null;
const running = new Set<'start' | 'resend' | 'verify' | 'create'>();
const listeners = new Set<() => void>();

function setState(next: IntakeState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function patch(change: Partial<IntakeState>) {
  setState({ ...state, ...change });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes each time the channel is left or its token dropped; evidence state is tied to it. */
export const intakeGeneration = () => generation;

export function getPrivacyIntake(): IntakeState {
  return state;
}

export function usePrivacyIntake(): IntakeState {
  return useSyncExternalStore(subscribe, getPrivacyIntake, getPrivacyIntake);
}

/** The token while it is usable; an expired one is dropped and the person must verify again. */
function liveToken(): string | null {
  if (!token) return null;
  if (Date.now() >= token.expiresAt - TOKEN_MARGIN_MS) {
    expireToken();
    return null;
  }
  return token.value;
}

function expireToken() {
  token = null;
  generation += 1;
  listGeneration += 1;
  detailGeneration += 1;
  createIntent = null;
  verifyIntent = null;
  setState({ ...emptyState(), stage: 'email', email: state.email, notice: 'token-expired' });
}

function problemOf(error: unknown): { problem: IntakeProblem; wait: number } {
  if (!(error instanceof RegistrationError)) return { problem: 'failed', wait: 0 };
  const wait =
    error.retryAfterSeconds ?? (error.code === 'RATE_LIMITED' ? DEFAULT_LIMIT_SECONDS : 0);
  switch (error.code) {
    case 'RATE_LIMITED':
      return { problem: 'rate-limited', wait };
    case 'CODE_INVALID':
      return { problem: 'wrong-code', wait };
    case 'CODE_EXPIRED':
      return { problem: 'expired-code', wait };
    case 'RESOURCE_NOT_FOUND':
      return { problem: 'challenge-closed', wait };
    case 'PRIVACY_REQUEST_PENDING':
      return { problem: 'pending', wait };
    case 'VALIDATION_FAILED':
    case 'INVALID_REQUEST':
      return { problem: 'invalid', wait };
    case 'API_NOT_CONFIGURED':
    case 'API_CONFIGURATION_INVALID':
    case 'LEGAL_CONFIGURATION_MISSING':
    case 'SERVER_UNAVAILABLE':
      return { problem: 'unavailable', wait };
    default:
      return { problem: error.retryable ? 'uncertain' : 'failed', wait };
  }
}

function failed(error: unknown): IntakeAction {
  const { problem, wait } = problemOf(error);
  return { status: 'failed', problem, retryAt: wait ? Date.now() + wait * 1000 : null };
}

/** An expired or rejected token on a call that needs it ends the verified stage. */
function tokenRejected(error: unknown): boolean {
  return (
    error instanceof RegistrationError &&
    ['AUTHENTICATION_REQUIRED', 'CODE_EXPIRED', 'CODE_INVALID'].includes(error.code)
  );
}

function blocked(action: IntakeAction): boolean {
  return action.status === 'failed' && action.retryAt !== null && Date.now() < action.retryAt;
}

/** Step 1: asks for a code for the address. The answer never says whether an account exists. */
export function startIntake(rawEmail: string): Promise<void> {
  const email = rawEmail.trim();
  if (running.has('start') || blocked(state.start)) return Promise.resolve();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    patch({ start: { status: 'failed', problem: 'invalid', retryAt: null } });
    return Promise.resolve();
  }
  if (!startIntent || startIntent.email !== email)
    startIntent = { key: createIdempotencyKey(), email };
  const intent = startIntent;
  const mine = generation;
  running.add('start');
  patch({ email, start: { status: 'busy' }, notice: null });
  return (async () => {
    try {
      const challenge = await startIntakeChallenge(intent);
      if (mine !== generation) return;
      startIntent = null;
      resendIntent = null;
      verifyIntent = null;
      patch({ stage: 'code', challenge, start: idleAction, verify: idleAction });
    } catch (error) {
      if (mine !== generation) return;
      const action = failed(error);
      if (action.status === 'failed' && action.problem !== 'uncertain') startIntent = null;
      patch({ start: action });
    } finally {
      running.delete('start');
    }
  })();
}

/** Asks for another code: the previous one stops working and the challenge changes. */
export function resendIntakeCode(): Promise<void> {
  const challenge = state.challenge;
  if (!challenge || running.has('resend') || blocked(state.verify)) return Promise.resolve();
  if (!resendIntent || resendIntent.challengeId !== challenge.id)
    resendIntent = { key: createIdempotencyKey(), challengeId: challenge.id };
  const intent = resendIntent;
  const mine = generation;
  running.add('resend');
  patch({ verify: { status: 'busy' } });
  return (async () => {
    try {
      const next = await resendIntakeChallenge(intent);
      if (mine !== generation) return;
      resendIntent = null;
      verifyIntent = null;
      patch({ challenge: next, verify: idleAction });
    } catch (error) {
      if (mine !== generation) return;
      const action = failed(error);
      if (action.status === 'failed' && action.problem !== 'uncertain') resendIntent = null;
      patch({ verify: action });
    } finally {
      running.delete('resend');
    }
  })();
}

/** Step 2: the six digits of the mail. The token that comes back is kept in memory only. */
export function verifyIntakeCode(rawCode: string): Promise<void> {
  const challenge = state.challenge;
  const code = rawCode.trim();
  if (!challenge || running.has('verify') || blocked(state.verify)) return Promise.resolve();
  if (!/^[0-9]{6}$/.test(code)) {
    patch({ verify: { status: 'failed', problem: 'invalid', retryAt: null } });
    return Promise.resolve();
  }
  if (!verifyIntent || verifyIntent.challengeId !== challenge.id || verifyIntent.code !== code)
    verifyIntent = { key: createIdempotencyKey(), challengeId: challenge.id, code };
  const intent = verifyIntent;
  const mine = generation;
  running.add('verify');
  patch({ verify: { status: 'busy' } });
  return (async () => {
    try {
      const session = await verifyIntakeChallenge(intent);
      if (mine !== generation) return;
      verifyIntent = null;
      token = { value: session.token, expiresAt: Date.now() + session.expiresInSeconds * 1000 };
      patch({ stage: 'verified', verify: idleAction, notice: null });
    } catch (error) {
      if (mine !== generation) return;
      const action = failed(error);
      if (action.status === 'failed' && action.problem !== 'uncertain') verifyIntent = null;
      patch({ verify: action });
    } finally {
      running.delete('verify');
    }
  })();
}

/** Back to the address step, dropping the challenge (and any token). */
export function restartIntake() {
  leavePrivacyIntake(state.email);
}

/** Cases of the verified address, first page. */
export function loadExternalStatuses(): Promise<void> {
  const value = liveToken();
  if (!value || blocked({ status: 'failed', problem: 'rate-limited', retryAt: state.list.retryAt }))
    return Promise.resolve();
  const mine = ++listGeneration;
  const own = generation;
  setState({ ...state, list: { ...emptyList(), status: 'loading', items: state.list.items } });
  return (async () => {
    try {
      const page = await listExternalStatuses({ token: value, limit: INTAKE_PAGE_SIZE });
      if (mine !== listGeneration || own !== generation) return;
      setState({
        ...state,
        list: { ...emptyList(), status: 'ready', items: page.items, nextCursor: page.nextCursor },
      });
    } catch (error) {
      if (mine !== listGeneration || own !== generation) return;
      if (tokenRejected(error)) return expireToken();
      const { problem, wait } = problemOf(error);
      setState({
        ...state,
        list: {
          ...state.list,
          status: 'error',
          problem,
          retryAt: wait ? Date.now() + wait * 1000 : null,
        },
      });
    }
  })();
}

export function loadMoreExternalStatuses(): Promise<void> {
  const value = liveToken();
  const cursor = state.list.nextCursor;
  if (!value || !cursor || state.list.more === 'loading') return Promise.resolve();
  const mine = ++listGeneration;
  const own = generation;
  setState({ ...state, list: { ...state.list, more: 'loading' } });
  return (async () => {
    try {
      const page = await listExternalStatuses({ token: value, limit: INTAKE_PAGE_SIZE, cursor });
      if (mine !== listGeneration || own !== generation) return;
      const known = new Set(state.list.items.map((item) => item.id));
      setState({
        ...state,
        list: {
          ...state.list,
          more: 'idle',
          items: [...state.list.items, ...page.items.filter((item) => !known.has(item.id))],
          nextCursor: page.nextCursor,
        },
      });
    } catch (error) {
      if (mine !== listGeneration || own !== generation) return;
      if (tokenRejected(error)) return expireToken();
      setState({ ...state, list: { ...state.list, more: 'error' } });
    }
  })();
}

export function openExternalStatus(requestId: string): Promise<void> {
  const value = liveToken();
  if (!value) return Promise.resolve();
  const mine = ++detailGeneration;
  const own = generation;
  setState({
    ...state,
    detail: { requestId, status: 'loading', value: null, problem: null, retryAt: null },
  });
  return (async () => {
    try {
      const status = await getExternalStatus({ token: value, requestId });
      if (mine !== detailGeneration || own !== generation) return;
      setState({
        ...state,
        detail: { requestId, status: 'ready', value: status, problem: null, retryAt: null },
      });
    } catch (error) {
      if (mine !== detailGeneration || own !== generation) return;
      if (tokenRejected(error)) return expireToken();
      const { problem, wait } = problemOf(error);
      setState({
        ...state,
        detail: {
          requestId,
          status: 'error',
          value: null,
          problem: problem === 'challenge-closed' ? 'not-found' : problem,
          retryAt: wait ? Date.now() + wait * 1000 : null,
        },
      });
    }
  })();
}

/** Sends a new request with the intake credential. The same body keeps the same key until it is answered. */
export function submitExternalRequest(body: ExternalRequestBody): Promise<void> {
  const value = liveToken();
  if (!value || running.has('create') || blocked(state.create)) return Promise.resolve();
  const signature = JSON.stringify(body);
  if (!createIntent || createIntent.body !== signature)
    createIntent = { key: createIdempotencyKey(), body: signature };
  const intent = createIntent;
  const mine = generation;
  running.add('create');
  patch({ create: { status: 'busy' } });
  return (async () => {
    try {
      const receipt = await createExternalRequest({ token: value, key: intent.key, body });
      if (mine !== generation) return;
      createIntent = null;
      patch({ create: idleAction, created: receipt });
      void loadExternalStatuses();
    } catch (error) {
      if (mine !== generation) return;
      if (tokenRejected(error)) return expireToken();
      const action = failed(error);
      if (action.status === 'failed' && action.problem !== 'uncertain') createIntent = null;
      patch({ create: action });
    } finally {
      running.delete('create');
    }
  })();
}

/**
 * Runs one call with the intake token without handing it over: the caller
 * only receives the answer. A call that ends after the channel was left is
 * ABORTED and its result is dropped; a token the server rejects ends the
 * verified stage like in every other call of the channel.
 */
export async function withIntakeToken<T>(run: (token: string) => Promise<T>): Promise<T> {
  const value = liveToken();
  if (!value) throw new EconomyError('AUTHENTICATION_REQUIRED', 401);
  const mine = generation;
  try {
    const result = await run(value);
    if (mine !== generation) throw new EconomyError('ABORTED');
    return result;
  } catch (error) {
    if (mine !== generation) throw new EconomyError('ABORTED');
    if (error instanceof EconomyError && error.status === 401) expireToken();
    throw error;
  }
}

export function dismissExternalCreate() {
  if (state.create.status === 'busy') return;
  patch({ create: idleAction, created: null });
}

/**
 * Leaves the channel: the token, the challenge, every pending key and any
 * answer still on its way are dropped. `keepEmail` keeps the address typed.
 */
export function leavePrivacyIntake(keepEmail = '') {
  token = null;
  generation += 1;
  listGeneration += 1;
  detailGeneration += 1;
  startIntent = null;
  resendIntent = null;
  verifyIntent = null;
  createIntent = null;
  running.clear();
  setState({ ...emptyState(), email: keepEmail });
}

/** Seconds left before `at` (an ISO instant or a millisecond mark), or undefined when over. */
export function intakeWaitSeconds(
  at: string | number | null,
  now = Date.now(),
): number | undefined {
  if (at === null) return undefined;
  const mark = typeof at === 'number' ? at : Date.parse(at);
  return Number.isFinite(mark) && now < mark ? Math.ceil((mark - now) / 1000) : undefined;
}

/** Only for tests. */
export function resetPrivacyIntakeForTests() {
  leavePrivacyIntake();
}
