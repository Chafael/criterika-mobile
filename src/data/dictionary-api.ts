import { resolveApiRoot } from './api-configuration';

/** `Term` in the OpenAPI contract: one term the player already unlocked. */
export type DictionaryTerm = {
  id: string;
  nombre: string;
  categoria: string;
  definicion: string;
  ejemplo: string;
  /** Null is valid: the term has no source. */
  fuenteUrl: string | null;
};

/** `Terms`: one page of `GET /dictionary/terms`. */
export type DictionaryPage = { items: DictionaryTerm[]; nextCursor: string | null };

export type DictionaryQuery = {
  q?: string;
  categoria?: string;
  /** Opaque cursor returned by the server for the same account and filters. */
  cursor?: string;
  limit?: number;
};

/** The interface always asks for 20 terms; the server accepts 1 to 100. */
export const DICTIONARY_PAGE_SIZE = 20;
/** `q` and `categoria`: 1 to 120 code points, without NUL. */
export const FILTER_MAX_CODE_POINTS = 120;
const CURSOR_MAX_LENGTH = 512;
const REQUEST_TIMEOUT_MS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Failure of a dictionary request. `code` is the problem code of the contract
 * (400 INVALID_CURSOR / INVALID_REQUEST, 401 AUTHENTICATION_REQUIRED,
 * 403 FORBIDDEN, 404 RESOURCE_NOT_FOUND, 422 VALIDATION_FAILED,
 * 429 RATE_LIMITED, 500 INTERNAL_ERROR) or a local one: NETWORK_ERROR,
 * TIMEOUT, SERVER_UNAVAILABLE, UNEXPECTED_RESPONSE, INVALID_TERM_ID,
 * API_CONFIGURATION_INVALID.
 */
export class DictionaryError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'DictionaryError';
  }
}

const fallbackCodes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'AUTHENTICATION_REQUIRED',
  403: 'FORBIDDEN',
  404: 'RESOURCE_NOT_FOUND',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

/** Null when the filter can be sent; otherwise why it cannot. */
export function validateFilter(value: string): 'TOO_LONG' | 'NUL' | null {
  if (value.includes('\u0000')) return 'NUL';
  if ([...value].length > FILTER_MAX_CODE_POINTS) return 'TOO_LONG';
  return null;
}

function apiRoot() {
  try {
    return resolveApiRoot(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    throw new DictionaryError('API_CONFIGURATION_INVALID');
  }
}

async function get(path: string, token: string): Promise<unknown> {
  const url = `${apiRoot()}${path}`;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json, application/problem+json',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
      },
      signal: controller.signal,
    });
    const value: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code =
        isRecord(value) && typeof value.code === 'string'
          ? value.code
          : (fallbackCodes[response.status] ?? 'SERVER_UNAVAILABLE');
      const wait = Number(response.headers.get('Retry-After'));
      throw new DictionaryError(
        code,
        response.status,
        response.status === 429 && Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : undefined,
      );
    }
    return value;
  } catch (error) {
    if (error instanceof DictionaryError) throw error;
    throw new DictionaryError(timedOut ? 'TIMEOUT' : 'NETWORK_ERROR');
  } finally {
    clearTimeout(timeout);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unexpected(): never {
  throw new DictionaryError('UNEXPECTED_RESPONSE');
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length === 0 || [...value].length > max) unexpected();
  return value;
}

function term(value: unknown): DictionaryTerm {
  if (!isRecord(value)) unexpected();
  const { id, nombre, categoria, definicion, ejemplo, fuenteUrl } = value;
  if (typeof id !== 'string' || !UUID.test(id)) unexpected();
  if (fuenteUrl !== null && typeof fuenteUrl !== 'string') unexpected();
  return {
    id,
    nombre: text(nombre, 120),
    categoria: text(categoria, 120),
    definicion: text(definicion, 2000),
    ejemplo: text(ejemplo, 2000),
    fuenteUrl,
  };
}

/**
 * One page of the player's own unlocked terms, in the server's order.
 * Empty filters are omitted; invalid ones never reach the server.
 */
export async function listDictionaryTerms(
  token: string,
  query: DictionaryQuery,
): Promise<DictionaryPage> {
  const limit = query.limit ?? DICTIONARY_PAGE_SIZE;
  const search = new URLSearchParams();
  for (const key of ['q', 'categoria'] as const) {
    const value = query[key];
    if (!value) continue;
    if (validateFilter(value)) throw new DictionaryError('VALIDATION_FAILED');
    search.set(key, value);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new DictionaryError('VALIDATION_FAILED');
  }
  search.set('limit', String(limit));
  if (query.cursor) {
    if (query.cursor.length > CURSOR_MAX_LENGTH) throw new DictionaryError('VALIDATION_FAILED');
    search.set('cursor', query.cursor);
  }

  const value = await get(`/dictionary/terms?${search}`, token);
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) unexpected();
  const { nextCursor } = value;
  if (
    nextCursor !== null &&
    (typeof nextCursor !== 'string' || !nextCursor || nextCursor.length > CURSOR_MAX_LENGTH)
  ) {
    unexpected();
  }
  return { items: value.items.map(term), nextCursor };
}

/** One unlocked term of the player. 404 when it is not (or no longer) theirs. */
export async function getDictionaryTerm(token: string, id: string): Promise<DictionaryTerm> {
  if (!UUID.test(id)) throw new DictionaryError('INVALID_TERM_ID');
  return term(await get(`/dictionary/terms/${encodeURIComponent(id)}`, token));
}

/**
 * The source only opens when it is a plain HTTP(S) address without embedded
 * credentials. Anything else (javascript:, file:, app routes) returns null.
 */
export function safeSourceUrl(value: string | null): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!url.hostname || url.username || url.password) return null;
  return url.href;
}

/** Message for the player. Never exposes server details. */
export function dictionaryErrorMessage(error: unknown): string {
  if (!(error instanceof DictionaryError)) return 'No pudimos cargar el diccionario. Intenta de nuevo.';
  switch (error.code) {
    case 'AUTHENTICATION_REQUIRED':
      return 'Tu sesión ya no es válida. Vuelve a iniciar sesión para consultar tu diccionario.';
    case 'RESOURCE_NOT_FOUND':
    case 'INVALID_TERM_ID':
      return 'Este término ya no está disponible para tu cuenta.';
    case 'INVALID_CURSOR':
      return 'La lista cambió mientras la consultabas. Vuelve a cargarla desde el inicio.';
    case 'RATE_LIMITED':
      return error.retryAfterSeconds
        ? `Hiciste muchas consultas seguidas. Intenta de nuevo en ${error.retryAfterSeconds} s.`
        : 'Hiciste muchas consultas seguidas. Intenta de nuevo en un momento.';
    case 'VALIDATION_FAILED':
      return `Cada filtro admite de 1 a ${FILTER_MAX_CODE_POINTS} caracteres, sin caracteres de control.`;
    case 'NETWORK_ERROR':
      return 'No hay conexión con el servidor. Revisa tu red e intenta de nuevo.';
    case 'TIMEOUT':
      return 'El servidor tardó demasiado en responder. Intenta de nuevo.';
    case 'FORBIDDEN':
      return 'Tu cuenta no puede consultar el diccionario en este momento.';
    case 'API_CONFIGURATION_INVALID':
      return 'La dirección del servidor no es válida. Revisa la configuración de la app.';
    default:
      return 'No pudimos cargar el diccionario. Intenta de nuevo.';
  }
}
