import { useSyncExternalStore } from 'react';

import {
  clearPlayerSession,
  loginPlayer,
  logoutPlayer,
  refreshPlayerSession,
  savePlayerSession,
} from '@/data/player-auth';
import {
  createRegistrationKey,
  authRequest,
  registrationEnabled,
  RegistrationError,
  resendRegistration,
  startRegistration,
  verifyRegistration,
  type RegistrationAcceptance,
  type RegistrationChallenge,
  type RegistrationSession,
} from '@/data/registration-api';
import { mockAccounts, mockExpiredCode, type MockAccount } from '@/mocks/session';

export type Session = {
  email: string;
  firstName: string;
  backend?: RegistrationSession;
};

export type SignInResult =
  | { status: 'code-sent'; email: string }
  | { status: 'invalid-credentials' }
  | { status: 'blocked' }
  | { status: 'signed-in' };

export type VerifyCodeResult =
  { status: 'verified' } | { status: 'expired' } | { status: 'no-pending' };

export type RegisterInput = {
  firstName: string;
  lastName: string;
  birthDate: Date;
  email: string;
  password: string;
};

export type RegisterResult = { status: 'code-sent'; email: string };

/**
 * Session state for the whole app. Screens read it with `useSession()` and
 * change it through the async functions below, which use the mocks in
 * `src/mocks/session.ts` for now. Replace their bodies with the backend
 * calls without touching the screens.
 */
let accounts: MockAccount[] = [...mockAccounts];
let session: Session | null = null;
let restoration: 'loading' | 'ready' | 'error' = registrationEnabled ? 'loading' : 'ready';
let restoreTask: Promise<void> | null = null;
let signingOut = false;
let generation = 0;
let loginIntent: { email: string; password: string; key: string } | null = null;
/** Account waiting for its access code (after sign in or sign up). */
let pending:
  | { kind: 'demo'; account: MockAccount }
  | { kind: 'registration'; challenge: RegistrationChallenge }
  | null = null;
/** Email that asked for a password reset. */
let resetEmail: string | null = null;

const listeners = new Set<() => void>();

function setSession(next: Session | null) {
  session = next;
  if (next) signInNotice = null;
  listeners.forEach((listener) => listener());
}

export function useSessionRestoration() {
  return useSyncExternalStore(
    subscribe,
    () => restoration,
    () => restoration,
  );
}

