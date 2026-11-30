import { resolveApiRoot } from './api-configuration';

/** `EvolutionView`: one of the three linear stages of a card. */
export type CollectionStage = {
  etapa: number;
  costoGemas: number;
  obtenida: boolean;
  /** Structural availability only: it does not check balance or purchase permission. */
  disponible: boolean;
  /** Only present when this account acquired the stage. */
  imagenMediaId: string | null;
};

/** `CardView`: a visible card with the signed-in player's own state. */
export type CollectionCard = {
  id: string;
  unidadId: string;
  nombre: string;
  descripcion: string;
  obtenida: boolean;
  /** Only present when this account acquired the card. */
  imagenBaseMediaId: string | null;
  /** 0 to 3; 0 means no evolution acquired yet. */
  etapaActual: number;
  evoluciones: CollectionStage[];
};

/** `Cards`: one page of `GET /collection/cards`. */
export type CollectionPage = { items: CollectionCard[]; nextCursor: string | null };

export type CollectionQuery = {
  /** Opaque cursor returned by the server for the same account. */
  cursor?: string;
  limit?: number;
};

/** The interface always asks for 20 cards; the server accepts 1 to 100. */
export const COLLECTION_PAGE_SIZE = 20;
const CURSOR_MAX_LENGTH = 512;
const REQUEST_TIMEOUT_MS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Failure of a collection request. `code` is the problem code of the contract
 * (400 INVALID_CURSOR / INVALID_REQUEST, 401 AUTHENTICATION_REQUIRED,
 * 404 RESOURCE_NOT_FOUND, 422 VALIDATION_FAILED, 429 RATE_LIMITED,
 * 500 INTERNAL_ERROR) or a local one: NETWORK_ERROR, TIMEOUT, ABORTED,
 * SERVER_UNAVAILABLE, UNEXPECTED_RESPONSE, INVALID_CARD_ID,
 * API_CONFIGURATION_INVALID.
 */
export class CollectionError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'CollectionError';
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

function apiRoot() {
  try {
    return resolveApiRoot(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    throw new CollectionError('API_CONFIGURATION_INVALID');
  }
}

async function get(path: string, token: string, signal?: AbortSignal): Promise<unknown> {
  const url = `${apiRoot()}${path}`;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  try {
    if (signal?.aborted) throw new CollectionError('ABORTED');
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
      throw new CollectionError(
        code,
        response.status,
        response.status === 429 && Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : undefined,
      );
    }
    return value;
  } catch (error) {
    if (error instanceof CollectionError) throw error;
    if (signal?.aborted) throw new CollectionError('ABORTED');
    throw new CollectionError(timedOut ? 'TIMEOUT' : 'NETWORK_ERROR');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unexpected(): never {
  throw new CollectionError('UNEXPECTED_RESPONSE');
}

function uuid(value: unknown) {
  if (typeof value !== 'string' || !UUID.test(value)) unexpected();
  return value;
}

function optionalUuid(value: unknown) {
  return value === null ? null : uuid(value);
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length === 0 || [...value].length > max) unexpected();
  return value;
}

function integer(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    unexpected();
  }
  return value;
}

function stage(value: unknown, expected: number): CollectionStage {
  if (!isRecord(value)) unexpected();
  const { etapa, costoGemas, obtenida, disponible, imagenMediaId } = value;
  if (etapa !== expected || typeof obtenida !== 'boolean' || typeof disponible !== 'boolean') {
    unexpected();
  }
  const image = optionalUuid(imagenMediaId);
  // A stage that is not this account's must never carry its protected image.
  if (!obtenida && image !== null) unexpected();
  return {
    etapa,
    costoGemas: integer(costoGemas, 150, 500),
    obtenida,
    disponible,
    imagenMediaId: image,
  };
}

/** Parses a `CardView`; any shape outside the contract is a CollectionError UNEXPECTED_RESPONSE. */
export function parseCollectionCard(value: unknown): CollectionCard {
  return card(value);
}

function card(value: unknown): CollectionCard {
  if (!isRecord(value)) unexpected();
  const { id, unidadId, nombre, descripcion, obtenida, imagenBaseMediaId, etapaActual, evoluciones } =
    value;
  if (typeof obtenida !== 'boolean') unexpected();
  if (!Array.isArray(evoluciones) || evoluciones.length !== 3) unexpected();
  const base = optionalUuid(imagenBaseMediaId);
  if (!obtenida && base !== null) unexpected();
  return {
    id: uuid(id),
    unidadId: uuid(unidadId),
    nombre: text(nombre, 120),
    descripcion: text(descripcion, 2000),
    obtenida,
    imagenBaseMediaId: base,
    etapaActual: integer(etapaActual, 0, 3),
    evoluciones: evoluciones.map((item, index) => stage(item, index + 1)),
  };
}

/** One page of the visible catalog with this account's state, in the server's order. */
export async function listCollectionCards(
  token: string,
  query: CollectionQuery,
  signal?: AbortSignal,
): Promise<CollectionPage> {
  const limit = query.limit ?? COLLECTION_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new CollectionError('VALIDATION_FAILED');
  }
  const search = new URLSearchParams({ limit: String(limit) });
  if (query.cursor) {
    if (query.cursor.length > CURSOR_MAX_LENGTH) throw new CollectionError('VALIDATION_FAILED');
    search.set('cursor', query.cursor);
  }

  const value = await get(`/collection/cards?${search}`, token, signal);
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) unexpected();
  const { nextCursor } = value;
  if (
    nextCursor !== null &&
    (typeof nextCursor !== 'string' || !nextCursor || nextCursor.length > CURSOR_MAX_LENGTH)
  ) {
    unexpected();
  }
  return { items: value.items.map(card), nextCursor };
}

/** One visible card. 404 when it does not exist or this account cannot see it. */
export async function getCollectionCard(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<CollectionCard> {
  if (!UUID.test(id)) throw new CollectionError('INVALID_CARD_ID');
  return card(await get(`/collection/cards/${encodeURIComponent(id)}`, token, signal));
}

/** Message for the player. Never exposes server details. */
export function collectionErrorMessage(error: unknown): string {
  const fallback = 'No pudimos cargar tu colección. Intenta de nuevo.';
  if (!(error instanceof CollectionError)) return fallback;
  switch (error.code) {
    case 'AUTHENTICATION_REQUIRED':
      return 'Tu sesión ya no es válida. Vuelve a iniciar sesión para consultar tu colección.';
    case 'RESOURCE_NOT_FOUND':
    case 'INVALID_CARD_ID':
      return 'Esta carta ya no está disponible para tu cuenta.';
    case 'INVALID_CURSOR':
      return 'La colección cambió mientras la consultabas. Vuelve a cargarla desde el inicio.';
    case 'RATE_LIMITED':
      return error.retryAfterSeconds
        ? `Hiciste muchas consultas seguidas. Intenta de nuevo en ${error.retryAfterSeconds} s.`
        : 'Hiciste muchas consultas seguidas. Intenta de nuevo en un momento.';
    case 'NETWORK_ERROR':
      return 'No hay conexión con el servidor. Revisa tu red e intenta de nuevo.';
    case 'TIMEOUT':
      return 'El servidor tardó demasiado en responder. Intenta de nuevo.';
    case 'API_CONFIGURATION_INVALID':
      return 'La dirección del servidor no es válida. Revisa la configuración de la app.';
    default:
      return fallback;
  }
}
