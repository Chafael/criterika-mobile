import type { Economy, GemMovement, ProgressSummary } from '@/data/economy-api';
import type { Session } from '@/data/session';

/** A session that came from the real registration, as session.ts stores it. */
export function liveSession(id: string): Session {
  return {
    email: `${id}@example.test`,
    firstName: id,
    backend: {
      accessToken: `token-${id}`,
      refreshToken: 'refresh',
      accessExpiresIn: 900,
      sessionExpiresAt: '2099-01-01T00:00:00.000Z',
      sessionId: `session-${id}`,
      tokenType: 'Bearer',
      usuario: { id, nombre: id, correo: `${id}@example.test` },
    },
  };
}

export const sampleEconomy: Economy = {
  gemas: 450,
  xp: 350,
  vidas: {
    totales: 5,
    disponibles: 4,
    reservadas: 1,
    maximo: 5,
    proximaRegeneracionEn: '2026-11-15T19:42:10Z',
  },
  racha: { dias: 3, ultimaFechaLocalAprobada: '2026-11-15', zonaHoraria: 'America/Mexico_City' },
  calculadaEn: '2026-11-15T19:00:00Z',
};

export const sampleProgress: ProgressSummary = {
  unidadesCompletadas: 1,
  nivelesCompletados: 7,
  siguienteNivelId: null,
  cartasObtenidas: 2,
  evolucionesObtenidas: 1,
  terminosDesbloqueados: 5,
};

export function sampleMovement(n: number, cantidad = 150): GemMovement {
  return {
    id: `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    tipo: cantidad >= 0 ? 'RECOMPENSA_NIVEL' : 'COMPRA_VIDAS',
    cantidad,
    saldoPosterior: 450,
    creadoEn: '2026-11-15T19:00:00Z',
    referenciaId: null,
    descripcion: `Movimiento ${n}`,
  };
}
