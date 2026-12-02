import { apiRequest, EconomyError, record } from '@/data/economy-api';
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

/**
 * A session of the account as GET /me/sessions describes it. The contract
 * gives no device, place or IP, so none is shown or guessed.
 */
export type OwnSession = {
  id: string;
  role: 'JUGADOR' | 'ADMINISTRADOR';
  createdAt: string;
  expiresAt: string;
  /** Decided by the server: the session that made the request. */
  current: boolean;
};
export type OwnSessionsPage = { items: OwnSession[]; nextCursor: string | null };

function ownSession(value: unknown): OwnSession {
  const item = record(value);
  if (
    typeof item.id !== 'string' ||
    (item.rol !== 'JUGADOR' && item.rol !== 'ADMINISTRADOR') ||
    typeof item.creadaEn !== 'string' ||
    typeof item.expiraEn !== 'string' ||
    typeof item.esActual !== 'boolean'
  )
    throw new EconomyError('UNEXPECTED_RESPONSE');
  return {
    id: item.id,
    role: item.rol,
    createdAt: item.creadaEn,
    expiresAt: item.expiraEn,
    current: item.esActual,
  };
}

/** GET /me/sessions, one page. The cursor is opaque and only valid for this query. */
export async function listMySessions(
  token: string,
  page: { limit: number; cursor?: string },
): Promise<OwnSessionsPage> {
  const query = new URLSearchParams({ limit: String(page.limit) });
  if (page.cursor) query.set('cursor', page.cursor);
  const { value } = await apiRequest(`/me/sessions?${query}`, token);
  const { items, nextCursor } = record(value);
  if (!Array.isArray(items) || (nextCursor !== null && typeof nextCursor !== 'string'))
    throw new EconomyError('UNEXPECTED_RESPONSE');
  return { items: items.map(ownSession), nextCursor };
}

/**
 * DELETE /me/sessions/{sessionId}. Needs a recent identity confirmation of
 * this session; the same intent always reuses its key.
 */
export async function revokeMySession(
  token: string,
  input: { sessionId: string; key: string },
): Promise<{ replayed: boolean }> {
  const { headers } = await apiRequest(`/me/sessions/${encodeURIComponent(input.sessionId)}`, token, {
    method: 'DELETE',
    idempotencyKey: input.key,
  });
  return { replayed: headers.get('Idempotency-Replayed') === 'true' };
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
