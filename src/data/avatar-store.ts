import { launchImageLibraryAsync } from 'expo-image-picker';
import { useSyncExternalStore } from 'react';

import { errorCode, isUncertainOutcome, sessionBoundRequest } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import {
  checkAvatarAsset,
  deleteMyAvatar,
  replaceMyAvatar,
  type AvatarAsset,
  type AvatarFile,
} from '@/data/media-api';
import { loadProfile } from '@/data/profile-store';
import { currentSession, subscribeSession } from '@/data/session';

export type AvatarKind = 'upload' | 'remove';

/**
 * Why an avatar action did not finish:
 * - `too-large`, `dimensions`, `unsupported`, `invalid`: the image was refused; choose another.
 * - `uncertain`: it may have been applied; retry sends the same key and file.
 * - `rate-limited`: refused before running; wait for Retry-After.
 * - `conflict`: key reused or record no longer activable; the profile is read again.
 * - `auth`: the session is no longer valid.
 * - `picker`: the system picker failed.
 */
export type AvatarProblem =
  | 'too-large'
  | 'dimensions'
  | 'unsupported'
  | 'invalid'
  | 'uncertain'
  | 'rate-limited'
  | 'conflict'
  | 'auth'
  | 'picker'
  | 'failed';

export type AvatarAction =
  | { status: 'idle' }
  | { status: 'busy'; kind: AvatarKind }
  | { status: 'failed'; kind: AvatarKind; problem: AvatarProblem; retryAt: number | null }
  | { status: 'done'; kind: AvatarKind };

export type AvatarWaits = Record<AvatarKind, number | null>;

export type LiveAvatar = {
  mode: 'live';
  /** Image chosen for the preview; not uploaded until the player confirms. Memory only. */
  selection: AvatarAsset | null;
  action: AvatarAction;
  /** Local time before which each operation is not sent again; it outlives the visible result. */
  retryAt: AvatarWaits;
};

export type AvatarState = { mode: 'demo' } | LiveAvatar;

type Intent = { kind: 'upload'; key: string; file: AvatarFile } | { kind: 'remove'; key: string };

const DEFAULT_LIMIT_SECONDS = 5;

