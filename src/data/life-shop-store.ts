import { createIdempotencyKey } from '@/data/idempotency-key';
import { useSyncExternalStore } from 'react';

import { EconomyError } from '@/data/economy-api';
import { applyServerEconomy, economyRevision, refreshEconomy } from '@/data/economy-store';
import {
  classifyPurchaseFailure,
  getLifePackages,
  purchaseLives,
  type LifePackage,
  type LifePackageId,
  type LifePurchase,
} from '@/data/life-shop-api';
import { currentSession, subscribeSession } from '@/data/session';

/**
 * One purchase the player asked for. The key is created once and sent on
 * every retry, so the server charges at most once. Only the key, package,
 * account and next allowed attempt are kept: no token. The intent lives only
 * in memory: expo-secure-store keeps just the session refresh token (iOS and
 * Android), not this. It does not survive closing the app or a sign-out.
 */
export type PurchaseIntent = {
  key: string;
  packageId: LifePackageId;
  accountId: string;
  /** Local time before which no POST is sent, from the server's Retry-After. */
  retryAt?: number;
};

export type PurchaseState =
  | { status: 'idle' }
  /** Request in flight. Buttons stay disabled. */
  | { status: 'submitting'; intent: PurchaseIntent; error: EconomyError | null }
  /** The server may have charged: resolve with the same key, never report a failure. */
  | { status: 'uncertain'; intent: PurchaseIntent; error: EconomyError }
  /** Refused before the purchase ran (rate limit, session): retry later with the same key. */
  | { status: 'waiting'; intent: PurchaseIntent; error: EconomyError }
  | { status: 'confirmed'; receipt: LifePurchase; replayed: boolean }
  | { status: 'rejected'; packageId: LifePackageId; error: EconomyError };

export type PackagesState = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  packages: LifePackage[] | null;
  error: EconomyError | null;
};

export type LifeShopState = { packages: PackagesState; purchase: PurchaseState };

/** Automatic retries of an uncertain result before asking the player to tap again. */
let retryDelaysMs = [1000, 3000];

const initial: LifeShopState = {
  packages: { status: 'idle', packages: null, error: null },
  purchase: { status: 'idle' },
};

