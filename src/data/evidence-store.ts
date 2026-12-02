import { getDocumentAsync } from 'expo-document-picker';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { useSyncExternalStore } from 'react';

import { errorCode, isUncertainOutcome, sessionBoundRequest } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import {
  attachEvidence,
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MAX_FILES,
  EVIDENCE_TYPES,
  type AvatarFile,
} from '@/data/media-api';
import { intakeGeneration, withIntakeToken } from '@/data/privacy-intake-store';
import { currentSession, subscribeSession } from '@/data/session';

/** Who sends: the signed-in player or the verified address of the external channel. */
export type EvidenceChannel = 'player' | 'intake';

export type EvidenceProblem =
  | 'too-large'
  | 'unsupported'
  | 'too-many'
  | 'invalid'
  | 'uncertain'
  | 'rate-limited'
  | 'conflict'
  | 'not-found'
  | 'auth'
  | 'picker'
  | 'failed';

export type EvidenceSelection = { file: AvatarFile; bytes: number | null };
export type EvidenceItem = { id: string; name: string; type: string; bytes: number };
export type EvidenceAction =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'failed'; problem: EvidenceProblem; retryAt: number | null };

export type EvidenceState = {
  /** Documents attached in this session; the server keeps the real count (five at most). */
  items: EvidenceItem[];
  selection: EvidenceSelection | null;
  action: EvidenceAction;
};

const DEFAULT_LIMIT_SECONDS = 5;
const idle: EvidenceState = { items: [], selection: null, action: { status: 'idle' } };

type Entry = {
  scope: string;
  state: EvidenceState;
  intent: { key: string; uri: string } | null;
  running: boolean;
  generation: number;
};

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let epoch = 0;

