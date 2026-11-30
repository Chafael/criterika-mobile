import {
  count,
  economyErrorMessage,
  EconomyError,
  instant,
  record,
  text,
} from '@/data/economy-api';
import { activityLabels } from '@/data/learning-path-api';
import { playerRequest } from '@/data/player-request';

export type GameType = keyof typeof activityLabels;
export const attemptStatuses = [
  'EN_CURSO',
  'APROBADO',
  'FALLIDO',
  'ABANDONADO',
  'CANCELADO',
] as const;
const outcomes = ['EN_CURSO', 'SUPERADA', 'FALLIDA'] as const;
export type GameCoordinate = { fila: number; columna: number };
export type GameAnswer =
  | { tipo: 'MEMORAMA'; tarjetasIds: [string, string] }
  | { tipo: 'SOPA_LETRAS'; inicio: GameCoordinate; fin: GameCoordinate }
  | { tipo: 'CRUCIGRAMA'; respuestas: { palabraId: string; texto: string }[] }
  | { tipo: 'PREGUNTAS'; preguntaId: string; opcionId: string }
  | { tipo: 'RELACIONAR'; izquierdaId: string; derechaId: string };
export type GameClue = {
  id: string;
  numero: number;
  pista: string;
  inicio: GameCoordinate;
  orientacion: 'HORIZONTAL' | 'VERTICAL';
  longitud: number;
};
type ApiPrimitive = string | number | boolean | null;

function invalid(): never {
  throw new EconomyError('UNEXPECTED_RESPONSE');
}
function oneOf<T extends ApiPrimitive>(value: unknown, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) return invalid();
  return value as T;
}
function id(value: unknown): string {
  const s = text(value);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)) return invalid();
  return s;
}
function bool(value: unknown) {
  return oneOf(value, [true, false]);
}
function optional<T>(value: unknown, parse: (value: unknown) => T) {
  return value === null ? null : parse(value);
}
function list<T>(value: unknown, parse: (value: unknown) => T, min = 0, max = 100) {
  if (!Array.isArray(value) || value.length < min || value.length > max) return invalid();
  return value.map(parse);
}
function type(value: unknown): GameType {
  return oneOf(value, Object.keys(activityLabels) as GameType[]);
}
function coordinate(value: unknown) {
  const { fila, columna } = record(value);
  return { fila: count(fila, 19), columna: count(columna, 19) };
}
function item(value: unknown) {
  const row = record(value);
  return { id: id(row.id), texto: text(row.texto) };
}
function association(value: unknown) {
  const row = record(value);
  return { izquierdaId: id(row.izquierdaId), derechaId: id(row.derechaId) };
}
export function parseAttempt(value: unknown) {
  const row = record(value);
  const status = oneOf(row.estado, attemptStatuses);
  const executionId = optional(row.ejecucionActualId, id);
  const completed = count(row.actividadesSuperadas, 6);
  const total = count(row.totalActividades, 6);
  const reward = optional(row.recompensaOtorgada, (value) => {
    const reward = record(value);
    return {
      gems: count(reward.gemas),
      xp: count(reward.xp),
      cardId: optional(reward.cartaId, id),
    };
  });
  if (
    (status === 'EN_CURSO') !== Boolean(executionId) ||
    (status === 'APROBADO') !== Boolean(reward) ||
    total < 3 ||
    completed > total
  )
    return invalid();
  return {
    id: id(row.id),
    levelId: id(row.nivelId),
    unitId: id(row.unidadId),
    status,
    reason: optional(row.motivoFinalizacion, text),
    executionId,
    completed,
    total,
    startedAt: instant(row.iniciadoEn),
    finishedAt: optional(row.finalizadoEn, instant),
    reward,
  };
}
export type GameAttempt = ReturnType<typeof parseAttempt>;

