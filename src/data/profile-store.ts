import { useSyncExternalStore } from 'react';

import { createIdempotencyKey } from '@/data/idempotency-key';
import {
  classifySaveFailure,
  getProfile,
  profileChanges,
  ProfileError,
  updateProfile,
  validateName,
  type NameIssue,
  type ProfileChanges,
  type ProfileDraft,
  type ProfileRead,
  type UserProfile,
} from '@/data/profile-api';
import { currentSession, restoreSession, subscribeSession } from '@/data/session';

/**
 * One save the player confirmed. Key, body and If-Match are fixed when it is
 * created and sent unchanged on every retry, so the server applies it at most
 * once. It lives only within the account and session that created it (the
 * idempotency scope of the server includes both): any session change drops it,
 * so it is never sent under another session. Memory only; no token is kept here.
 */
export type SaveIntent = {
  key: string;
  changes: ProfileChanges;
  ifMatch: string;
  /** Local time before which no PATCH is sent, from the server's Retry-After. */
  retryAt?: number;
};

export type SaveState =
  | { status: 'idle' }
  /** PATCH in flight (or waiting between automatic retries). */
  | { status: 'saving'; intent: SaveIntent; error: ProfileError | null }
  /** The edit may have been applied: resolve with the same intent, never report a failure. */
  | { status: 'uncertain'; intent: SaveIntent; error: ProfileError }
  /** Refused before running (429, session): retry the same intent later. */
  | { status: 'waiting'; intent: SaveIntent; error: ProfileError }
  | { status: 'saved'; replayed: boolean }
  /** 412: another edit came first. The draft is kept; the player confirms again. */
  | { status: 'conflict'; error: ProfileError }
  /** Key reused or expired: the current profile is reloaded and a new decision is needed. */
  | { status: 'reconcile'; error: ProfileError }
  /** 400/422/428: nothing was saved; the form keeps its fields. */
  | { status: 'invalid'; error: ProfileError }
  | { status: 'rejected'; error: ProfileError };

export type LiveProfile = {
  mode: 'live';
  /** Query of the confirmed profile. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Last profile confirmed by the server; never replaced by an older version. */
  profile: UserProfile | null;
  etag: string | null;
  error: ProfileError | null;
  receivedAt: number | null;
  /** After a 429 of the query, no query starts before this local time. */
  retryAt: number | null;
  editing: boolean;
  /**
   * Profile and ETag the draft was written against. Changes and If-Match come
   * from here, not from `profile`: a refresh while editing must not turn an
   * edit made elsewhere into part of this save. Only a reload after a conflict
   * (shown to the player) moves it.
   */
  base: ProfileRead | null;
  /** What the player is typing. Separate from `profile`; refreshes never touch it. */
  draft: ProfileDraft;
  draftErrors: Partial<Record<keyof ProfileDraft, NameIssue>>;
  save: SaveState;
  /** After a conflict, no save until a query started after it answers. */
  reconciling: boolean;
};

/** `demo`: the session did not come from the server, so there is no profile to read. */
export type ProfileState = { mode: 'demo' } | LiveProfile;

/** Coming back to the view within this window does not repeat the query (limit: 60/min). */
export const PROFILE_FRESH_MS = 15_000;

const emptyDraft: ProfileDraft = { nombre: '', apellidos: '' };
const emptyLive: LiveProfile = {
  mode: 'live',
  status: 'idle',
  profile: null,
  etag: null,
  error: null,
  receivedAt: null,
  retryAt: null,
  editing: false,
  base: null,
  draft: emptyDraft,
  draftErrors: {},
  save: { status: 'idle' },
  reconciling: false,
};

/** Automatic retries of an uncertain result before asking the player to retry. */
let retryDelaysMs = [1000, 3000];
/** Longest Retry-After waited automatically while the editor shows "Guardando". */
const MAX_AUTOMATIC_WAIT_MS = 5000;

