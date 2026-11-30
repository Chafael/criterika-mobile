import { resolveApiRoot } from './api-configuration';
import { validateFilter } from './dictionary-api';

export const accountStatuses = [
  'ACTIVA',
  'SUSPENDIDA',
  'BLOQUEADA',
  'RESTRINGIDA',
  'CANCELACION_EN_PROCESO',
] as const;
export type AccountStatus = (typeof accountStatuses)[number];
const restrictions = ['PRIVACIDAD', 'EDAD_NO_ADMITIDA'] as const;

/** `UserProfile` of the contract. Only `nombre` and `apellidos` can be changed here. */
export type UserProfile = {
  id: string;
  nombre: string;
  apellidos: string;
  fechaNacimiento: string;
  correo: string;
  /** Media identifier, not a URL: the app never builds an address from it. */
  avatarMediaId: string | null;
  estado: AccountStatus;
  suspensionHasta: string | null;
  creadaEn: string;
  version: number;
  restricciones?: (typeof restrictions)[number][];
};

/** A profile with the strong ETag (`"v<version>"`) the server sent with it. */
export type ProfileRead = { profile: UserProfile; etag: string };
export type ProfileSaved = ProfileRead & { replayed: boolean };

/** Body of `PATCH /me`: at least one of the two names, already trimmed. */
export type ProfileChanges = { nombre?: string; apellidos?: string };
export type ProfileDraft = { nombre: string; apellidos: string };

/**
 * Failure of a profile request. `code` is the problem code of the contract
 * (401 AUTHENTICATION_REQUIRED, 409 REQUEST_IN_PROGRESS / IDEMPOTENCY_KEY_REUSED
 * / STATE_CONFLICT, 412 VERSION_CONFLICT, 422 VALIDATION_FAILED, 429
 * RATE_LIMITED...) or a local one: NETWORK_ERROR, TIMEOUT, SERVER_UNAVAILABLE,
 * UNEXPECTED_RESPONSE, API_CONFIGURATION_INVALID.
 */
export class ProfileError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'ProfileError';
  }
}

const REQUEST_TIMEOUT_MS = 15000;
export const NAME_MAX_CODE_POINTS = 120;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STRONG_ETAG = /^"v([1-9][0-9]*)"$/;
/** Statuses whose Retry-After is honored: 409 REQUEST_IN_PROGRESS, 429 and 503. */
const retryAfterStatuses = new Set([409, 429, 503]);

const fallbackCodes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'AUTHENTICATION_REQUIRED',
  403: 'FORBIDDEN',
  409: 'STATE_CONFLICT',
  412: 'VERSION_CONFLICT',
  422: 'VALIDATION_FAILED',
  428: 'IF_MATCH_REQUIRED',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

function apiRoot() {
  try {
    return resolveApiRoot(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    throw new ProfileError('API_CONFIGURATION_INVALID');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type Request = { method: 'GET' | 'PATCH'; body?: string; headers?: Record<string, string> };

async function send(token: string, { method, body, headers = {} }: Request) {
  const url = `${apiRoot()}/me`;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json, application/problem+json',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
        ...headers,
      },
      body,
      signal: controller.signal,
    });
    const value: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code =
        isRecord(value) && typeof value.code === 'string'
          ? value.code
          : (fallbackCodes[response.status] ?? 'SERVER_UNAVAILABLE');
      const wait = Number(response.headers.get('Retry-After'));
      throw new ProfileError(
        code,
        response.status,
        retryAfterStatuses.has(response.status) && Number.isFinite(wait) && wait > 0
          ? Math.ceil(wait)
          : undefined,
      );
    }
    if (response.status !== 200) throw new ProfileError('UNEXPECTED_RESPONSE', response.status);
    return { value, headers: response.headers };
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    throw new ProfileError(timedOut ? 'TIMEOUT' : 'NETWORK_ERROR');
  } finally {
    clearTimeout(timeout);
  }
}

const unexpected = () => new ProfileError('UNEXPECTED_RESPONSE');

function name(value: unknown) {
  if (typeof value !== 'string' || validateName(value) !== null) throw unexpected();
  return value;
}

function instant(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw unexpected();
  return value;
}

function parseProfile(value: unknown): UserProfile {
  if (!isRecord(value)) throw unexpected();
  const { id, fechaNacimiento, correo, avatarMediaId, estado, suspensionHasta, version } = value;
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof fechaNacimiento !== 'string' ||
    !DATE.test(fechaNacimiento) ||
    typeof correo !== 'string' ||
    !correo.includes('@') ||
    !(avatarMediaId === null || (typeof avatarMediaId === 'string' && UUID.test(avatarMediaId))) ||
    !accountStatuses.includes(estado as AccountStatus) ||
    // A version past 2^53 - 1 was already rounded by JSON.parse: never trust it.
    !Number.isSafeInteger(version) ||
    (version as number) < 1
  ) {
    throw unexpected();
  }
  const profile: UserProfile = {
    id,
    nombre: name(value.nombre),
    apellidos: name(value.apellidos),
    fechaNacimiento,
    correo,
    avatarMediaId,
    estado: estado as AccountStatus,
    suspensionHasta: suspensionHasta === null ? null : instant(suspensionHasta),
    creadaEn: instant(value.creadaEn),
    version: version as number,
  };
  if (value.restricciones !== undefined) {
    const list = value.restricciones;
    if (!Array.isArray(list) || !list.every((item) => restrictions.includes(item))) {
      throw unexpected();
    }
    profile.restricciones = list;
  }
  return profile;
}

