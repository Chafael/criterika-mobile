import { useSyncExternalStore } from 'react';
import { Directory, File, Paths } from 'expo-file-system';

import { errorCode, sessionBoundRequest } from '@/data/account-security-api';
import { apiRequest, EconomyError, instant, isRecord } from '@/data/economy-api';
import { IdentityCancelledError, withRecentIdentity } from '@/data/identity-confirmation';
import { currentSession, subscribeSession } from '@/data/session';

/** The report is built from the whole account, so it gets longer than a normal read. */
const EXPORT_TIMEOUT_MS = 60000;
const DEFAULT_LIMIT_SECONDS = 60;
const FILE_PREFIX = 'criterika-datos-';
const FILE_NAME = /^criterika-datos-\d{4}-\d{2}-\d{2}\.json$/;

export type ExportProblem =
  | 'cancelled'
  | 'rate-limited'
  | 'unavailable'
  | 'session'
  | 'invalid-response'
  | 'storage'
  | 'failed';

export type PersonalExportState =
  | { status: 'idle' }
  | { status: 'requesting' }
  | { status: 'failed'; problem: ExportProblem; retryAt: number | null }
  | { status: 'ready'; fileName: string; uri: string; bytes: number; generatedAt: string };

export type DownloadedExport = { text: string; fileName: string; generatedAt: string };

/**
 * GET /me/privacy/export. The server decides whether the identity was
 * confirmed in the last five minutes (403 REAUTHENTICATION_REQUIRED). The
 * answer is a direct JSON download: nothing is parsed into app models, only
 * the format marker and the instant are checked before it is saved as is.
 */
export async function downloadMyExport(token: string): Promise<DownloadedExport> {
  const { value, headers } = await apiRequest('/me/privacy/export', token, {
    asText: true,
    timeoutMs: EXPORT_TIMEOUT_MS,
  });
  if (typeof value !== 'string') throw new EconomyError('UNEXPECTED_RESPONSE');
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  if (!isRecord(parsed) || parsed.versionFormato !== '1.0')
    throw new EconomyError('UNEXPECTED_RESPONSE');
  const generatedAt = instant(parsed.generadoEn);
  const announced = /filename="([^"]+)"/.exec(headers.get('Content-Disposition') ?? '')?.[1];
  const fileName =
    announced && FILE_NAME.test(announced)
      ? announced
      : `${FILE_PREFIX}${generatedAt.slice(0, 10)}.json`;
  return { text: value, fileName, generatedAt };
}

let state: PersonalExportState = { status: 'idle' };
let ownSessionId: string | null = null;
let generation = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setState(next: PersonalExportState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPersonalExport(): PersonalExportState {
  return state;
}

export function usePersonalExport(): PersonalExportState {
  return useSyncExternalStore(subscribe, getPersonalExport, getPersonalExport);
}

function exportDirectory() {
  return new Directory(Paths.cache, 'criterika-exportacion');
}

/** Removes every copy this feature left in the private cache. Never throws. */
function wipeFiles() {
  try {
    const directory = exportDirectory();
    if (directory.exists) directory.delete();
  } catch {
    // The cache is the system's to clean; the next request tries again.
  }
}

function problemOf(error: unknown): { problem: ExportProblem; wait: number } {
  if (error instanceof IdentityCancelledError) return { problem: 'cancelled', wait: 0 };
  const code = errorCode(error);
  if (code === 'AUTHENTICATION_REQUIRED') return { problem: 'session', wait: 0 };
  if (code === 'RATE_LIMITED') {
    const wait = error instanceof EconomyError ? (error.retryAfterSeconds ?? 0) : 0;
    return { problem: 'rate-limited', wait: wait || DEFAULT_LIMIT_SECONDS };
  }
  if (code === 'UNEXPECTED_RESPONSE') return { problem: 'invalid-response', wait: 0 };
  if (error instanceof EconomyError && (error.status === undefined || error.status >= 500)) {
    const wait = error.retryAfterSeconds ?? 0;
    return { problem: 'unavailable', wait };
  }
  return { problem: 'failed', wait: 0 };
}

/**
 * Requests the report of the signed-in account and keeps it in a private
 * copy of the app cache until it is shared or dismissed. A second press joins
 * the request in flight; an answer that arrives after the session changed or
 * the result was dismissed is dropped without writing anything.
 */
export function requestPersonalExport(): Promise<void> {
  if (inFlight) return inFlight;
  const own = currentSession()?.backend?.sessionId ?? null;
  if (!own || state.status === 'requesting') return Promise.resolve();
  if (state.status === 'failed' && state.retryAt !== null && Date.now() < state.retryAt)
    return Promise.resolve();
  wipeFiles();
  const mine = ++generation;
  ownSessionId = own;
  setState({ status: 'requesting' });
  const task: Promise<void> = (async () => {
    try {
      const downloaded = await withRecentIdentity(own, () =>
        sessionBoundRequest(own, (token) => downloadMyExport(token)),
      );
      if (mine !== generation) return;
      let saved: { uri: string; bytes: number };
      try {
        exportDirectory().create({ idempotent: true, intermediates: true });
        const file = new File(exportDirectory(), downloaded.fileName);
        file.create({ overwrite: true });
        file.write(downloaded.text);
        saved = { uri: file.uri, bytes: file.size };
      } catch {
        wipeFiles();
        if (mine === generation) setState({ status: 'failed', problem: 'storage', retryAt: null });
        return;
      }
      if (mine !== generation) {
        wipeFiles();
        return;
      }
      setState({
        status: 'ready',
        fileName: downloaded.fileName,
        generatedAt: downloaded.generatedAt,
        ...saved,
      });
    } catch (error) {
      if (mine !== generation) return;
      const { problem, wait } = problemOf(error);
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

/** Forgets the result and deletes the private copy. A request still on its way is ignored. */
export function dismissPersonalExport() {
  generation += 1;
  inFlight = null;
  wipeFiles();
  setState({ status: 'idle' });
}

/** A copy never outlives its session: sign-out, account change or expiry delete it. */
subscribeSession(() => {
  const next = currentSession()?.backend?.sessionId ?? null;
  if (next === ownSessionId) return;
  ownSessionId = next;
  if (state.status !== 'idle') dismissPersonalExport();
});

/** Only for tests. */
export function resetPersonalExportForTests() {
  ownSessionId = currentSession()?.backend?.sessionId ?? null;
  dismissPersonalExport();
}