let state: ProfileState = { mode: 'demo' };
/** Account and session the state belongs to. */
let scope: { accountId: string; sessionId: string } | null = null;
/** Changes with each sign-in, sign-out or account/session switch (A → B → A included). */
let generation = 0;
/** Identifies the latest query: an older one is ignored when it answers. */
let queryId = 0;
let queryInFlight: Promise<void> | null = null;
let saveInFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: ProfileState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveProfile) => Partial<LiveProfile>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function setSave(save: SaveState, extra: Partial<LiveProfile> = {}) {
  update(() => ({ save, ...extra }));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Drops profile, draft, intent and pending answers when the session ends or
 * another account or session starts. A token renewal of the same session keeps them.
 */
function syncWithSession() {
  const backend = currentSession()?.backend;
  const next = backend ? { accountId: backend.usuario.id, sessionId: backend.sessionId } : null;
  if (next?.accountId === scope?.accountId && next?.sessionId === scope?.sessionId) {
    if ((state.mode === 'live') === Boolean(backend)) return;
  }
  scope = next;
  generation += 1;
  queryId += 1;
  queryInFlight = null;
  saveInFlight = null;
  setState(backend ? emptyLive : { mode: 'demo' });
}

subscribeSession(syncWithSession);
syncWithSession();

function toError(error: unknown) {
  return error instanceof ProfileError ? error : new ProfileError('UNEXPECTED_RESPONSE');
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Keeps the newest confirmed profile: an answer of a lower version never replaces it. */
function confirmed(current: LiveProfile, read: ProfileRead): Partial<LiveProfile> {
  if (current.profile && read.profile.version < current.profile.version) return {};
  return { profile: read.profile, etag: read.etag };
}

export function getProfileState(): ProfileState {
  return state;
}

export function useProfile(): ProfileState {
  return useSyncExternalStore(subscribe, getProfileState, getProfileState);
}

/**
 * GET /me. On a 401 it renews once with the existing session code and repeats
 * only if the same session got a new token (never for a development session).
 */
async function readProfile(token: string, development: boolean, started: number) {
  try {
    return await getProfile(token);
  } catch (error) {
    if (!(error instanceof ProfileError) || error.code !== 'AUTHENTICATION_REQUIRED') throw error;
    if (development) throw error;
    await restoreSession().catch(() => undefined);
    const renewed = currentSession()?.backend?.accessToken;
    if (started !== generation || !renewed || renewed === token) throw error;
    return getProfile(renewed);
  }
}

function queryBlocked(current: LiveProfile, now = Date.now()) {
  return current.retryAt !== null && now < current.retryAt;
}

/**
 * Reads the confirmed profile. Concurrent calls share one query and a recent
 * answer is reused unless `force` is set (explicit refresh, reload after a
 * conflict). Nothing is sent before the Retry-After of an earlier 429.
 */
export function loadProfile(options: { force?: boolean } = {}): Promise<void> {
  syncWithSession();
  const backend = currentSession()?.backend;
  if (state.mode !== 'live' || !backend || queryBlocked(state)) return Promise.resolve();
  if (queryInFlight && !options.force) return queryInFlight;
  const fresh =
    state.status === 'ready' &&
    state.receivedAt !== null &&
    Date.now() - state.receivedAt < PROFILE_FRESH_MS;
  if (fresh && !options.force) return Promise.resolve();

  const started = generation;
  const id = ++queryId;
  const owner = backend.usuario.id;
  update(() => ({ status: 'loading' }));
  const development = Boolean(currentSession()?.development);
  const request = readProfile(backend.accessToken, development, started)
    .then((read) => {
      if (started !== generation || id !== queryId) return;
      if (read.profile.id !== owner) throw new ProfileError('UNEXPECTED_RESPONSE');
      update((current) => {
        const newest = confirmed(current, read);
        const shown =
          newest.profile && newest.etag ? { profile: newest.profile, etag: newest.etag } : null;
        // After a conflict the player is shown this version: the next save starts from it.
        const rebase = current.reconciling && current.editing;
        return {
          ...newest,
          base:
            rebase && current.profile && current.etag
              ? (shown ?? { profile: current.profile, etag: current.etag })
              : current.base,
          status: 'ready',
          error: null,
          receivedAt: Date.now(),
          retryAt: null,
          reconciling: false,
        };
      });
    })
    .catch((caught: unknown) => {
      if (started !== generation || id !== queryId) return;
      const error = toError(caught);
      update(() => ({
        status: 'error',
        error,
        retryAt:
          error.code === 'RATE_LIMITED' ? Date.now() + (error.retryAfterSeconds ?? 5) * 1000 : null,
      }));
    })
    .finally(() => {
      if (started === generation && id === queryId) queryInFlight = null;
    });
  queryInFlight = request;
  return request;
}

/** The open intent, if any: no other save starts until it is resolved. */
export function openIntent(
  save: SaveState = state.mode === 'live' ? state.save : { status: 'idle' },
) {
  return save.status === 'saving' || save.status === 'uncertain' || save.status === 'waiting'
    ? save.intent
    : null;
}

/** Milliseconds left before the intent may be sent again (0 when it may). */
export function retryWaitMs(intent: SaveIntent | null, now = Date.now()): number {
  return intent?.retryAt === undefined ? 0 : Math.max(0, intent.retryAt - now);
}

/** Opens the editor with the confirmed names. Needs a confirmed profile. */
export function startEditing() {
  update((current) =>
    current.editing || !current.profile || !current.etag
      ? {}
      : {
          editing: true,
          base: { profile: current.profile, etag: current.etag },
          draft: { nombre: current.profile.nombre, apellidos: current.profile.apellidos },
          draftErrors: {},
          save: current.save.status === 'saved' ? { status: 'idle' } : current.save,
        },
  );
}

/** Updates the draft. Ignored while a save is open: its body is already fixed. */
export function setDraftField(field: keyof ProfileDraft, value: string) {
  update((current) => {
    if (!current.editing || openIntent(current.save)) return {};
    const { [field]: _cleared, ...draftErrors } = current.draftErrors;
    const keep = ['conflict', 'reconcile'].includes(current.save.status);
    return {
      draft: { ...current.draft, [field]: value },
      draftErrors,
      save: keep ? current.save : { status: 'idle' },
    };
  });
}

/** Closes the editor and drops the draft. Not while a save is open. */
export function cancelEditing() {
  update((current) =>
    openIntent(current.save)
      ? {}
      : {
          editing: false,
          base: null,
          draft: emptyDraft,
          draftErrors: {},
          save: { status: 'idle' },
        },
  );
}

/** After a reused or expired key, the player explicitly decides to edit again. */
export function acknowledgeReconcile() {
  update((current) =>
    current.save.status === 'reconcile' && !current.reconciling ? { save: { status: 'idle' } } : {},
  );
}

/** Hides the "saved" notice. */
export function dismissSaved() {
  update((current) => (current.save.status === 'saved' ? { save: { status: 'idle' } } : {}));
}

/** Same key, body and If-Match; the next attempt waits for the server's Retry-After, if any. */
function withRetryAt(intent: SaveIntent, error: ProfileError): SaveIntent {
  const { retryAt: _old, ...kept } = intent;
  return error.retryAfterSeconds === undefined
    ? kept
    : { ...kept, retryAt: Date.now() + error.retryAfterSeconds * 1000 };
}

async function attempt(intent: SaveIntent, started: number): Promise<void> {
  let renewed = false;
  for (let retry = 0; ;) {
    if (started !== generation) return;
    // A session change bumps the generation, so this is still the session of the intent.
    const backend = currentSession()?.backend;
    if (!backend) return;
    const previous =
      state.mode === 'live' && state.save.status === 'saving' ? state.save.error : null;
    setSave({ status: 'saving', intent, error: previous });
    try {
      const result = await updateProfile(backend.accessToken, intent);
      if (started !== generation) return;
      update((current) => ({
        ...confirmed(current, result),
        editing: false,
        base: null,
        draft: emptyDraft,
        draftErrors: {},
        save: { status: 'saved', replayed: result.replayed },
      }));
      return;
    } catch (caught) {
      if (started !== generation) return;
      const error = toError(caught);
      switch (classifySaveFailure(error)) {
        case 'uncertain': {
          const delay =
            error.retryAfterSeconds !== undefined
              ? error.retryAfterSeconds * 1000
              : retryDelaysMs[retry];
          // A long Retry-After is not waited with the editor locked on "Guardando":
          // the intent shows its countdown and is resumed with the same key later.
          if (retry >= retryDelaysMs.length || delay > MAX_AUTOMATIC_WAIT_MS) {
            setSave({ status: 'uncertain', intent: withRetryAt(intent, error), error });
            return;
          }
          setSave({ status: 'saving', intent, error });
          await wait(delay);
          retry += 1;
          continue;
        }
        case 'waiting':
          setSave({ status: 'waiting', intent: withRetryAt(intent, error), error });
          return;
        case 'auth':
          // The guard refused it before it ran: renew once with the existing
          // session code and resend the same intent only within the same session.
          if (!renewed && !currentSession()?.development) {
            renewed = true;
            await restoreSession().catch(() => undefined);
            if (started !== generation) return;
            const next = currentSession()?.backend;
            if (next && next.accessToken !== backend.accessToken) continue;
          }
          setSave({ status: 'waiting', intent, error });
          return;
        case 'conflict':
          setSave({ status: 'conflict', error }, { reconciling: true });
          void loadProfile({ force: true });
          return;
        case 'reconcile':
          setSave({ status: 'reconcile', error }, { reconciling: true });
          void loadProfile({ force: true });
          return;
        case 'invalid':
          setSave({ status: 'invalid', error });
          return;
        default:
          setSave({ status: 'rejected', error });
          return;
      }
    }
  }
}

/** Every entry point goes through here, so none can send before Retry-After. */
function submit(intent: SaveIntent): Promise<void> {
  if (saveInFlight) return saveInFlight;
  if (retryWaitMs(intent) > 0) return Promise.resolve();
  const started = generation;
  const request = attempt(intent, started).finally(() => {
    if (started === generation) saveInFlight = null;
  });
  saveInFlight = request;
  return request;
}

/**
 * Saves the draft (button or keyboard). A double tap joins the request in
 * flight. While an earlier intent is unresolved it is resumed with its own
 * key, body and If-Match, never with the edited draft, and not before its
 * Retry-After. After a conflict, the save waits for the current version.
 */
export function saveProfile(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live') return Promise.resolve();
  const open = openIntent();
  if (open) return submit(open);
  if (saveInFlight) return saveInFlight;
  const { editing, base, draft, reconciling, save } = state;
  if (!editing || !base || reconciling || save.status === 'reconcile') {
    return Promise.resolve();
  }
  const draftErrors: LiveProfile['draftErrors'] = {};
  const nombre = validateName(draft.nombre);
  const apellidos = validateName(draft.apellidos);
  if (nombre) draftErrors.nombre = nombre;
  if (apellidos) draftErrors.apellidos = apellidos;
  if (nombre || apellidos) {
    update(() => ({ draftErrors }));
    return Promise.resolve();
  }
  const changes = profileChanges(base.profile, draft);
  if (!changes) return Promise.resolve();
  // Only a new intention gets a key; open ones keep theirs (legacy ones included).
  return submit({ key: createIdempotencyKey(), changes, ifMatch: base.etag });
}

/** Retries the open intent (button, coming back to the view). Waits for Retry-After. */
export function resumeSave(): Promise<void> {
  syncWithSession();
  const open = openIntent();
  return open ? submit(open) : Promise.resolve();
}

/** Only for tests. */
export function resetProfileForTests(options: { retryDelaysMs?: number[] } = {}) {
  retryDelaysMs = options.retryDelaysMs ?? [1000, 3000];
  scope = null;
  generation += 1;
  queryId += 1;
  queryInFlight = null;
  saveInFlight = null;
  setState({ mode: 'demo' });
  syncWithSession();
}