function notify() {
  epoch += 1;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function scopeOf(channel: EvidenceChannel): string | null {
  if (channel === 'intake') return `intake:${intakeGeneration()}`;
  const sessionId = currentSession()?.backend?.sessionId;
  return sessionId ? `player:${sessionId}` : null;
}

/** Entries of another session or of a channel that was left are dropped, not reused. */
function entryOf(channel: EvidenceChannel, requestId: string): Entry | null {
  const scope = scopeOf(channel);
  if (!scope) return null;
  const key = `${channel}:${requestId}`;
  const found = entries.get(key);
  if (found && found.scope === scope) return found;
  const created: Entry = {
    scope,
    state: idle,
    intent: null,
    running: false,
    generation: (found?.generation ?? 0) + 1,
  };
  entries.set(key, created);
  return created;
}

function patch(entry: Entry, change: Partial<EvidenceState>) {
  entry.state = { ...entry.state, ...change };
  notify();
}

subscribeSession(() => {
  const sessionId = currentSession()?.backend?.sessionId;
  for (const [key, entry] of entries) {
    if (key.startsWith('player:') && entry.scope !== `player:${sessionId}`) entries.delete(key);
  }
  notify();
});

function problemOf(error: unknown): EvidenceProblem {
  const code = errorCode(error);
  if (code === 'PAYLOAD_TOO_LARGE') return 'too-large';
  if (code === 'UNSUPPORTED_MEDIA_TYPE') return 'unsupported';
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST') return 'invalid';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  if (code === 'RESOURCE_NOT_FOUND') return 'not-found';
  if (code === 'AUTHENTICATION_REQUIRED') return 'auth';
  if (isUncertainOutcome(error)) return 'uncertain';
  if (error instanceof EconomyError && error.status === 409) return 'conflict';
  return 'failed';
}

function retryAtOf(error: unknown, problem: EvidenceProblem): number | null {
  if (!(error instanceof EconomyError)) return null;
  if (error.retryAfterSeconds !== undefined) return Date.now() + error.retryAfterSeconds * 1000;
  return problem === 'rate-limited' ? Date.now() + DEFAULT_LIMIT_SECONDS * 1000 : null;
}

function fileOf(asset: {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  name?: string | null;
}): AvatarFile {
  return {
    uri: asset.uri,
    name: asset.name || asset.fileName || 'documento',
    type: asset.mimeType || 'application/octet-stream',
  };
}

function choose(entry: Entry, file: AvatarFile, bytes: number | null) {
  const type = file.type.toLowerCase();
  const known = (EVIDENCE_TYPES as readonly string[]).includes(type);
  entry.intent = null;
  if (type !== 'application/octet-stream' && !known)
    return patch(entry, {
      selection: null,
      action: { status: 'failed', problem: 'unsupported', retryAt: null },
    });
  if (bytes !== null && bytes > EVIDENCE_MAX_BYTES)
    return patch(entry, {
      selection: null,
      action: { status: 'failed', problem: 'too-large', retryAt: null },
    });
  patch(entry, { selection: { file, bytes }, action: { status: 'idle' } });
}

/** Opens the gallery or the document picker and keeps the choice in memory until it is sent. */
export async function pickEvidence(
  channel: EvidenceChannel,
  requestId: string,
  source: 'image' | 'pdf',
): Promise<void> {
  const entry = entryOf(channel, requestId);
  if (!entry || entry.running) return;
  if (entry.state.items.length >= EVIDENCE_MAX_FILES)
    return patch(entry, {
      action: { status: 'failed', problem: 'too-many', retryAt: null },
    });
  const mine = entry.generation;
  try {
    if (source === 'image') {
      const result = await launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        allowsMultipleSelection: false,
        exif: false,
      });
      if (mine !== entry.generation || result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      return choose(entry, fileOf(asset), asset.fileSize ?? null);
    }
    const result = await getDocumentAsync({
      type: 'application/pdf',
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (mine !== entry.generation || result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    choose(
      entry,
      fileOf({ ...asset, mimeType: asset.mimeType ?? 'application/pdf' }),
      asset.size ?? null,
    );
  } catch {
    if (mine === entry.generation)
      patch(entry, { action: { status: 'failed', problem: 'picker', retryAt: null } });
  }
}

export function discardEvidenceSelection(channel: EvidenceChannel, requestId: string) {
  const entry = entryOf(channel, requestId);
  if (!entry || entry.running) return;
  entry.intent = null;
  patch(entry, { selection: null, action: { status: 'idle' } });
}

export const evidenceWaitSeconds = (retryAt: number | null) =>
  retryAt !== null && Date.now() < retryAt ? Math.ceil((retryAt - Date.now()) / 1000) : undefined;

/**
 * Sends the chosen file. One key per file: after an uncertain outcome the
 * same key and file go again, never a new key. The credential is the player's
 * session or the intake token according to `channel`, never both.
 */
export async function uploadEvidence(channel: EvidenceChannel, requestId: string): Promise<void> {
  const entry = entryOf(channel, requestId);
  if (!entry || entry.running || !entry.state.selection) return;
  const { action } = entry.state;
  if (action.status === 'failed' && evidenceWaitSeconds(action.retryAt) !== undefined) return;
  const { file, bytes } = entry.state.selection;
  if (!entry.intent || entry.intent.uri !== file.uri)
    entry.intent = { key: createIdempotencyKey(), uri: file.uri };
  const intent = entry.intent;
  const mine = entry.generation;
  entry.running = true;
  patch(entry, { action: { status: 'busy' } });
  try {
    const send = (token: string) => attachEvidence(token, { requestId, key: intent.key, file });
    const sessionId = currentSession()?.backend?.sessionId;
    const result =
      channel === 'intake'
        ? await withIntakeToken(send)
        : await sessionBoundRequest(sessionId ?? '', send);
    if (mine !== entry.generation) return;
    entry.intent = null;
    patch(entry, {
      items: [
        ...entry.state.items,
        {
          id: result.media.id,
          name: file.name,
          type: result.media.tipoContenido,
          bytes: result.media.bytes || bytes || 0,
        },
      ],
      selection: null,
      action: { status: 'idle' },
    });
  } catch (error) {
    if (mine !== entry.generation || (error instanceof EconomyError && error.code === 'ABORTED'))
      return;
    const problem = problemOf(error);
    if (problem !== 'uncertain' && problem !== 'rate-limited') entry.intent = null;
    patch(entry, {
      action: { status: 'failed', problem, retryAt: retryAtOf(error, problem) },
    });
  } finally {
    entry.running = false;
  }
}

export function useEvidence(channel: EvidenceChannel, requestId: string): EvidenceState {
  useSyncExternalStore(
    subscribe,
    () => epoch,
    () => epoch,
  );
  return entryOf(channel, requestId)?.state ?? idle;
}

export function resetEvidenceForTests() {
  entries.clear();
  notify();
}