/** The ETag must be the strong `"v<version>"` of the same body, compared as text. */
function parseRead(value: unknown, headers: Headers): ProfileRead {
  const profile = parseProfile(value);
  const etag = headers.get('ETag') ?? '';
  const match = STRONG_ETAG.exec(etag);
  if (!match || match[1] !== String(profile.version)) throw unexpected();
  return { profile, etag };
}

/** GET /me: the player's own profile and its ETag. No conditional cache, never a 304. */
export async function getProfile(token: string): Promise<ProfileRead> {
  const { value, headers } = await send(token, { method: 'GET' });
  return parseRead(value, headers);
}

export type ProfileUpdate = { key: string; ifMatch: string; changes: ProfileChanges };

/**
 * PATCH /me. `key`, `changes` and `ifMatch` belong to one intent: every retry
 * sends the same three, and the server answers a replay with the original
 * result (`replayed: true`) instead of editing again.
 */
export async function updateProfile(token: string, update: ProfileUpdate): Promise<ProfileSaved> {
  const body: ProfileChanges = {};
  if (update.changes.nombre !== undefined) body.nombre = update.changes.nombre;
  if (update.changes.apellidos !== undefined) body.apellidos = update.changes.apellidos;
  const { value, headers } = await send(token, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': update.key,
      'If-Match': update.ifMatch,
    },
  });
  const read = parseRead(value, headers);
  // The contract does not require the header: when absent, it is a new edit.
  const replayed = headers.get('Idempotency-Replayed') ?? 'false';
  if (replayed !== 'true' && replayed !== 'false') throw unexpected();
  return { ...read, replayed: replayed === 'true' };
}

export type NameIssue = 'EMPTY' | 'TOO_LONG' | 'NUL';

/** The backend rule: trimmed, 1 to 120 code points, no NUL. Any alphabet is valid. */
export function validateName(value: string): NameIssue | null {
  const trimmed = value.trim();
  if (!trimmed) return 'EMPTY';
  return validateFilter(trimmed);
}

/** Trimmed fields that differ from the confirmed profile, or null when nothing changed. */
export function profileChanges(confirmed: UserProfile, draft: ProfileDraft): ProfileChanges | null {
  const changes: ProfileChanges = {};
  const nombre = draft.nombre.trim();
  const apellidos = draft.apellidos.trim();
  if (nombre !== confirmed.nombre) changes.nombre = nombre;
  if (apellidos !== confirmed.apellidos) changes.apellidos = apellidos;
  return Object.keys(changes).length ? changes : null;
}

/**
 * What a failed save means for its intent:
 * - `uncertain`: the edit may have been applied (network, timeout, in progress,
 *   5xx, unreadable 2xx). Retry with the same key, body and If-Match.
 * - `conflict`: 412, another edit came first. Reload and ask the player again.
 * - `reconcile`: the key was reused or expired. Reload; a new edit needs a new decision.
 * - `invalid`: the form was refused (400/422/428). Nothing was saved.
 * - `auth`: 401, renew within the same session or reconcile after a new login.
 * - `waiting`: 429, retry the same intent after Retry-After.
 * - `rejected`: any other final answer.
 */
export type SaveFailure =
  'uncertain' | 'conflict' | 'reconcile' | 'invalid' | 'auth' | 'waiting' | 'rejected';

export function classifySaveFailure(error: ProfileError): SaveFailure {
  switch (error.code) {
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
    case 'REQUEST_IN_PROGRESS':
    case 'UNEXPECTED_RESPONSE':
      return 'uncertain';
    case 'VERSION_CONFLICT':
      return 'conflict';
    case 'IDEMPOTENCY_KEY_REUSED':
    case 'STATE_CONFLICT':
      return 'reconcile';
    case 'AUTHENTICATION_REQUIRED':
      return 'auth';
    case 'RATE_LIMITED':
      return 'waiting';
  }
  if (error.status !== undefined && error.status >= 500) return 'uncertain';
  if (error.status === 400 || error.status === 422 || error.status === 428) return 'invalid';
  return 'rejected';
}

/** Message for a failed profile query. Never exposes server details. */
export function profileErrorMessage(error: unknown): string {
  if (!(error instanceof ProfileError)) return 'No pudimos cargar tu perfil. Intenta de nuevo.';
  switch (error.code) {
    case 'AUTHENTICATION_REQUIRED':
      return 'Tu sesión ya no es válida. Cierra sesión y vuelve a entrar.';
    case 'RATE_LIMITED':
      return error.retryAfterSeconds
        ? `Hiciste muchas solicitudes seguidas. Intenta de nuevo en ${error.retryAfterSeconds} s.`
        : 'Hiciste muchas solicitudes seguidas. Intenta de nuevo en un momento.';
    case 'NETWORK_ERROR':
      return 'No hay conexión con el servidor. Revisa tu red e intenta de nuevo.';
    case 'TIMEOUT':
      return 'El servidor tardó demasiado en responder. Intenta de nuevo.';
    case 'API_CONFIGURATION_INVALID':
      return 'La dirección del servidor no es válida. Revisa la configuración de la app.';
    default:
      return 'No pudimos cargar tu perfil. Intenta de nuevo.';
  }
}
