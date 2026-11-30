import { useSyncExternalStore } from 'react';

import { invalidateCollection } from '@/data/collection-store';
import { EconomyError } from '@/data/economy-api';
import {
  applyServerEconomy,
  economyRevision,
  getEconomyState,
  refreshEconomy,
} from '@/data/economy-store';
import {
  classifyPurchaseFailure,
  purchaseEvolution,
  type EvolutionPurchase,
} from '@/data/evolution-shop-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { currentSession, subscribeSession } from '@/data/session';

/**
 * One evolution the player asked to buy. The key is created once and sent on
 * every retry, so the server charges at most once. It lives only in memory
 * and is dropped on sign-out or account switch, like the life shop intent.
 */
export type EvolutionIntent = {
  key: string;
  cardId: string;
  etapa: number;
  accountId: string;
  /** Local time before which no POST is sent, from the server's Retry-After. */
  retryAt?: number;
};

/** Reading the current economy and progress after a confirmed purchase. */
export type EvolutionBalance = 'refreshing' | 'current' | 'failed';

export type EvolutionPurchaseState =
  | { status: 'idle' }
  /** Request in flight. Buttons stay disabled. */
  | { status: 'submitting'; intent: EvolutionIntent; error: EconomyError | null }
  /** The server may have charged: resolve with the same key, never report a failure. */
  | { status: 'uncertain'; intent: EvolutionIntent; error: EconomyError }
  /** Refused before the purchase ran (rate limit, session): retry later with the same key. */
  | { status: 'waiting'; intent: EvolutionIntent; error: EconomyError }
  /**
   * The purchase happened. The receipt is immutable and keeps the economy of
   * that moment (a replay repeats it): `balance` says whether the shared
   * economy was read again after it. A failed read never reopens the purchase.
   */
  | {
      status: 'confirmed';
      receipt: EvolutionPurchase;
      replayed: boolean;
      balance: EvolutionBalance;
    }
  | { status: 'rejected'; cardId: string; etapa: number; error: EconomyError };

export type EvolutionShopState = { purchase: EvolutionPurchaseState };

/** Automatic retries of an uncertain result before asking the player to tap again. */
let retryDelaysMs = [1000, 3000];
/** Longest Retry-After waited automatically while the button shows "Enviando compra". */
const MAX_AUTOMATIC_WAIT_MS = 5000;

const initial: EvolutionShopState = { purchase: { status: 'idle' } };

let state: EvolutionShopState = initial;
let accountId: string | null = null;
let generation = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setPurchase(purchase: EvolutionPurchaseState) {
  state = { purchase };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Another account, or no live session: drop the intent and ignore late answers. */
function syncWithSession() {
  const next = currentSession()?.backend?.usuario.id ?? null;
  if (next === accountId) return;
  accountId = next;
  generation += 1;
  inFlight = null;
  // The waiting attempt wakes up, sees the new generation and sends nothing.
  cancelWait?.();
  setPurchase({ status: 'idle' });
}

subscribeSession(syncWithSession);

function asError(error: unknown) {
  return error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE');
}

/** Ends the automatic wait in progress, if any. */
let cancelWait: (() => void) | null = null;

/** An automatic wait that sign-out or an account switch ends at once. */
function wait(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      cancelWait = null;
      resolve();
    };
    const timer = setTimeout(done, ms);
    cancelWait = done;
  });
}

export function getEvolutionShopState(): EvolutionShopState {
  return state;
}

export function useEvolutionShop(): EvolutionShopState {
  return useSyncExternalStore(subscribe, getEvolutionShopState, getEvolutionShopState);
}

/** The open intent, if any: a new purchase must wait until it is resolved. */
export function openEvolutionIntent(
  purchase: EvolutionPurchaseState = state.purchase,
): EvolutionIntent | null {
  return purchase.status === 'submitting' ||
    purchase.status === 'uncertain' ||
    purchase.status === 'waiting'
    ? purchase.intent
    : null;
}

/** Same key, card and stage; the next attempt waits for the server's Retry-After, if any. */
function withRetryAt(intent: EvolutionIntent, error: EconomyError): EvolutionIntent {
  const { retryAt: _, ...kept } = intent;
  return error.retryAfterSeconds === undefined
    ? kept
    : { ...kept, retryAt: Date.now() + error.retryAfterSeconds * 1000 };
}

/** Milliseconds left before the open intent may be sent again (0 when it may). */
export function evolutionRetryWaitMs(intent: EvolutionIntent | null, now = Date.now()): number {
  return intent?.retryAt === undefined ? 0 : Math.max(0, intent.retryAt - now);
}

