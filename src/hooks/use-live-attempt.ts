import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { EconomyError } from '@/data/economy-api';
import { refreshEconomy } from '@/data/economy-store';
import {
  abandonAttempt,
  answerAttempt,
  getAttempt,
  getCurrentAttempt,
  getExecution,
  getLatestAttempt,
  heartbeat,
  startAttempt,
  type GameAnswer,
  type GameAnswerResult,
  type GameAttempt,
  type GameExecution,
} from '@/data/game-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { getLevelPreview, type LivePreview } from '@/data/learning-path-api';
import { currentSession, subscribeSession } from '@/data/session';

type Intent =
  | { kind: 'start'; key: string; zone: string; levelId: string }
  | { kind: 'answer'; key: string; attemptId: string; executionId: string; answer: GameAnswer }
  | { kind: 'abandon'; key: string; attemptId: string };
type Pending = { sessionId: string; levelId: string; intent: Intent; retryAt: number };
let unresolved: Pending | null = null;
const writes = new Map<string, Promise<void>>();

subscribeSession(() => {
  if (unresolved && currentSession()?.backend?.sessionId !== unresolved.sessionId)
    unresolved = null;
});

function keepIntent(error: unknown) {
  return (
    !(error instanceof EconomyError) ||
    error.status === undefined ||
    error.status >= 500 ||
    error.status === 401 ||
    error.status === 429 ||
    error.code === 'REQUEST_IN_PROGRESS'
  );
}

