import { resolveApiRoot } from './api-configuration';

/** `Lives` in the OpenAPI contract. `totales` = `disponibles` + `reservadas`. */
export type Lives = {
  totales: number;
  disponibles: number;
  reservadas: number;
  maximo: number;
  proximaRegeneracionEn: string | null;
};
export type Streak = {
  dias: number;
  ultimaFechaLocalAprobada: string | null;
  zonaHoraria: string;
};
/** `Economy`: balances computed by the server with its own clock. */
export type Economy = {
  gemas: number;
  xp: number;
  vidas: Lives;
  racha: Streak;
  calculadaEn: string;
};
export type ProgressSummary = {
  unidadesCompletadas: number;
  nivelesCompletados: number;
  siguienteNivelId: string | null;
  cartasObtenidas: number;
  evolucionesObtenidas: number;
  terminosDesbloqueados: number;
};
export const gemMovementTypes = [
  'RECOMPENSA_NIVEL',
  'COMPRA_VIDAS',
  'EVOLUCION',
  'AJUSTE_ADMIN',
] as const;
export type GemMovement = {
  id: string;
  tipo: (typeof gemMovementTypes)[number];
  cantidad: number;
  saldoPosterior: number;
  creadoEn: string;
  referenciaId: string | null;
  descripcion: string;
};
export type GemMovements = { items: GemMovement[]; nextCursor: string | null };

/**
 * Failure of an economy or shop request. `code` is the problem code of the
 * contract (401 AUTHENTICATION_REQUIRED, 400 INVALID_CURSOR, 409
 * INSUFFICIENT_GEMS, 422 VALIDATION_FAILED, 429 RATE_LIMITED, 500
 * INTERNAL_ERROR...) or a local one: NETWORK_ERROR (also timeouts),
 * SERVER_UNAVAILABLE, UNEXPECTED_RESPONSE, API_CONFIGURATION_INVALID.
 */
export class EconomyError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'EconomyError';
  }
}

const REQUEST_TIMEOUT_MS = 15000;

const fallbackCodes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'AUTHENTICATION_REQUIRED',
  403: 'FORBIDDEN',
  404: 'RESOURCE_NOT_FOUND',
  409: 'STATE_CONFLICT',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

function apiRoot() {
  try {
    return resolveApiRoot(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    throw new EconomyError('API_CONFIGURATION_INVALID');
  }
}

/** Statuses whose Retry-After the app honors: 409 REQUEST_IN_PROGRESS, 429 and 503. */
const retryAfterStatuses = new Set([409, 429, 503]);

export type ApiRequest = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Sent as Idempotency-Key; the same key must be reused for every retry of one intent. */
  idempotencyKey?: string;
  /** Returns the body of a successful answer as text, unparsed (a download). Errors are still read as JSON. */
  asText?: boolean;
  /** Longer than the default for answers that are generated from the whole account. */
  timeoutMs?: number;
};
export type ApiResponse = { value: unknown; status: number; headers: Headers };

/**
 * One authenticated request to the API. Errors become `EconomyError` with
 * the contract code; a timeout or a dropped connection is NETWORK_ERROR,
 * which for a write means the outcome is unknown, not that it failed.
 */
