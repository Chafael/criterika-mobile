import { useSyncExternalStore } from 'react';

import { invalidateCollection } from '@/data/collection-store';
import { EconomyError } from '@/data/economy-api';
import { applyServerEconomy, refreshEconomy } from '@/data/economy-store';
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

export type EvolutionPurchaseState =
  | { status: 'idle' }
  /** Request in flight. Buttons stay disabled. */
  | { status: 'submitting'; intent: EvolutionIntent; error: EconomyError | null }
  /** The server may have charged: resolve with the same key, never report a failure. */
  | { status: 'uncertain'; intent: EvolutionIntent; error: EconomyError }
  /** Refused before the purchase ran (rate limit, session): retry later with the same key. */
  | { status: 'waiting'; intent: EvolutionIntent; error: EconomyError }
  | { status: 'confirmed'; receipt: EvolutionPurchase; replayed: boolean }
  | { status: 'rejected'; cardId: string; etapa: number; error: EconomyError };

export type EvolutionShopState = { purchase: EvolutionPurchaseState };

/** Automatic retries of an uncertain result before asking the player to tap again. */
let retryDelaysMs = [1000, 3000];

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
  setPurchase({ status: 'idle' });
}

subscribeSession(syncWithSession);

function asError(error: unknown) {
  return error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE');
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
    try {
      const { receipt, replayed } = await purchaseEvolution(
        backend.accessToken,
        intent.cardId,
        intent.etapa,
        intent.key,
      );
      if (started !== generation) return;
      setPurchase({ status: 'confirmed', receipt, replayed });
      // Only a confirmed receipt moves the shared economy; the collection is
      // read again from the server through its common refresh point.
      applyServerEconomy(receipt.economia, intent.accountId);
      void invalidateCollection();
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
      if (failure === 'waiting' || retry >= retryDelaysMs.length) {
        setPurchase({ status: failure, intent: withRetryAt(intent, error), error });
        return;
      }
      setPurchase({ status: 'submitting', intent, error });
      await wait(
        error.retryAfterSeconds !== undefined
          ? error.retryAfterSeconds * 1000
          : retryDelaysMs[retry],
      );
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
  setPurchase({ status: 'idle' });
  syncWithSession();
}