let state: AvatarState = { mode: 'demo' };
let ownSessionId: string | null = null;
/** Changes with each sign-in, sign-out and account switch (A → B → A included). */
let generation = 0;
/** Key and body kept only while the outcome of the last attempt is unknown. */
let intent: Intent | null = null;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: AvatarState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function update(change: (current: LiveAvatar) => Partial<LiveAvatar>) {
  if (state.mode === 'live') setState({ ...state, ...change(state) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drops the chosen image, pending keys and late answers when the session changes. */
function syncWithSession() {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId && (state.mode === 'live') === Boolean(next)) return;
  ownSessionId = next;
  generation += 1;
  intent = null;
  inFlight = null;
  setState(
    next
      ? {
          mode: 'live',
          selection: null,
          action: { status: 'idle' },
          retryAt: { upload: null, remove: null },
        }
      : { mode: 'demo' },
  );
}

subscribeSession(syncWithSession);
syncWithSession();

function problemOf(error: unknown): AvatarProblem {
  const code = errorCode(error);
  if (code === 'PAYLOAD_TOO_LARGE') return 'too-large';
  if (code === 'UNSUPPORTED_MEDIA_TYPE') return 'unsupported';
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST') return 'invalid';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'AUTHENTICATION_REQUIRED') return 'auth';
  if (isUncertainOutcome(error)) return 'uncertain';
  if (error instanceof EconomyError && error.status === 409) return 'conflict';
  return 'failed';
}

function retryAtOf(error: unknown, problem: AvatarProblem) {
  if (!(error instanceof EconomyError)) return null;
  if (error.retryAfterSeconds !== undefined) return Date.now() + error.retryAfterSeconds * 1000;
  return problem === 'rate-limited' ? Date.now() + DEFAULT_LIMIT_SECONDS * 1000 : null;
}

function waiting(current: LiveAvatar, kind: AvatarKind) {
  const until = current.retryAt[kind];
  return until !== null && Date.now() < until;
}

function fileOf(asset: AvatarAsset): AvatarFile {
  return {
    uri: asset.uri,
    // The server ignores name and part type: it identifies the image by signature.
    name: asset.fileName || 'avatar',
    type: asset.mimeType || 'application/octet-stream',
  };
}

function run(next: Intent): Promise<void> {
  if (state.mode !== 'live' || !ownSessionId) return Promise.resolve();
  const own = ownSessionId;
  const started = generation;
  intent = next;
  update(() => ({ action: { status: 'busy', kind: next.kind } }));
  inFlight = (async () => {
    try {
      if (next.kind === 'upload') {
        const { key, file } = next;
        await sessionBoundRequest(own, (token) => replaceMyAvatar(token, { key, file }));
      } else {
        const { key } = next;
        await sessionBoundRequest(own, (token) => deleteMyAvatar(token, { key }));
      }
      if (started !== generation) return;
      intent = null;
      update((current) => ({
        selection: null,
        action: { status: 'done', kind: next.kind },
        retryAt: { ...current.retryAt, [next.kind]: null },
      }));
      // The avatar changes the profile version (ETag): read it again from the server.
      void loadProfile({ force: true });
    } catch (error) {
      if (started !== generation) return;
      const problem = problemOf(error);
      if (problem !== 'uncertain') intent = null;
      const retryAt = retryAtOf(error, problem);
      update((current) => ({
        action: { status: 'failed', kind: next.kind, problem, retryAt },
        retryAt: { ...current.retryAt, [next.kind]: retryAt ?? current.retryAt[next.kind] },
      }));
      if (problem === 'conflict') void loadProfile({ force: true });
    }
  })().finally(() => {
    if (started === generation) inFlight = null;
  });
  return inFlight;
}

/** Shows a chosen image as a preview, after the local contract check. */
export function selectAvatar(asset: AvatarAsset) {
  syncWithSession();
  if (state.mode !== 'live' || inFlight) return;
  const issue = checkAvatarAsset(asset);
  if (issue) {
    update(() => ({
      selection: null,
      action: { status: 'failed', kind: 'upload', problem: issue, retryAt: null },
    }));
    return;
  }
  update(() => ({ selection: asset, action: { status: 'idle' } }));
}

/**
 * Opens the system photo picker (images only, square crop, no EXIF). The
 * library picker needs no permission prompt; the camera is never used.
 */
export async function pickAvatar(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live' || inFlight) return;
  const started = generation;
  try {
    const result = await launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
      exif: false,
    });
    if (started !== generation || result.canceled || !result.assets?.length) return;
    const [picked] = result.assets;
    selectAvatar({
      uri: picked.uri,
      width: picked.width,
      height: picked.height,
      fileSize: picked.fileSize,
      mimeType: picked.mimeType,
      fileName: picked.fileName,
    });
  } catch {
    if (started !== generation) return;
    update(() => ({
      action: { status: 'failed', kind: 'upload', problem: 'picker', retryAt: null },
    }));
  }
}

/** Drops the preview. If an upload's outcome was unknown, the profile is read again. */
export function cancelAvatarSelection() {
  if (state.mode !== 'live' || inFlight) return;
  const unresolved = intent?.kind === 'upload';
  intent = null;
  update(() => ({ selection: null, action: { status: 'idle' } }));
  if (unresolved) void loadProfile({ force: true });
}

/**
 * Uploads the preview. A double tap joins the request in flight; the same
 * file keeps its key while the outcome is unknown; nothing is sent before
 * Retry-After.
 */
export function confirmAvatar(): Promise<void> {
  syncWithSession();
  if (inFlight) return inFlight;
  if (state.mode !== 'live' || !state.selection || waiting(state, 'upload')) return Promise.resolve();
  const file = fileOf(state.selection);
  const same = intent?.kind === 'upload' && intent.file.uri === file.uri;
  return run(same && intent ? intent : { kind: 'upload', key: createIdempotencyKey(), file });
}

/** Removes the current avatar; the initials take its place. */
export function removeAvatar(): Promise<void> {
  syncWithSession();
  if (state.mode !== 'live') return Promise.resolve();
  // A double tap joins the removal in flight; an upload in flight is never mixed with it.
  if (inFlight)
    return state.action.status === 'busy' && state.action.kind === 'remove'
      ? inFlight
      : Promise.resolve();
  if (waiting(state, 'remove')) return Promise.resolve();
  return run(intent?.kind === 'remove' ? intent : { kind: 'remove', key: createIdempotencyKey() });
}

/** Hides the last result. One in flight is not interrupted. */
export function dismissAvatarResult() {
  if (state.mode !== 'live' || inFlight) return;
  update(() => ({ action: { status: 'idle' } }));
}

export function getAvatarState(): AvatarState {
  return state;
}

export function useAvatar(): AvatarState {
  return useSyncExternalStore(subscribe, getAvatarState, getAvatarState);
}

/** Only for tests. */
export function resetAvatarForTests() {
  ownSessionId = null;
  intent = null;
  inFlight = null;
  generation += 1;
  setState({ mode: 'demo' });
  syncWithSession();
}