export async function apiRequest(
  path: string,
  token: string,
  { method = 'GET', body, idempotencyKey, asText = false, timeoutMs = REQUEST_TIMEOUT_MS }: ApiRequest = {},
): Promise<ApiResponse> {
  const url = `${apiRoot()}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json, application/problem+json',
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = asText && response.ok ? await response.text() : null;
    const value: unknown = raw ?? (await response.json().catch(() => null));
    if (!response.ok) {
      const problem = isRecord(value) ? value : {};
      const code =
        typeof problem.code === 'string'
          ? problem.code
          : (fallbackCodes[response.status] ?? 'SERVER_UNAVAILABLE');
      const wait = Number(response.headers.get('Retry-After'));
      throw new EconomyError(
        code,
        response.status,
        retryAfterStatuses.has(response.status) && Number.isFinite(wait) && wait > 0
          ? Math.ceil(wait)
          : undefined,
      );
    }
    return { value, status: response.status, headers: response.headers };
  } catch (error) {
    if (error instanceof EconomyError) throw error;
    throw new EconomyError('NETWORK_ERROR');
  } finally {
    clearTimeout(timeout);
  }
}

async function get(path: string, token: string): Promise<unknown> {
  return (await apiRequest(path, token)).value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function record(value: unknown) {
  if (!isRecord(value)) throw new EconomyError('UNEXPECTED_RESPONSE');
  return value;
}

export function count(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > max) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return value as number;
}

export function text(value: unknown) {
  if (typeof value !== 'string') throw new EconomyError('UNEXPECTED_RESPONSE');
  return value;
}

export function instant(value: unknown) {
  if (!Number.isFinite(Date.parse(text(value)))) throw new EconomyError('UNEXPECTED_RESPONSE');
  return value as string;
}

function nullable<T>(value: unknown, parse: (value: unknown) => T): T | null {
  return value === null ? null : parse(value);
}

function lives(value: unknown): Lives {
  const { totales, disponibles, reservadas, maximo, proximaRegeneracionEn } = record(value);
  const result = {
    totales: count(totales, 5),
    disponibles: count(disponibles, 5),
    reservadas: count(reservadas, 1),
    maximo: count(maximo),
    proximaRegeneracionEn: nullable(proximaRegeneracionEn, instant),
  };
  if (result.totales !== result.disponibles + result.reservadas) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return result;
}

/** Validates an `Economy` of the contract (also embedded in shop answers). */
export function parseEconomy(value: unknown): Economy {
  const { gemas, xp, vidas, racha, calculadaEn } = record(value);
  const streak = record(racha);
  return {
    gemas: count(gemas),
    xp: count(xp),
    vidas: lives(vidas),
    racha: {
      dias: count(streak.dias),
      ultimaFechaLocalAprobada: nullable(streak.ultimaFechaLocalAprobada, text),
      zonaHoraria: text(streak.zonaHoraria),
    },
    calculadaEn: instant(calculadaEn),
  };
}

export async function getEconomy(token: string): Promise<Economy> {
  return parseEconomy(await get('/me/economy', token));
}

export async function getProgress(token: string): Promise<ProgressSummary> {
  const value = record(await get('/me/progress', token));
  return {
    unidadesCompletadas: count(value.unidadesCompletadas),
    nivelesCompletados: count(value.nivelesCompletados),
    siguienteNivelId: nullable(value.siguienteNivelId, text),
    cartasObtenidas: count(value.cartasObtenidas),
    evolucionesObtenidas: count(value.evolucionesObtenidas),
    terminosDesbloqueados: count(value.terminosDesbloqueados),
  };
}

function movement(value: unknown): GemMovement {
  const { id, tipo, cantidad, saldoPosterior, creadoEn, referenciaId, descripcion } = record(value);
  if (!gemMovementTypes.includes(tipo as GemMovement['tipo']) || !Number.isInteger(cantidad)) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return {
    id: text(id),
    tipo: tipo as GemMovement['tipo'],
    cantidad: cantidad as number,
    saldoPosterior: count(saldoPosterior),
    creadoEn: instant(creadoEn),
    referenciaId: nullable(referenciaId, text),
    descripcion: text(descripcion),
  };
}

/** One page of the player's own gem movements, newest first. */
export async function getGemMovements(
  token: string,
  page: { cursor?: string; limit: number },
): Promise<GemMovements> {
  const query = new URLSearchParams({ limit: String(page.limit) });
  if (page.cursor) query.set('cursor', page.cursor);
  const { items, nextCursor } = record(await get(`/me/gem-movements?${query}`, token));
  if (!Array.isArray(items)) throw new EconomyError('UNEXPECTED_RESPONSE');
  return { items: items.map(movement), nextCursor: nullable(nextCursor, text) };
}

/** Message shown with the retry button. Never exposes server details. */
export function economyErrorMessage(error: unknown): string {
  if (!(error instanceof EconomyError)) return 'No pudimos cargar tus datos. Intenta de nuevo.';
  switch (error.code) {
    case 'AUTHENTICATION_REQUIRED':
      return 'Tu sesión ya no es válida. Cierra sesión y vuelve a entrar.';
    case 'RATE_LIMITED':
      return error.retryAfterSeconds
        ? `Hiciste muchas consultas seguidas. Intenta de nuevo en ${error.retryAfterSeconds} s.`
        : 'Hiciste muchas consultas seguidas. Intenta de nuevo en un momento.';
    case 'INVALID_CURSOR':
      return 'La lista cambió. Vuelve a cargarla desde el inicio.';
    case 'NETWORK_ERROR':
      return 'No hay conexión con el servidor. Revisa tu red e intenta de nuevo.';
    case 'API_CONFIGURATION_INVALID':
      return 'La dirección del servidor no es válida. Revisa la configuración de la app.';
    default:
      return 'No pudimos cargar tus datos. Intenta de nuevo.';
  }
}