export function parseExecution(value: unknown) {
  const row = record(value);
  const base = {
    id: id(row.id),
    attemptId: id(row.intentoId),
    number: count(row.numero, 3),
    instructions: text(row.instrucciones),
    errors: count(row.errores),
  };
  const game = type(row.tipo);
  const criteria = record(row.criterio);
  switch (game) {
    case 'MEMORAMA':
      return {
        ...base,
        type: game,
        cards: list(row.tarjetas, item, 4, 24),
        pairs: list(row.parejasResueltas, (value) => list(value, id, 2, 2), 0, 12),
        limit: count(row.erroresPermitidos, 60),
      };
    case 'RELACIONAR':
      return {
        ...base,
        type: game,
        left: list(row.izquierda, item, 2, 12),
        right: list(row.derecha, item, 2, 12),
        solved: list(row.asociacionesResueltas, association, 0, 12),
        limit: count(criteria.erroresPermitidos, 20),
      };
    case 'PREGUNTAS': {
      const q = record(row.preguntaActual);
      return {
        ...base,
        type: game,
        question: {
          id: id(q.id),
          title: text(q.enunciado),
          options: list(q.opciones, item, 2, 6),
          hint: optional(q.pista, text),
        },
        answered: count(row.preguntasRespondidas, 29),
        total: count(row.totalPreguntas, 30),
        required: count(row.aciertosMinimos, 30),
      };
    }
    case 'SOPA_LETRAS':
    case 'CRUCIGRAMA': {
      const height = count(row.filas, 20);
      const width = count(row.columnas, 20);
      if (height < 2 || width < 2) return invalid();
      const grid = list(
        game === 'SOPA_LETRAS' ? row.cuadricula : row.mascara,
        (entry) => {
          const line = text(entry);
          if (
            line.length !== width ||
            !(game === 'SOPA_LETRAS' ? /^[A-ZÑ]+$/ : /^[.#]+$/).test(line)
          )
            return invalid();
          return line;
        },
        height,
        height,
      );
      if (game === 'SOPA_LETRAS') {
        return {
          ...base,
          type: game,
          grid,
          words: list(
            row.palabras,
            (value) => ({
              ...item(value),
              definition: optional(record(value).definicion, text),
            }),
            1,
            20,
          ),
          found: list(row.encontradasIds, id, 0, 20),
        };
      }
      return {
        ...base,
        type: game,
        grid,
        checks: count(row.comprobacionesIncorrectas, 11),
        limit: count(criteria.comprobacionesIncorrectasPermitidas, 10),
        clues: list(
          row.pistas,
          (value): GameClue => {
            const clue = record(value);
            const inicio = coordinate(clue.inicio);
            const orientacion = oneOf(clue.orientacion, ['HORIZONTAL', 'VERTICAL'] as const);
            const longitud = count(clue.longitud, 20);
            if (
              longitud < 2 ||
              inicio.fila >= height ||
              inicio.columna >= width ||
              (orientacion === 'HORIZONTAL'
                ? inicio.columna + longitud > width
                : inicio.fila + longitud > height)
            )
              return invalid();
            return {
              id: id(clue.id),
              numero: count(clue.numero, 40),
              pista: text(clue.pista),
              inicio,
              orientacion,
              longitud,
            };
          },
          2,
          20,
        ),
      };
    }
  }
}
export type GameExecution = ReturnType<typeof parseExecution>;

export function parseAnswerResult(value: unknown) {
  const row = record(value);
  const feedback = record(row.retroalimentacion);
  const game = type(feedback.tipo);
  return {
    executionId: id(row.ejecucionEvaluadaId),
    outcome: oneOf(row.resultadoEjecucion, outcomes),
    errors: count(row.errores),
    correct: bool(feedback.correcta),
    explanation: game === 'PREGUNTAS' ? text(feedback.explicacion) : null,
    wrongWords: game === 'CRUCIGRAMA' ? list(feedback.palabrasIncorrectasIds, id, 0, 20) : [],
    wordId: game === 'SOPA_LETRAS' ? optional(feedback.palabraId, id) : null,
    attempt: parseAttempt(row.intento),
  };
}
export type GameAnswerResult = ReturnType<typeof parseAnswerResult>;

export async function getRewardCardName(sessionId: string, cardId: string) {
  const row = record(await playerRequest(sessionId, '/collection/cards/' + id(cardId)));
  if (id(row.id) !== cardId || !bool(row.obtenida)) return invalid();
  return text(row.nombre);
}

export async function getCurrentAttempt(sessionId: string) {
  return optional(
    record(await playerRequest(sessionId, '/me/attempts/current')).intento,
    parseAttempt,
  );
}
export type AttemptStatus = (typeof attemptStatuses)[number];

export async function getAttemptHistory(
  sessionId: string,
  options: { limit?: number; levelId?: string; status?: AttemptStatus; cursor?: string } = {},
) {
  const limit = options.limit ?? 20;
  const query = new URLSearchParams({ limit: String(limit) });
  if (options.levelId) query.set('nivelId', id(options.levelId));
  if (options.status) query.set('estado', options.status);
  if (options.cursor) query.set('cursor', options.cursor);
  const page = record(await playerRequest(sessionId, '/me/attempts?' + query));
  const items = list(page.items, parseAttempt, 0, limit);
  const nextCursor = optional(page.nextCursor, text);
  if (
    nextCursor !== null &&
    (!nextCursor || nextCursor.length > 512 || nextCursor === options.cursor)
  )
    return invalid();
  return { items, nextCursor };
}

export async function getLatestAttempt(sessionId: string, levelId: string) {
  const { items } = await getAttemptHistory(sessionId, { limit: 1, levelId });
  return items[0] ?? null;
}
export async function getAttempt(sessionId: string, attemptId: string) {
  const attempt = parseAttempt(await playerRequest(sessionId, '/attempts/' + id(attemptId)));
  if (attempt.id !== attemptId) return invalid();
  return attempt;
}
export async function getExecution(sessionId: string, attempt: GameAttempt) {
  const execution = parseExecution(
    await playerRequest(sessionId, '/attempts/' + id(attempt.id) + '/execution'),
  );
  if (execution.id !== attempt.executionId || execution.attemptId !== attempt.id) return invalid();
  return execution;
}
export async function heartbeat(sessionId: string, attemptId: string) {
  const answer = record(
    await playerRequest(sessionId, '/attempts/' + id(attemptId) + '/heartbeats', {
      method: 'POST',
    }),
  );
  if (id(answer.intentoId) !== attemptId) return invalid();
  return oneOf(answer.estado, attemptStatuses);
}
export async function startAttempt(sessionId: string, levelId: string, key: string, zone: string) {
  const attempt = parseAttempt(
    await playerRequest(sessionId, '/levels/' + id(levelId) + '/attempts', {
      method: 'POST',
      idempotencyKey: key,
      body: { zonaHoraria: zone },
    }),
  );
  if (attempt.levelId !== levelId) return invalid();
  return attempt;
}
export async function abandonAttempt(sessionId: string, attemptId: string, key: string) {
  const attempt = parseAttempt(
    await playerRequest(sessionId, '/attempts/' + id(attemptId) + '/abandonments', {
      method: 'POST',
      idempotencyKey: key,
    }),
  );
  if (attempt.id !== attemptId || attempt.status === 'EN_CURSO') return invalid();
  return attempt;
}
export async function answerAttempt(
  sessionId: string,
  attemptId: string,
  executionId: string,
  key: string,
  body: GameAnswer,
) {
  const result = parseAnswerResult(
    await playerRequest(
      sessionId,
      '/attempts/' + id(attemptId) + '/executions/' + id(executionId) + '/answers',
      { method: 'POST', idempotencyKey: key, body },
    ),
  );
  if (result.attempt.id !== attemptId || result.executionId !== executionId) return invalid();
  return result;
}

export function gameplayError(error: unknown) {
  if (error instanceof EconomyError) {
    switch (error.code) {
      case 'RESOURCE_NOT_FOUND':
        return 'El servidor todavía no tiene disponible este flujo de juego.';
      case 'ACCEPTANCE_REQUIRED':
        return 'Debes aceptar los documentos vigentes antes de iniciar.';
      case 'ACCOUNT_RESTRICTED':
        return 'Tu cuenta tiene una restricción para jugar.';
      case 'LEVEL_UNAVAILABLE':
        return 'El nivel aún no está disponible.';
      case 'OTHER_INTENT':
        return 'Vuelve al nivel anterior para confirmar la operación pendiente.';
      case 'VALIDATION_FAILED':
        return 'La selección no es válida. Revisa tu respuesta.';
    }
  }
  return economyErrorMessage(error);
}
