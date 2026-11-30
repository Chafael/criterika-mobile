import { apiRequest, EconomyError } from '@/data/economy-api';
import { currentSession, restoreSession } from '@/data/session';

export type PasswordChange = { key: string; currentPassword: string; newPassword: string };
export type IdentityConfirmation = { confirmedAt: string; validUntil: string };

/**
 * PUT /me/password. A 204 means the server changed the password and revoked
 * every session, including this one. Passwords travel only in the body.
 */
export async function changePassword(token: string, change: PasswordChange): Promise<void> {
  await apiRequest('/me/password', token, {
    method: 'PUT',
    idempotencyKey: change.key,
    body: { contrasenaActual: change.currentPassword, nuevaContrasena: change.newPassword },
  });
}

/**
 * POST /auth/reauthentications. The server marks this session as recently
 * confirmed; the returned window is informative and is never trusted as a local timer.
 */
export async function confirmIdentity(
  token: string,
  input: { key: string; password: string },
): Promise<IdentityConfirmation> {
  const { value } = await apiRequest('/auth/reauthentications', token, {
    method: 'POST',
    idempotencyKey: input.key,
    body: { contrasena: input.password },
  });
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  if (typeof record.confirmadaEn !== 'string' || typeof record.validaHasta !== 'string')
    throw new EconomyError('UNEXPECTED_RESPONSE');
  return { confirmedAt: record.confirmadaEn, validUntil: record.validaHasta };
}

/** The request may have been applied: the outcome is unknown, not a failure. */
export function isUncertainOutcome(error: unknown): boolean {
  if (!(error instanceof EconomyError)) return true;
  if (['NETWORK_ERROR', 'REQUEST_IN_PROGRESS', 'UNEXPECTED_RESPONSE'].includes(error.code))
    return true;
  return error.status !== undefined && error.status >= 500;
}

/** Contract code of an API error, if any. */
export function errorCode(error: unknown): string | null {
  return error instanceof EconomyError ? error.code : null;
}

/**
 * Runs one request bound to the session that started it. A 401 renews once
 * and repeats with the new token of the same session, except
 * INVALID_CREDENTIALS: a wrong password is an answer, not an expired token,
 * and repeating it would count twice against the limit.
 */
export async function sessionBoundRequest<T>(
  sessionId: string,
  run: (token: string) => Promise<T>,
): Promise<T> {
  function token() {
    const backend = currentSession()?.backend;
    if (backend?.sessionId !== sessionId) throw new EconomyError('AUTHENTICATION_REQUIRED', 401);
    return backend.accessToken;
  }

  async function attempt(value: string) {
    const result = await run(value);
    token();
    return result;
  }

  const first = token();
  try {
    return await attempt(first);
  } catch (error) {
    if (!(error instanceof EconomyError) || error.status !== 401) throw error;
    if (error.code === 'INVALID_CREDENTIALS') throw error;
    if (token() === first) await restoreSession();
    const renewed = token();
    if (renewed === first) throw error;
    return attempt(renewed);
  }
}