export function restoreSession() {
  if (!registrationEnabled) return Promise.resolve();
  if (signingOut) return Promise.resolve();
  if (restoreTask) return restoreTask;
  const current = generation;
  restoration = 'loading';
  listeners.forEach((listener) => listener());
  restoreTask = (async () => {
    try {
      const backend = await refreshPlayerSession();
      if (current !== generation) return;
      setSession(
        backend
          ? { email: backend.usuario.correo, firstName: backend.usuario.nombre, backend }
          : null,
      );
      restoration = 'ready';
    } catch (error) {
      if (current !== generation) return;
      if (
        error instanceof RegistrationError &&
        [
          'AUTHENTICATION_REQUIRED',
          'REFRESH_REUSED',
          'OPERATION_FORBIDDEN',
          'STATE_CONFLICT',
          'REFRESH_RECOVERY_EXPIRED',
        ].includes(error.code)
      ) {
        setSession(null);
        restoration = 'ready';
      } else {
        restoration = 'error';
      }
    } finally {
      listeners.forEach((listener) => listener());
    }
  })().finally(() => {
    restoreTask = null;
  });
  return restoreTask;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSession() {
  return session;
}

/** Allows shared stores to observe sign-in, token renewal, and sign-out. */
export function subscribeSession(listener: () => void) {
  return subscribe(listener);
}

export function currentSession(): Session | null {
  return getSession();
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function findAccount(email: string) {
  const normalized = normalizeEmail(email);
  return accounts.find((account) => account.email === normalized);
}

/** Current session, or null while signed out. Re-renders on sign in and sign out. */
export function useSession(): Session | null {
  return useSyncExternalStore(subscribeSession, currentSession, currentSession);
}

/** Checks the credentials and, when valid, sends an access code to the email. */
export async function signIn(email: string, password: string): Promise<SignInResult> {
  if (registrationEnabled) {
    const normalized = normalizeEmail(email);
    if (!loginIntent || loginIntent.email !== normalized || loginIntent.password !== password) {
      loginIntent = { email: normalized, password, key: createRegistrationKey() };
    }
    const current = loginIntent;
    try {
      const backend = await loginPlayer(normalized, password, current.key);
      await savePlayerSession(backend);
      loginIntent = null;
      pending = null;
      setSession({ email: backend.usuario.correo, firstName: backend.usuario.nombre, backend });
      return { status: 'signed-in' };
    } catch (error) {
      if (error instanceof RegistrationError && !error.retryable) loginIntent = null;
      if (error instanceof RegistrationError && error.code === 'INVALID_CREDENTIALS') {
        return { status: 'invalid-credentials' };
      }
      throw error;
    }
  }
  const account = findAccount(email);
  if (account?.status === 'blocked') {
    return { status: 'blocked' };
  }
  if (!account || account.password !== password) {
    return { status: 'invalid-credentials' };
  }
  pending = { kind: 'demo', account };
  return { status: 'code-sent', email: account.email };
}

/** Creates the account and sends an access code to verify the email. */
export async function register(
  input: RegisterInput,
  acceptance?: RegistrationAcceptance,
  key?: string,
): Promise<RegisterResult> {
  if (registrationEnabled) {
    if (!acceptance) throw new RegistrationError('VALIDATION_FAILED');
    const challenge = await startRegistration(input, acceptance, key ?? createRegistrationKey());
    pending = { kind: 'registration', challenge };
    return { status: 'code-sent', email: normalizeEmail(input.email) };
  }

  const account: MockAccount = {
    email: normalizeEmail(input.email),
    password: input.password,
    firstName: input.firstName.trim(),
    status: 'active',
  };
  accounts = [...accounts.filter((item) => item.email !== account.email), account];
  pending = { kind: 'demo', account };
  return { status: 'code-sent', email: account.email };
}

/** Verifies the access code. On success the session starts. */
export async function verifyAccessCode(code: string, key?: string): Promise<VerifyCodeResult> {
  if (!pending) {
    return { status: 'no-pending' };
  }
  if (pending.kind === 'registration') {
    const current = pending;
    const backend = await verifyRegistration(
      current.challenge.id,
      code.trim(),
      key ?? createRegistrationKey(),
    );
    if (pending !== current) return { status: 'no-pending' };
    try {
      await savePlayerSession(backend);
    } catch {
      throw new RegistrationError('SESSION_STORAGE_ERROR', true);
    }
    if (pending !== current) return { status: 'no-pending' };
    pending = null;
    setSession({ email: backend.usuario.correo, firstName: backend.usuario.nombre, backend });
    return { status: 'verified' };
  }
  if (code.trim().toUpperCase() === mockExpiredCode) {
    return { status: 'expired' };
  }
  const { email, firstName } = pending.account;
  pending = null;
  setSession({ email, firstName });
  return { status: 'verified' };
}

/** Sends a new access code to the pending account. */
export function getPendingRegistration(): RegistrationChallenge | null {
  return pending?.kind === 'registration' ? pending.challenge : null;
}

export async function resendAccessCode(key?: string): Promise<void> {
  if (pending?.kind !== 'registration') return;
  const current = pending;
  const challenge = await resendRegistration(current.challenge.id, key ?? createRegistrationKey());
  if (pending === current) pending = { kind: 'registration', challenge };
}

/**
 * Asks for a six-digit recovery code (valid for 10 minutes) by email. The
 * address is remembered in memory so the next screen can offer it.
 */
export async function requestPasswordReset(email: string, key?: string): Promise<void> {
  resetEmail = normalizeEmail(email);
  if (registrationEnabled) {
    await authRequest('/auth/password-reset-requests', {
      key: key ?? createRegistrationKey(),
      data: { correo: resetEmail },
    });
  }
}

/** Email that asked for a recovery code, to prefill the code screen; empty when none. */
export function recoveryEmail(): string {
  return resetEmail ?? '';
}

/**
 * Saves the new password with the email and the six-digit code of the recovery
 * mail. The answer is the same for any code that is not valid.
 */
export async function resetPassword(
  email: string,
  code: string,
  password: string,
  key?: string,
): Promise<void> {
  const normalized = normalizeEmail(email);
  if (registrationEnabled) {
    await authRequest('/auth/password-resets', {
      key: key ?? createRegistrationKey(),
      data: { correo: normalized, codigo: code, nuevaContrasena: password },
    });
  } else {
    accounts = accounts.map((account) =>
      account.email === normalized ? { ...account, password } : account,
    );
  }
  resetEmail = null;
}

export async function signOut() {
  if (signingOut) return;
  signingOut = true;
  generation += 1;
  const ending = session;
  try {
    const backend = session?.backend;
    if (backend) {
      try {
        const fresh = await refreshPlayerSession();
        if (!fresh) throw new RegistrationError('SESSION_STORAGE_ERROR');
        await logoutPlayer(fresh);
      } catch (error) {
        if (
          !(error instanceof RegistrationError) ||
          !['AUTHENTICATION_REQUIRED', 'REFRESH_REUSED', 'OPERATION_FORBIDDEN'].includes(error.code)
        ) {
          throw error;
        }
      }
    }
    if (session?.backend?.sessionId === ending?.backend?.sessionId) {
      pending = null;
      loginIntent = null;
      restoration = 'ready';
      setSession(null);
    }
  } finally {
    signingOut = false;
    if (restoration === 'loading') {
      restoration = 'ready';
      listeners.forEach((listener) => listener());
    }
  }
}

/** Why the sign-in screen opened after the server ended this session; shown once there. */
export type SignInNotice =
  | 'password-changed'
  | 'password-unconfirmed'
  | 'password-conflict'
  | 'session-revoked'
  | 'deletion-requested'
  | 'deletion-unconfirmed';
let signInNotice: SignInNotice | null = null;

export function peekSignInNotice(): SignInNotice | null {
  return signInNotice;
}

export function clearSignInNotice() {
  signInNotice = null;
}

/**
 * Publishes the notice of a session that already ended locally (its renewal
 * found it revoked). It is ignored while any session is open, so a notice of
 * one account is never shown for another.
 */
export function announceEndedSession(notice: SignInNotice) {
  if (session !== null) return;
  signInNotice = notice;
}

/** Notices for which the server already revoked this session: there is nothing to sign out. */
const revokedByServer = new Set<SignInNotice>([
  'password-changed',
  'session-revoked',
  'deletion-requested',
]);

/**
 * Ends the local session of `sessionId` after the server ended it (password
 * change, revocation of this session). When the server confirmed it, only the
 * local credentials and state are dropped. Otherwise the existing sign-out is
 * tried first; if it cannot reach the server the local session is dropped
 * anyway, because it may already be revoked. Another session is never touched.
 */
export async function leaveEndedSession(sessionId: string, notice: SignInNotice) {
  if (session?.backend?.sessionId !== sessionId) return;
  if (!revokedByServer.has(notice)) {
    try {
      await signOut();
    } catch {
      // Falls back to the local cleanup below.
    }
  }
  if (session !== null && session.backend?.sessionId !== sessionId) return;
  generation += 1;
  const mine = generation;
  pending = null;
  loginIntent = null;
  try {
    await clearPlayerSession(sessionId);
  } catch {
    // The stored refresh token is revoked or unusable; memory is cleared below.
  }
  if (mine !== generation) return;
  if (session !== null && session.backend?.sessionId !== sessionId) return;
  signInNotice = notice;
  restoration = 'ready';
  setSession(null);
}

/** Restores the initial mock state. Only for tests. */
export function resetSessionForTests() {
  accounts = [...mockAccounts];
  pending = null;
  resetEmail = null;
  signInNotice = null;
  setSession(null);
}

/** Starts a session directly for tests of stores shared across screens. */
export function startSessionForTests(next: Session) {
  pending = null;
  setSession(next);
}