/** Reads the current economy and progress after a confirmed purchase. */
async function reconcile(started: number): Promise<void> {
  await refreshEconomy({ force: true });
  if (started !== generation || state.purchase.status !== 'confirmed') return;
  const economy = getEconomyState();
  const read = economy.mode === 'live' && economy.status === 'ready';
  setPurchase({ ...state.purchase, balance: read ? 'current' : 'failed' });
}

async function attempt(intent: EvolutionIntent, started: number): Promise<void> {
  for (let retry = 0; ; retry++) {
    const backend = currentSession()?.backend;
    if (started !== generation) return;
    if (!backend) {
      setPurchase({
        status: 'waiting',
        intent,
        error: new EconomyError('AUTHENTICATION_REQUIRED'),
      });
      return;
    }
    const previous = state.purchase.status === 'submitting' ? state.purchase.error : null;
    setPurchase({ status: 'submitting', intent, error: previous });
    const since = economyRevision();
    try {
      const { receipt, replayed } = await purchaseEvolution(
        backend.accessToken,
        intent.cardId,
        intent.etapa,
        intent.key,
      );
      if (started !== generation) return;
      setPurchase({ status: 'confirmed', receipt, replayed, balance: 'refreshing' });
      // A first answer is the newest economy, unless another one was applied
      // while it was in flight. A replay repeats the economy of the original
      // purchase, which may be older than the current one: never applied.
      if (!replayed) applyServerEconomy(receipt.economia, intent.accountId, { since });
      void invalidateCollection();
      // Economy and progress are then read again from the server.
      await reconcile(started);
      return;
    } catch (caught) {
      if (started !== generation) return;
      const error = asError(caught);
      const failure = classifyPurchaseFailure(error);
      if (failure === 'rejected') {
        setPurchase({ status: 'rejected', cardId: intent.cardId, etapa: intent.etapa, error });
        // The server state is the truth: show it instead of guessing.
        void refreshEconomy({ force: true });
        void invalidateCollection();
        return;
      }
      const delay =
        error.retryAfterSeconds !== undefined
          ? error.retryAfterSeconds * 1000
          : retryDelaysMs[retry];
      // A long Retry-After is not waited with the button on "Enviando compra":
      // the request is over, so the intent shows its countdown and is resumed
      // with the same key once the server allows it.
      if (failure === 'waiting' || retry >= retryDelaysMs.length || delay > MAX_AUTOMATIC_WAIT_MS) {
        setPurchase({ status: failure, intent: withRetryAt(intent, error), error });
        return;
      }
      setPurchase({ status: 'submitting', intent, error });
      await wait(delay);
    }
  }
}

/** Every entry point goes through here, so none can send before Retry-After. */
function submit(intent: EvolutionIntent): Promise<void> {
  if (inFlight) return inFlight;
  if (evolutionRetryWaitMs(intent) > 0) return Promise.resolve();
  const started = generation;
  const request = attempt(intent, started).finally(() => {
    if (started === generation) inFlight = null;
  });
  inFlight = request;
  return request;
}

/**
 * Buys the stage of a card. A double tap joins the request in flight. While an
 * earlier intent is unresolved it is resumed with its own key, card and stage
 * instead of starting another purchase, and not before its Retry-After.
 */
export function buyEvolution(cardId: string, etapa: number): Promise<void> {
  syncWithSession();
  const owner = currentSession()?.backend?.usuario.id;
  if (!owner) return Promise.resolve();
  const intent = openEvolutionIntent() ?? {
    key: createIdempotencyKey(),
    cardId,
    etapa,
    accountId: owner,
  };
  return submit(intent);
}

/** Retries the open intent with its key. Does nothing until its Retry-After has passed. */
export function resumeEvolutionPurchase(): Promise<void> {
  syncWithSession();
  const open = openEvolutionIntent();
  return open ? submit(open) : Promise.resolve();
}

/**
 * Reads the balance again after a confirmed purchase whose first read failed.
 * Never sends the purchase again.
 */
export function refreshEvolutionBalance(): Promise<void> {
  syncWithSession();
  if (state.purchase.status !== 'confirmed' || state.purchase.balance === 'refreshing') {
    return Promise.resolve();
  }
  setPurchase({ ...state.purchase, balance: 'refreshing' });
  return reconcile(generation);
}

/** Closes a confirmed or rejected result. An open intent is kept. */
export function dismissEvolutionResult() {
  if (state.purchase.status === 'confirmed' || state.purchase.status === 'rejected') {
    setPurchase({ status: 'idle' });
  }
}

/** Only for tests. */
export function resetEvolutionShopForTests(options: { retryDelaysMs?: number[] } = {}) {
  retryDelaysMs = options.retryDelaysMs ?? [1000, 3000];
  accountId = null;
  generation += 1;
  inFlight = null;
  cancelWait?.();
  setPurchase({ status: 'idle' });
  syncWithSession();
}
