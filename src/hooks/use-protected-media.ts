import { useEffect, useState } from 'react';

import { sessionBoundRequest } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import { getProtectedMedia } from '@/data/media-api';
import { useSession } from '@/data/session';

const DEFAULT_LIMIT_SECONDS = 5;

export type ProtectedMediaState =
  /** No media id or no server session: show the fallback. */
  | { status: 'empty' }
  | { status: 'loading' }
  | { status: 'ready'; uri: string }
  /** `not-found` is final (not authorized or missing); the others may be retried. */
  | { status: 'error'; problem: 'not-found' | 'rate-limited' | 'failed'; retryAt: number | null };

type Result = { request: string; state: ProtectedMediaState };

/**
 * Reads an authorized image with the Bearer of the current session. The
 * bytes stay in component memory as a `data:` URI: no URL is stored, nothing
 * is written to disk, and a change of media, account or session aborts the
 * request and discards a late answer. Retries are manual and wait for Retry-After.
 */
export function useProtectedMedia(mediaId: string | null): {
  state: ProtectedMediaState;
  retry: () => void;
} {
  const sessionId = useSession()?.backend?.sessionId ?? null;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const request = mediaId && sessionId ? `${sessionId}|${mediaId}|${attempt}` : null;

  useEffect(() => {
    if (!mediaId || !sessionId || !request) return;
    const controller = new AbortController();
    sessionBoundRequest(sessionId, (token) => getProtectedMedia(token, mediaId, controller.signal))
      .then((media) => {
        if (controller.signal.aborted) return;
        setResult({ request, state: { status: 'ready', uri: media.uri } });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const failure = error instanceof EconomyError ? error : null;
        const problem =
          failure?.code === 'RESOURCE_NOT_FOUND'
            ? 'not-found'
            : failure?.code === 'RATE_LIMITED'
              ? 'rate-limited'
              : 'failed';
        const seconds =
          failure?.retryAfterSeconds ?? (problem === 'rate-limited' ? DEFAULT_LIMIT_SECONDS : null);
        setResult({
          request,
          state: {
            status: 'error',
            problem,
            retryAt: seconds === null ? null : Date.now() + seconds * 1000,
          },
        });
      });
    return () => controller.abort();
  }, [mediaId, sessionId, request]);

  // A result of another media, session or attempt is never shown.
  const state: ProtectedMediaState = !request
    ? { status: 'empty' }
    : result?.request === request
      ? result.state
      : { status: 'loading' };

  function retry() {
    if (state.status !== 'error' || state.problem === 'not-found') return;
    if (state.retryAt !== null && Date.now() < state.retryAt) return;
    setAttempt((value) => value + 1);
  }

  return { state, retry };
}