export function useLiveAttempt(levelId: string, sessionId: string) {
  const [preview, setPreview] = useState<LivePreview | null>(null);
  const [attempt, setAttempt] = useState<GameAttempt | null>(null);
  const [other, setOther] = useState<GameAttempt | null>(null);
  const [latest, setLatest] = useState<GameAttempt | null>(null);
  const [board, setBoard] = useState<GameExecution | null>(null);
  const [feedback, setFeedback] = useState<GameAnswerResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(
    () => unresolved?.sessionId === sessionId && unresolved.levelId === levelId,
  );
  const [busy, setBusy] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [noLives, setNoLives] = useState(false);
  const [retryAt, setRetryAt] = useState<number>();
  const cooldown = useRef(0);
  const focused = useRef(false);
  const running = useRef<Promise<void> | null>(null);
  const active = useRef<GameAttempt | null>(null);
  const foreground = useRef(true);
  const needsSync = useRef(false);
  const isCurrent = useCallback(
    () => focused.current && currentSession()?.backend?.sessionId === sessionId,
    [sessionId],
  );

  const applyAttempt = useCallback(
    async (next: GameAttempt) => {
      if (!isCurrent()) return;
      const executionChanged = active.current?.executionId !== next.executionId;
      active.current = next;
      setAttempt(next);
      setOther(null);
      if (next.status !== 'EN_CURSO') {
        setBoard(null);
        setError(null);
        void refreshEconomy({ force: true });
        return;
      }
      if (executionChanged) setBoard(null);
      const execution = await getExecution(sessionId, next);
      if (isCurrent()) {
        setBoard(execution);
        setError(null);
      }
    },
    [isCurrent, sessionId],
  );

  const run = useCallback(
    (work: () => Promise<void>) => {
      if (running.current || !isCurrent() || Date.now() < cooldown.current) return;
      setBusy(true);
      const promise = Promise.resolve()
        .then(work)
        .catch((failure: unknown) => {
          if (!isCurrent()) return;
          const seconds = failure instanceof EconomyError ? failure.retryAfterSeconds : undefined;
          cooldown.current = seconds ? Date.now() + seconds * 1_000 : 0;
          setRetryAt(cooldown.current || undefined);
          setError(failure);
        })
        .finally(() => {
          running.current = null;
          if (isCurrent()) setBusy(false);
        });
      running.current = promise;
      return promise;
    },
    [isCurrent],
  );

  const reconcile = useCallback(
    async (previous: GameAttempt) => {
      const before = await getAttempt(sessionId, previous.id);
      if (!isCurrent()) return;
      if (before.status !== 'EN_CURSO') {
        setFeedback(null);
        await applyAttempt(before);
        return;
      }
      const status = await heartbeat(sessionId, before.id);
      if (!isCurrent()) return;
      const next = status === 'EN_CURSO' ? before : await getAttempt(sessionId, before.id);
      if (next.executionId !== previous.executionId) setFeedback(null);
      await applyAttempt(next);
    },
    [applyAttempt, isCurrent, sessionId],
  );

  const load = useCallback(
    () =>
      run(async () => {
        await writes.get(sessionId);
        if (!isCurrent()) return;
        const saved = unresolved?.sessionId === sessionId ? unresolved : null;
        setPending(saved?.levelId === levelId);
        const [info, current] = await Promise.all([
          getLevelPreview(sessionId, levelId),
          getCurrentAttempt(sessionId),
        ]);
        if (!isCurrent()) return;
        setPreview(info);
        if (current?.levelId === levelId) {
          await reconcile(current);
        } else if (active.current?.status === 'EN_CURSO') {
          await reconcile(active.current);
        } else if (!active.current) {
          setOther(current);
          const previous = await getLatestAttempt(sessionId, levelId);
          if (isCurrent()) setLatest(previous?.status === 'EN_CURSO' ? null : previous);
        }
        if (isCurrent()) {
          needsSync.current = false;
          setInitialized(true);
          setError(null);
        }
      }),
    [isCurrent, levelId, reconcile, run, sessionId],
  );

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      const state = AppState.currentState;
      foreground.current = state !== 'background' && state !== 'inactive';
      const refresh = async () => {
        await running.current;
        if (!isCurrent() || !foreground.current) return;
        await load();
      };
      void refresh();
      const timer = setInterval(() => {
        const last = active.current;
        if (!foreground.current || last?.status !== 'EN_CURSO') return;
        void run(async () => {
          try {
            if (needsSync.current) {
              await reconcile(last);
              needsSync.current = false;
              return;
            }
            const status = await heartbeat(sessionId, last.id);
            if (status !== 'EN_CURSO' && isCurrent()) {
              setFeedback(null);
              await applyAttempt(await getAttempt(sessionId, last.id));
            }
          } catch (failure) {
            needsSync.current = true;
            throw failure;
          }
        });
      }, 15_000);
      const subscription = AppState.addEventListener('change', (state) => {
        foreground.current = state === 'active';
        if (foreground.current) {
          needsSync.current = true;
          void refresh();
        }
      });
      return () => {
        focused.current = false;
        clearInterval(timer);
        subscription.remove();
      };
    }, [applyAttempt, isCurrent, load, reconcile, run, sessionId]),
  );

  const send = (create: () => Intent) => {
    if (writes.has(sessionId) || !foreground.current || needsSync.current) return;
    const request = run(async () => {
      const saved = unresolved?.sessionId === sessionId ? unresolved : null;
      if (saved && saved.levelId !== levelId) throw new EconomyError('OTHER_INTENT');
      if (saved && saved.retryAt > Date.now())
        throw new EconomyError('RATE_LIMITED', 429, Math.ceil((saved.retryAt - Date.now()) / 1000));
      const intent = saved?.intent ?? create();
      if (!saved && intent.kind === 'start') {
        const current = await getCurrentAttempt(sessionId);
        if (!isCurrent() || !foreground.current) return;
        if (current) {
          if (current.levelId === levelId) await applyAttempt(current);
          else setOther(current);
          return;
        }
      }
      const transaction: Pending = { sessionId, levelId, intent, retryAt: 0 };
      unresolved = transaction;
      setPending(true);
      setFeedback(null);
      let next: GameAttempt;
      let evaluation: GameAnswerResult | null = null;
      try {
        switch (intent.kind) {
          case 'start':
            next = await startAttempt(sessionId, intent.levelId, intent.key, intent.zone);
            break;
          case 'abandon':
            next = await abandonAttempt(sessionId, intent.attemptId, intent.key);
            break;
          case 'answer':
            evaluation = await answerAttempt(
              sessionId,
              intent.attemptId,
              intent.executionId,
              intent.key,
              intent.answer,
            );
            next = evaluation.attempt;
            break;
        }
      } catch (failure) {
        if (unresolved === transaction) {
          if (!keepIntent(failure)) unresolved = null;
          else if (failure instanceof EconomyError && failure.retryAfterSeconds)
            transaction.retryAt = Date.now() + failure.retryAfterSeconds * 1_000;
        }
        if (!isCurrent()) return;
        setPending(unresolved === transaction);
        if (failure instanceof EconomyError) {
          if (failure.code === 'NO_LIVES') {
            setNoLives(true);
            active.current = null;
            setAttempt(null);
            return;
          }
          if (failure.code === 'ACTIVE_ATTEMPT_EXISTS') {
            const current = await getCurrentAttempt(sessionId);
            if (!isCurrent()) return;
            if (current?.levelId === levelId) await applyAttempt(current);
            else setOther(current);
            return;
          }
          if (
            intent.kind !== 'start' &&
            ['ATTEMPT_FINISHED', 'EXECUTION_NOT_CURRENT', 'ANSWER_ALREADY_CONFIRMED'].includes(
              failure.code,
            )
          ) {
            await applyAttempt(await getAttempt(sessionId, intent.attemptId));
            return;
          }
        }
        throw failure;
      }
      if (unresolved === transaction) unresolved = null;
      if (!isCurrent()) return;
      setPending(false);
      setNoLives(false);
      setInitialized(true);
      const confirmed = saved ? await getAttempt(sessionId, next.id) : next;
      if (isCurrent()) setFeedback(confirmed.executionId === next.executionId ? evaluation : null);
      await applyAttempt(confirmed);
      if (intent.kind === 'start') void refreshEconomy({ force: true });
    });
    if (!request) return;
    writes.set(sessionId, request);
    void request.finally(() => {
      if (writes.get(sessionId) === request) writes.delete(sessionId);
    });
    return request;
  };

  const start = () =>
    send(() => ({
      kind: 'start',
      key: createIdempotencyKey(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      levelId,
    }));
  const answer = (value: GameAnswer) => {
    if (!attempt || !board || board.id !== attempt.executionId) return;
    void send(() => ({
      kind: 'answer',
      key: createIdempotencyKey(),
      attemptId: attempt.id,
      executionId: board.id,
      answer: value,
    }));
  };
  const abandon = () => {
    if (attempt?.status === 'EN_CURSO')
      return send(() => ({ kind: 'abandon', key: createIdempotencyKey(), attemptId: attempt.id }));
  };
  const retry = () => {
    if (needsSync.current) {
      const last = active.current;
      if (last?.status === 'EN_CURSO')
        return run(async () => {
          await reconcile(last);
          needsSync.current = false;
        });
      needsSync.current = false;
    }
    const saved = unresolved;
    if (saved?.sessionId === sessionId && saved.levelId === levelId)
      return send(() => saved.intent);
    if (attempt?.status === 'EN_CURSO') return run(() => reconcile(attempt));
    return load();
  };
  return {
    preview,
    attempt,
    latest,
    other,
    board,
    feedback,
    busy,
    initialized,
    pending,
    error,
    retryAt,
    noLives,
    start,
    answer,
    abandon,
    retry,
    clearFeedback: () => setFeedback(null),
    showLatest: () => {
      if (latest) void run(async () => applyAttempt(await getAttempt(sessionId, latest.id)));
    },
  };
}
