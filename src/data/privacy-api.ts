import { apiRequest, EconomyError, instant, record } from '@/data/economy-api';
import { authRequest, RegistrationError } from '@/data/registration-api';

export const privacyRequestTypes = [
  'ACCESO',
  'RECTIFICACION',
  'CANCELACION',
  'OPOSICION',
  'REVOCACION',
] as const;
export type PrivacyRequestType = (typeof privacyRequestTypes)[number];

export const privacyScopes = ['TODOS_MIS_DATOS', 'DATOS_ESPECIFICOS'] as const;
export type PrivacyScope = (typeof privacyScopes)[number];

export const privacyStates = [
  'RECIBIDA',
  'VERIFICANDO_IDENTIDAD',
  'EN_REVISION',
  'RESUELTA',
  'EN_EJECUCION',
  'COMPLETADA',
] as const;
export type PrivacyState = (typeof privacyStates)[number];

export const correctionFields = ['NOMBRE', 'APELLIDOS', 'FECHA_NACIMIENTO', 'CORREO'] as const;
export type CorrectionField = (typeof correctionFields)[number];
/** Contract shape: the server stores it in the case and never applies it on admission. */
export type Correction = { campo: CorrectionField; valor: string };

/** Body of POST /me/privacy/requests with the contract names; nothing else is sent. */
export type PrivacyRequestBody = {
  tipo: PrivacyRequestType;
  alcance: PrivacyScope;
  descripcion: string;
  rectificaciones?: Correction[];
  finalidadesIds?: string[];
};

/** Real data of the deployment. The app never fills a missing one. */
export type PrivacyHelp = {
  responsible: string;
  contact: string;
  identityInstructions: string;
  retentionPolicyUrl: string;
  noticeVersionId: string;
};

export type PrivacyMessage = { id: string; createdAt: string; text: string };

export type PrivacyResolution = {
  result: 'PROCEDENTE' | 'PARCIAL' | 'IMPROCEDENTE';
  /** Explanation addressed to the person. */
  reason: string;
  basis: string;
  approvedCorrections: Correction[];
  affectedPurposeIds: string[];
  blockedUntil: string | null;
  retainedData: string[];
};

export type PrivacyCase = {
  id: string;
  folio: string;
  type: PrivacyRequestType;
  state: PrivacyState;
  scope: PrivacyScope;
  description: string;
  createdAt: string;
  responseDueAt: string;
  executionDueAt: string | null;
  identityVerified: boolean;
  resolution: PrivacyResolution | null;
  completedAt: string | null;
  version: number;
  corrections: Correction[];
  purposeIds: string[];
  /** Every message of the case, in order. */
  messages: PrivacyMessage[];
};
export type PrivacyCasesPage = { items: PrivacyCase[]; nextCursor: string | null };

export type PrivacyReceipt = {
  id: string;
  folio: string;
  state: PrivacyState;
  createdAt: string;
  responseDueAt: string;
  message: string;
};

const unexpected = () => new EconomyError('UNEXPECTED_RESPONSE');

function oneOf<T extends string>(values: readonly T[], value: unknown): T {
  if (!values.includes(value as T)) throw unexpected();
  return value as T;
}

function filled(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw unexpected();
  return value;
}

function string(value: unknown): string {
  if (typeof value !== 'string') throw unexpected();
  return value;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw unexpected();
  return value as string[];
}

function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value);
}

function corrections(value: unknown): Correction[] {
  if (!Array.isArray(value)) throw unexpected();
  return value.map((item) => {
    const { campo, valor } = record(item);
    return { campo: oneOf(correctionFields, campo), valor: string(valor) };
  });
}

function privacyMessage(value: unknown): PrivacyMessage {
  const { id, creadoEn, mensaje } = record(value);
  return { id: filled(id), createdAt: instant(creadoEn), text: string(mensaje) };
}

function resolution(value: unknown): PrivacyResolution | null {
  if (value === null) return null;
  const item = record(value);
  return {
    result: oneOf(['PROCEDENTE', 'PARCIAL', 'IMPROCEDENTE'] as const, item.resultado),
    reason: filled(item.motivo),
    basis: filled(item.fundamento),
    approvedCorrections:
      item.rectificacionesAprobadas === undefined ? [] : corrections(item.rectificacionesAprobadas),
    affectedPurposeIds:
      item.finalidadesAfectadasIds === undefined ? [] : strings(item.finalidadesAfectadasIds),
    blockedUntil: optionalInstant(item.bloqueoHasta),
    retainedData: strings(item.datosConservados),
  };
}

function privacyCase(value: unknown): PrivacyCase {
  const item = record(value);
  if (typeof item.identidadVerificada !== 'boolean' || !Number.isInteger(item.version))
    throw unexpected();
  if (!Array.isArray(item.mensajes)) throw unexpected();
  return {
    id: filled(item.id),
    folio: filled(item.folio),
    type: oneOf(privacyRequestTypes, item.tipo),
    state: oneOf(privacyStates, item.estado),
    scope: oneOf(privacyScopes, item.alcance),
    description: string(item.descripcion),
    createdAt: instant(item.creadaEn),
    responseDueAt: instant(item.limiteRespuestaEn),
    executionDueAt: optionalInstant(item.limiteEjecucionEn),
    identityVerified: item.identidadVerificada,
    resolution: resolution(item.resolucion),
    completedAt: optionalInstant(item.completadaEn),
    version: item.version as number,
    corrections: corrections(item.rectificacionesSolicitadas),
    purposeIds: strings(item.finalidadesSolicitadasIds),
    messages: item.mensajes.map(privacyMessage),
  };
}