let state: LifeShopState = initial;
let accountId: string | null = null;
let generation = 0;
let packagesInFlight: Promise<void> | null = null;
/** Identifies the latest packages query: an older one is ignored when it answers. */
let packagesRequest = 0;
let purchaseInFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: LifeShopState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function setPurchase(purchase: PurchaseState) {
  setState({ ...state, purchase });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Another account, or no live session: drop the packages and the intent. */
function syncWithSession() {
  const next = currentSession()?.backend?.usuario.id ?? null;
  if (next === accountId) return;
  accountId = next;
  generation += 1;
  packagesRequest += 1;
  packagesInFlight = null;
  purchaseInFlight = null;
  setState(initial);
}

subscribeSession(syncWithSession);

function asError(error: unknown) {
  return error instanceof EconomyError ? error : new EconomyError('UNEXPECTED_RESPONSE');
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function getLifeShopState(): LifeShopState {
  return state;
}

export function useLifeShop(): LifeShopState {
  return useSyncExternalStore(subscribe, getLifeShopState, getLifeShopState);
}

/** The open intent, if any: a new purchase must wait until it is resolved. */
export function openIntent(purchase: PurchaseState = state.purchase): PurchaseIntent | null {
  return purchase.status === 'submitting' ||
    purchase.status === 'uncertain' ||
    purchase.status === 'waiting'
    ? purchase.intent
    : null;
}

/**
 * Loads the packages. The economy in the answer updates the shared one unless
 * another economy was confirmed after the query started. Concurrent calls
 * share one query; `fresh` (after a purchase) drops it and asks again, so the
 * availability and balance reflect the charge.
 */
export function loadLifePackages(options: { fresh?: boolean } = {}): Promise<void> {
  syncWithSession();
  const backend = currentSession()?.backend;
  if (!backend) return Promise.resolve();
  if (packagesInFlight && !options.fresh) return packagesInFlight;
  const id = ++packagesRequest;
  const since = economyRevision();
  const owner = backend.usuario.id;
  setState({ ...state, packages: { ...state.packages, status: 'loading' } });
  const request = getLifePackages(backend.accessToken)
    .then(({ paquetes, economia }) => {
      if (id !== packagesRequest) return;
      setState({ ...state, packages: { status: 'ready', packages: paquetes, error: null } });
      applyServerEconomy(economia, owner, { since });
    })
    .catch((error: unknown) => {
      if (id !== packagesRequest) return;
      setState({
        ...state,
        packages: { ...state.packages, status: 'error', error: asError(error) },
      });
    })
    .finally(() => {
      if (id === packagesRequest) packagesInFlight = null;
    });
  packagesInFlight = request;
  return request;
}

async function attempt(intent: PurchaseIntent, started: number): Promise<void> {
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
      const { receipt, replayed } = await purchaseLives(
        backend.accessToken,
        intent.packageId,
        intent.key,
      );
      if (started !== generation) return;
      setPurchase({ status: 'confirmed', receipt, replayed });
      // The receipt shows what this purchase did; the fresh query after it
      // brings the current economy and availability.
      applyServerEconomy(receipt.economia, intent.accountId);
      void loadLifePackages({ fresh: true });
      return;
    } catch (caught) {
      if (started !== generation) return;
      const error = asError(caught);
      const failure = classifyPurchaseFailure(error);
      if (failure === 'rejected') {
        setPurchase({ status: 'rejected', packageId: intent.packageId, error });
        // The server state is the truth: show it instead of guessing.
        void refreshEconomy({ force: true });
        void loadLifePackages();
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

/** Same key and package; the next attempt waits for the server's Retry-After, if any. */
function withRetryAt(intent: PurchaseIntent, error: EconomyError): PurchaseIntent {
  const kept = { key: intent.key, packageId: intent.packageId, accountId: intent.accountId };
  return error.retryAfterSeconds === undefined
    ? kept
    : { ...kept, retryAt: Date.now() + error.retryAfterSeconds * 1000 };
}

/** Milliseconds left before the open intent may be sent again (0 when it may). */
export function retryWaitMs(intent: PurchaseIntent | null, now = Date.now()): number {
  return intent?.retryAt === undefined ? 0 : Math.max(0, intent.retryAt - now);
}

/** Every entry point goes through here, so none can send before Retry-After. */
function submit(intent: PurchaseIntent): Promise<void> {
  if (purchaseInFlight) return purchaseInFlight;
  if (retryWaitMs(intent) > 0) return Promise.resolve();
  const started = generation;
  const request = attempt(intent, started).finally(() => {
    if (started === generation) purchaseInFlight = null;
  });
  purchaseInFlight = request;
  return request;
}

/**
 * Buys a package. A double tap joins the request in flight. While an earlier
 * intent is unresolved, it is resumed with its own key and package instead of
 * starting another purchase, and not before its Retry-After.
 */
export function buyLives(packageId: LifePackageId): Promise<void> {
  syncWithSession();
  const owner = currentSession()?.backend?.usuario.id;
  if (!owner) return Promise.resolve();
  const open = openIntent();
  const intent = open ?? { key: createIdempotencyKey(), packageId, accountId: owner };
  return submit(intent);
}

/**
 * Retries the open intent with its key (button, reconnection, coming back to
 * the shop). Does nothing until its Retry-After has passed.
 */
export function resumePurchase(): Promise<void> {
  syncWithSession();
  const open = openIntent();
  return open ? submit(open) : Promise.resolve();
}

/** Closes a confirmed or rejected result. An open intent is kept. */
export function dismissPurchaseResult() {
  if (state.purchase.status === 'confirmed' || state.purchase.status === 'rejected') {
    setPurchase({ status: 'idle' });
  }
}

/** Only for tests. */
export function resetLifeShopForTests(options: { retryDelaysMs?: number[] } = {}) {
  retryDelaysMs = options.retryDelaysMs ?? [1000, 3000];
  accountId = null;
  generation += 1;
  packagesRequest += 1;
  packagesInFlight = null;
  purchaseInFlight = null;
  setState(initial);
  syncWithSession();
}
