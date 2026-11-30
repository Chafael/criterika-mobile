import { count, EconomyError, record, text } from '@/data/economy-api';
import type { Level, LevelPreview } from '@/data/level-path';
import { playerRequest } from '@/data/player-request';

export const activityLabels = {
  MEMORAMA: 'Memorama',
  SOPA_LETRAS: 'Sopa de letras',
  PREGUNTAS: 'Preguntas',
  CRUCIGRAMA: 'Crucigrama',
  RELACIONAR: 'Relacionar',
} as const;

const unavailableMessages = {
  PRERREQUISITO: 'Completa el nivel anterior para continuar.',
  DESHABILITADO: 'Este nivel está deshabilitado.',
  UNIDAD_DESHABILITADA: 'Esta unidad está deshabilitada.',
  CARTA_NO_DISPONIBLE: 'La carta de este nivel aún no está disponible.',
} as const;

const blockMessages = {
  SIN_VIDAS: 'Necesitas una vida disponible.',
  INTENTO_ACTIVO: 'Ya tienes un intento en curso.',
  SANCION: 'Tu cuenta tiene una restricción para jugar.',
  PRERREQUISITO: unavailableMessages.PRERREQUISITO,
  CONTENIDO_NO_DISPONIBLE: 'El contenido de este nivel no está disponible.',
  ACEPTACION_REQUERIDA: 'Acepta los documentos vigentes para jugar.',
  PRIVACIDAD: 'Tu cuenta tiene una restricción de privacidad.',
  EDAD_NO_ADMITIDA: 'Tu cuenta no cumple el requisito de edad.',
} as const;

export type LearningLevel = Level & { unavailable: string | null };
export type LearningUnit = {
  id: string;
  number: number;
  title: string;
  description: string;
  completed: number;
  levels: LearningLevel[];
};
export type LivePreview = LevelPreview & {
  level: LearningLevel;
  unitId: string;
  canStart: boolean;
  blockers: string[];
  hasActiveAttempt: boolean;
  showReward: boolean;
  cardId: string | null;
};

function invalid(): never {
  throw new EconomyError('UNEXPECTED_RESPONSE');
}

export function isLearningLevelId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function id(value: unknown) {
  return isLearningLevelId(value) ? value : invalid();
}

function bool(value: unknown) {
  return typeof value === 'boolean' ? value : invalid();
}

function list<T>(value: unknown, parse: (item: unknown) => T, min: number, max: number) {
  if (!Array.isArray(value) || value.length < min || value.length > max) return invalid();
  return value.map(parse);
}

function message<T extends Record<string, string>>(messages: T, code: unknown) {
  const key = text(code);
  if (!Object.hasOwn(messages, key)) return invalid();
  return messages[key];
}

function level(value: unknown): LearningLevel {
  const row = record(value);
  const playable = bool(row.disponible);
  const completed = bool(row.completado);
  if (row.tipo !== 'NORMAL' && row.tipo !== 'FINAL_UNIDAD') return invalid();
  return {
    id: id(row.id),
    number: count(row.orden),
    title: text(row.nombre),
    status: completed ? 'completed' : playable ? 'active' : 'locked',
    playable,
    final: row.tipo === 'FINAL_UNIDAD',
    unavailable:
      row.motivoNoDisponible === null ? null : message(unavailableMessages, row.motivoNoDisponible),
  };
}

function unit(value: unknown): LearningUnit {
  const row = record(value);
  const levels = list(row.niveles, level, 1, 100);
  return {
    id: id(row.id),
    number: count(row.orden),
    title: text(row.nombre),
    description: text(row.descripcion),
    completed: count(row.nivelesCompletados, levels.length),
    levels,
  };
}

export async function getLearningUnits(sessionId: string): Promise<LearningUnit[]> {
  const units: LearningUnit[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const page = record(await playerRequest(sessionId, '/learning/path?' + query));
    units.push(...list(page.items, unit, 0, 100));
    if (page.nextCursor === null) return units;
    cursor = text(page.nextCursor);
    if (!cursor || cursor.length > 512 || seenCursors.has(cursor)) return invalid();
    seenCursors.add(cursor);
  } while (cursor);
  return units;
}

export async function getLevelPreview(sessionId: string, levelId: string): Promise<LivePreview> {
  if (!isLearningLevelId(levelId)) throw new EconomyError('RESOURCE_NOT_FOUND', 404);
  const row = record(await playerRequest(sessionId, '/levels/' + levelId));
  const current = level(row.nivel);
  if (current.id !== levelId.toLowerCase()) return invalid();
  const reward = record(row.recompensa);
  const blockers = list(
    row.motivosBloqueo,
    (code) => ({
      code,
      message:
        code === 'CONTENIDO_NO_DISPONIBLE' && current.unavailable
          ? current.unavailable
          : message(blockMessages, code),
    }),
    0,
    10,
  );
  return {
    level: current,
    levelId: current.id,
    unitId: id(row.unidadId),
    canStart: bool(row.puedeIniciar),
    blockers: blockers.map((blocker) => blocker.message),
    hasActiveAttempt: blockers.some((blocker) => blocker.code === 'INTENTO_ACTIVO'),
    activities: list(
      row.actividades,
      (activity) => message(activityLabels, record(activity).tipo),
      3,
      6,
    ),
    rewardGems: count(reward.gemas),
    rewardXp: count(reward.xp),
    showReward: bool(reward.primeraAprobacionPendiente),
    cardId: reward.cartaId === null ? null : id(reward.cartaId),
  };
}

export function learningErrorMessage(error: unknown) {
  if (error instanceof EconomyError) {
    switch (error.code) {
      case 'RESOURCE_NOT_FOUND':
        return 'El nivel ya no está disponible.';
      case 'LEGAL_CONFIGURATION_MISSING':
        return 'La vista previa estará disponible cuando se publiquen los documentos vigentes.';
      case 'NETWORK_ERROR':
        return 'Revisa tu conexión y vuelve a intentar.';
      case 'AUTHENTICATION_REQUIRED':
        return 'Tu sesión venció. Vuelve a iniciar sesión.';
      case 'RATE_LIMITED':
        return 'Hay demasiadas solicitudes. Espera antes de reintentar.';
    }
  }
  return 'No pudimos cargar la información. Inténtalo de nuevo.';
}