function receipt(value: unknown): PrivacyReceipt {
  const item = record(value);
  return {
    id: filled(item.id),
    folio: filled(item.folio),
    state: oneOf(privacyStates, item.estado),
    createdAt: instant(item.creadaEn),
    responseDueAt: instant(item.limiteRespuestaEn),
    message: filled(item.mensaje),
  };
}

/** 503 codes of the public client: the help is unavailable, never invented. */
const unavailableCodes = new Set(['LEGAL_CONFIGURATION_MISSING', 'SERVER_UNAVAILABLE']);

/**
 * GET /privacy/help through the public client of registration: the route is
 * public, so no access token travels. Its errors become the common API error.
 */
export async function getPrivacyHelp(): Promise<PrivacyHelp> {
  let value: unknown;
  try {
    value = await authRequest('/privacy/help');
  } catch (error) {
    if (!(error instanceof RegistrationError)) throw unexpected();
    const status = unavailableCodes.has(error.code)
      ? 503
      : error.code === 'RATE_LIMITED'
        ? 429
        : undefined;
    throw new EconomyError(error.code, status, error.retryAfterSeconds);
  }
  const item = record(value);
  return {
    responsible: filled(item.responsable),
    contact: filled(item.medioContacto),
    identityInstructions: filled(item.instruccionesIdentidad),
    retentionPolicyUrl: filled(item.politicaRetencionUrl),
    noticeVersionId: filled(item.avisoVersionId),
  };
}

/** GET /me/privacy/requests, newest first. The cursor is opaque and only valid for this query. */
export async function listMyPrivacyRequests(
  token: string,
  page: { limit: number; cursor?: string },
): Promise<PrivacyCasesPage> {
  const query = new URLSearchParams({ limit: String(page.limit) });
  if (page.cursor) query.set('cursor', page.cursor);
  const { value } = await apiRequest(`/me/privacy/requests?${query}`, token);
  const { items, nextCursor } = record(value);
  if (!Array.isArray(items) || (nextCursor !== null && typeof nextCursor !== 'string'))
    throw unexpected();
  return { items: items.map(privacyCase), nextCursor };
}

/** GET /me/privacy/requests/{requestId}. Someone else's case is a 404, like a missing one. */
export async function getMyPrivacyRequest(token: string, requestId: string): Promise<PrivacyCase> {
  const { value } = await apiRequest(`/me/privacy/requests/${encodeURIComponent(requestId)}`, token);
  return privacyCase(value);
}

/** POST /me/privacy/requests. The same intent always reuses its key and body. */
export async function createMyPrivacyRequest(
  token: string,
  input: { key: string; body: PrivacyRequestBody },
): Promise<{ receipt: PrivacyReceipt; replayed: boolean }> {
  const { value, headers } = await apiRequest('/me/privacy/requests', token, {
    method: 'POST',
    idempotencyKey: input.key,
    body: input.body,
  });
  return { receipt: receipt(value), replayed: headers.get('Idempotency-Replayed') === 'true' };
}

/** POST /me/privacy/requests/{requestId}/messages. The same intent always reuses its key and text. */
export async function addMyPrivacyMessage(
  token: string,
  input: { requestId: string; key: string; text: string },
): Promise<{ message: PrivacyMessage; replayed: boolean }> {
  const { value, headers } = await apiRequest(
    `/me/privacy/requests/${encodeURIComponent(input.requestId)}/messages`,
    token,
    { method: 'POST', idempotencyKey: input.key, body: { mensaje: input.text } },
  );
  return {
    message: privacyMessage(value),
    replayed: headers.get('Idempotency-Replayed') === 'true',
  };
}

export type DeletionReceipt = { request: PrivacyReceipt; message: string };

/**
 * POST /me/deletion-requests. Opens the account's cancellation request, restricts
 * the account and closes every session, including the one that sends it. It does
 * not delete anything: the answer says so in its message. The same intent always
 * reuses its key.
 */
export async function requestMyDeletion(
  token: string,
  input: { key: string },
): Promise<{ receipt: DeletionReceipt; replayed: boolean }> {
  const { value, headers } = await apiRequest('/me/deletion-requests', token, {
    method: 'POST',
    idempotencyKey: input.key,
    body: { confirmarEliminacion: true },
  });
  const item = record(value);
  if (item.cuentaRestringida !== true || item.sesionesRevocadas !== true) throw unexpected();
  return {
    receipt: { request: receipt(item.solicitud), message: filled(item.mensaje) },
    replayed: headers.get('Idempotency-Replayed') === 'true',
  };
}
