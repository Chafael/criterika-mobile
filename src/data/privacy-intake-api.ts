import { instant, isRecord } from '@/data/economy-api';
import {
  privacyRequestTypes,
  privacyStates,
  type PrivacyReceipt,
  type PrivacyRequestBody,
  type PrivacyRequestType,
  type PrivacyState,
} from '@/data/privacy-api';
import { authRequest, RegistrationError } from '@/data/registration-api';

/**
 * Public privacy channel for someone without an accessible account. Its only
 * credential is the intake token, passed explicitly to every call below; no
 * function here reads the player session and none of the player's own calls
 * ever receives this token.
 */

export type IntakeChallenge = {
  id: string;
  expiresAt: string;
  resendAvailableAt: string;
  validitySeconds: number;
  maxAttempts: number;
};

export type IntakeSession = { token: string; expiresInSeconds: number };

export type ExternalStatus = {
  id: string;
  folio: string;
  type: PrivacyRequestType;
  state: PrivacyState;
  createdAt: string;
  responseDueAt: string;
  executionDueAt: string | null;
  message: string;
};
export type ExternalStatusPage = { items: ExternalStatus[]; nextCursor: string | null };

export type ExternalRequestBody = PrivacyRequestBody & { nombreSolicitante: string };

const unexpected = () => new RegistrationError('UNEXPECTED_RESPONSE', true);

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw unexpected();
  return value;
}

function filled(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw unexpected();
  return value;
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T {
  if (!values.includes(value as T)) throw unexpected();
  return value as T;
}

function when(value: unknown): string {
  try {
    return instant(value);
  } catch {
    throw unexpected();
  }
}

function challenge(value: unknown): IntakeChallenge {
  const item = record(value);
  if (!Number.isInteger(item.vigenciaSegundos) || !Number.isInteger(item.maximoIntentos))
    throw unexpected();
  return {
    id: filled(item.id),
    expiresAt: when(item.expiraEn),
    resendAvailableAt: when(item.reenvioDisponibleEn),
    validitySeconds: item.vigenciaSegundos as number,
    maxAttempts: item.maximoIntentos as number,
  };
}

function status(value: unknown): ExternalStatus {
  const item = record(value);
  return {
    id: filled(item.id),
    folio: filled(item.folio),
    type: oneOf(privacyRequestTypes, item.tipo),
    state: oneOf(privacyStates, item.estado),
    createdAt: when(item.creadaEn),
    responseDueAt: when(item.limiteRespuestaEn),
    executionDueAt: item.limiteEjecucionEn === null ? null : when(item.limiteEjecucionEn),
    message: filled(item.mensaje),
  };
}

/** POST /privacy/intake-challenges. The answer is the same for any address. */
export async function startIntakeChallenge(input: {
  key: string;
  email: string;
}): Promise<IntakeChallenge> {
  return challenge(
    await authRequest('/privacy/intake-challenges', {
      key: input.key,
      data: { correo: input.email },
    }),
  );
}

/** POST /privacy/intake-challenges/{id}/resend: invalidates the old challenge and returns a new one. */
export async function resendIntakeChallenge(input: {
  key: string;
  challengeId: string;
}): Promise<IntakeChallenge> {
  return challenge(
    await authRequest(
      `/privacy/intake-challenges/${encodeURIComponent(input.challengeId)}/resend`,
      {
        key: input.key,
      },
    ),
  );
}

/** POST /privacy/intake-challenges/{id}/verify. The same key and code return the same token. */
export async function verifyIntakeChallenge(input: {
  key: string;
  challengeId: string;
  code: string;
}): Promise<IntakeSession> {
  const item = record(
    await authRequest(
      `/privacy/intake-challenges/${encodeURIComponent(input.challengeId)}/verify`,
      {
        key: input.key,
        data: { codigo: input.code },
      },
    ),
  );
  if (!Number.isInteger(item.expiresIn) || (item.expiresIn as number) < 1) throw unexpected();
  return { token: filled(item.intakeToken), expiresInSeconds: item.expiresIn as number };
}

/** POST /privacy/requests with the intake credential. */
export async function createExternalRequest(input: {
  token: string;
  key: string;
  body: ExternalRequestBody;
}): Promise<PrivacyReceipt> {
  const item = record(
    await authRequest('/privacy/requests', {
      key: input.key,
      data: input.body,
      token: input.token,
    }),
  );
  return {
    id: filled(item.id),
    folio: filled(item.folio),
    state: oneOf(privacyStates, item.estado),
    createdAt: when(item.creadaEn),
    responseDueAt: when(item.limiteRespuestaEn),
    message: filled(item.mensaje),
  };
}

/** GET /privacy/requests: only the cases tied to the verified address, newest first. */
export async function listExternalStatuses(input: {
  token: string;
  limit: number;
  cursor?: string;
}): Promise<ExternalStatusPage> {
  const query = new URLSearchParams({ limit: String(input.limit) });
  if (input.cursor) query.set('cursor', input.cursor);
  const item = record(await authRequest(`/privacy/requests?${query}`, { token: input.token }));
  if (!Array.isArray(item.items)) throw unexpected();
  if (item.nextCursor !== null && typeof item.nextCursor !== 'string') throw unexpected();
  return { items: item.items.map(status), nextCursor: item.nextCursor };
}

/** GET /privacy/requests/{id}: another address's case is a 404, like a missing one. */
export async function getExternalStatus(input: {
  token: string;
  requestId: string;
}): Promise<ExternalStatus> {
  return status(
    await authRequest(`/privacy/requests/${encodeURIComponent(input.requestId)}`, {
      token: input.token,
    }),
  );
}
