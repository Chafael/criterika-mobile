import { useEffect, useRef, useState } from 'react';

import { retryWaitSeconds as authRetryWait, useRetryWait } from '@/components/auth/retry-wait';
import {
  changePassword,
  errorCode,
  isUncertainOutcome,
  sessionBoundRequest,
} from '@/data/account-security-api';
import { isStrongPassword } from '@/data/access-rules';
import { EconomyError } from '@/data/economy-api';
import { createIdempotencyKey } from '@/data/idempotency-key';
import { currentSession, leaveAfterPasswordChange } from '@/data/session';

export type PasswordProblem = 'current-empty' | 'weak' | 'same' | 'mismatch';
export type PasswordServerProblem =
  | 'invalid-current'
  | 'rejected'
  | 'rate-limited'
  | 'restricted'
  | 'session'
  | 'failed';

/** First problem the form has right now. Pure: it never sends anything. */
export function localPasswordProblem(
  current: string,
  next: string,
  confirmation: string,
): PasswordProblem | null {
  if (!current) return 'current-empty';
  if (!isStrongPassword(next)) return 'weak';
  if (next === current) return 'same';
  if (next !== confirmation) return 'mismatch';
  return null;
}

function retryWait(error: unknown): number {
  if (error instanceof EconomyError) {
    if (error.retryAfterSeconds) return error.retryAfterSeconds;
    return error.code === 'RATE_LIMITED' ? 60 : 0;
  }
  return authRetryWait(error);
}

function serverProblem(error: unknown): PasswordServerProblem {
  switch (errorCode(error)) {
    case 'INVALID_CREDENTIALS':
      return 'invalid-current';
    case 'VALIDATION_FAILED':
      return 'rejected';
    case 'RATE_LIMITED':
      return 'rate-limited';
    case 'ACCOUNT_RESTRICTED':
    case 'OPERATION_FORBIDDEN':
      return 'restricted';
    case 'AUTHENTICATION_REQUIRED':
      return 'session';
    default:
      return 'failed';
  }
}

type Intent = { key: string; currentPassword: string; newPassword: string };

/**
 * Authenticated password change (PUT /me/password). Passwords live only in
 * this screen's memory: never persisted, logged or put in a URL. The intent
 * (key and body) is bound to the session that opened the screen.
 *
 * - A local problem is shown under its field and sends nothing; it follows
 *   the fields, so the person fixes it without leaving or starting over.
 * - Success revokes every session on the server: the local session is cleared
 *   and the sign-in screen opens.
 * - An unknown outcome locks the form: per contract the person signs in
 *   again (new or old password) or recovers it by email. No new intent is
 *   created and the change is not reported as failed.
 */
export function usePasswordChange() {
  const [sessionId] = useState(() => currentSession()?.backend?.sessionId ?? null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState<PasswordServerProblem | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const wait = useRetryWait();
  const inFlight = useRef(false);
  const intent = useRef<Intent | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      intent.current = null;
    };
  }, []);

  const problem = localPasswordProblem(current, next, confirmation);
  const locked = busy || uncertain || leaving;

  const edit = (setter: (value: string) => void) => (value: string) => {
    if (inFlight.current || uncertain) return;
    if (server === 'invalid-current' || server === 'rejected' || server === 'failed') setServer(null);
    setter(value);
  };

  const submit = async () => {
    if (!sessionId || inFlight.current || uncertain || wait.active()) return;
    if (problem) {
      setAttempted(true);
      return;
    }
    if (
      intent.current?.currentPassword !== current ||
      intent.current?.newPassword !== next
    ) {
      intent.current = { key: createIdempotencyKey(), currentPassword: current, newPassword: next };
    }
    const change = intent.current;
    inFlight.current = true;
    setBusy(true);
    setServer(null);
    try {
      await sessionBoundRequest(sessionId, (token) => changePassword(token, change));
      intent.current = null;
      await leaveAfterPasswordChange(sessionId, 'password-changed');
    } catch (error) {
      // A late answer for a session that already ended belongs to nobody.
      if (!mounted.current || currentSession()?.backend?.sessionId !== sessionId) return;
      if (errorCode(error) === 'STATE_CONFLICT') {
        intent.current = null;
        await leaveAfterPasswordChange(sessionId, 'password-conflict');
        return;
      }
      if (isUncertainOutcome(error)) {
        setUncertain(true);
        return;
      }
      const kind = serverProblem(error);
      // A renewal that could not finish keeps the intent: nothing reached the server.
      if (kind !== 'session') intent.current = null;
      const seconds = retryWait(error);
      if (seconds) wait.start(seconds);
      setServer(kind);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const signInAgain = async () => {
    if (!sessionId || leaving) return;
    setLeaving(true);
    intent.current = null;
    await leaveAfterPasswordChange(sessionId, 'password-unconfirmed');
  };

  return {
    fields: { current, next, confirmation },
    setCurrent: edit(setCurrent),
    setNext: edit(setNext),
    setConfirmation: edit(setConfirmation),
    problem: attempted ? problem : null,
    server,
    busy,
    locked,
    uncertain,
    leaving,
    waitSeconds: wait.left,
    submit,
    signInAgain,
  };
}
