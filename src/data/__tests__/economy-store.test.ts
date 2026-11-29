import { act, renderHook } from '@testing-library/react-native';

import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import {
  getEconomyState,
  refreshEconomy,
  resetEconomyForTests,
  useEconomy,
} from '@/data/economy-store';
import { resetSessionForTests, signOut, startSessionForTests } from '@/data/session';
import * as playerAuth from '@/data/player-auth';

jest.mock('@/data/economy-api', () => {
  const actual = jest.requireActual('@/data/economy-api');
  return { ...actual, getEconomy: jest.fn(), getProgress: jest.fn() };
});

const economyOf = getEconomy as jest.MockedFunction<typeof getEconomy>;
const progressOf = getProgress as jest.MockedFunction<typeof getProgress>;

const economy = {
  gemas: 450,
  xp: 100,
  vidas: { totales: 5, disponibles: 5, reservadas: 0, maximo: 5, proximaRegeneracionEn: null },
  racha: { dias: 3, ultimaFechaLocalAprobada: '2026-11-15', zonaHoraria: 'America/Mexico_City' },
  calculadaEn: '2026-11-15T19:00:00Z',
};
const progress = {
  unidadesCompletadas: 0,
  nivelesCompletados: 1,
  siguienteNivelId: null,
  cartasObtenidas: 0,
  evolucionesObtenidas: 0,
  terminosDesbloqueados: 0,
};

function liveSession(id: string, accessToken = `token-${id}`) {
  return {
    email: `${id}@example.test`,
    firstName: id,
    backend: {
      accessToken,
      refreshToken: 'refresh',
      accessExpiresIn: 900,
      sessionExpiresAt: '2099-01-01T00:00:00.000Z',
      sessionId: `session-${id}`,
      tokenType: 'Bearer' as const,
      usuario: { id, nombre: id, correo: `${id}@example.test` },
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe('Origen compartido de economía', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSessionForTests();
    resetEconomyForTests();
    economyOf.mockResolvedValue(economy);
    progressOf.mockResolvedValue(progress);
  });

  it('sin sesión real está en modo demo y no consulta el servidor', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });

    await refreshEconomy();

    expect(getEconomyState()).toEqual({ mode: 'demo' });
    expect(economyOf).not.toHaveBeenCalled();
  });

  it('carga economía y progreso con el token de la sesión', async () => {
    startSessionForTests(liveSession('ana'));

    await refreshEconomy();

    expect(economyOf).toHaveBeenCalledWith('token-ana');
    expect(progressOf).toHaveBeenCalledWith('token-ana');
    expect(getEconomyState()).toMatchObject({
      mode: 'live',
      status: 'ready',
      economy,
      progress,
      error: null,
    });
  });

  it('todas las vistas leen el mismo estado y una sola consulta en curso', async () => {
    startSessionForTests(liveSession('ana'));
    const first = await renderHook(() => useEconomy());
    const second = await renderHook(() => useEconomy());

    await act(async () => {
      await Promise.all([refreshEconomy(), refreshEconomy()]);
    });

    expect(economyOf).toHaveBeenCalledTimes(1);
    expect(first.result.current).toBe(second.result.current);
    expect(first.result.current).toMatchObject({ status: 'ready', economy });
  });

  it('al volver a la vista no repite la consulta reciente, pero el reintento sí', async () => {
    startSessionForTests(liveSession('ana'));
    await refreshEconomy();
    await refreshEconomy();
    expect(economyOf).toHaveBeenCalledTimes(1);

    await refreshEconomy({ force: true });
    expect(economyOf).toHaveBeenCalledTimes(2);
  });

  it('se refresca de nuevo cuando la consulta ya no es reciente', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy();

    now.mockReturnValue(1_000_000 + 60_000);
    economyOf.mockResolvedValue({ ...economy, gemas: 500 });
    await refreshEconomy();

    expect(getEconomyState()).toMatchObject({ economy: { gemas: 500 } });
    now.mockRestore();
  });

  it('un error no deja datos de demostración', async () => {
    startSessionForTests(liveSession('ana'));
    economyOf.mockRejectedValue(new EconomyError('NETWORK_ERROR'));

    await refreshEconomy();

    const state = getEconomyState();
    expect(state).toMatchObject({ mode: 'live', status: 'error', economy: null, progress: null });
    expect(state.mode === 'live' && state.error?.code).toBe('NETWORK_ERROR');
  });

  it('un error al refrescar conserva los últimos datos del servidor y avisa', async () => {
    startSessionForTests(liveSession('ana'));
    await refreshEconomy();
    economyOf.mockRejectedValue(new EconomyError('RATE_LIMITED', 429, 30));

    await refreshEconomy({ force: true });

    expect(getEconomyState()).toMatchObject({
      status: 'error',
      economy,
      error: expect.objectContaining({ retryAfterSeconds: 30 }),
    });
  });

  it('se limpia al cerrar sesión', async () => {
    const session = liveSession('ana');
    startSessionForTests(session);
    await refreshEconomy();
    const refresh = jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockResolvedValue(session.backend);
    const logout = jest.spyOn(playerAuth, 'logoutPlayer').mockResolvedValue();
    try {
      await signOut();
      expect(getEconomyState()).toEqual({ mode: 'demo' });
    } finally {
      refresh.mockRestore();
      logout.mockRestore();
    }
  });

  it('al cambiar de cuenta descarta los datos y la respuesta en curso de la anterior', async () => {
    startSessionForTests(liveSession('ana'));
    const pending = deferred<typeof economy>();
    economyOf.mockReturnValueOnce(pending.promise);
    const loading = refreshEconomy();

    startSessionForTests(liveSession('beto'));
    expect(getEconomyState()).toMatchObject({ mode: 'live', status: 'idle', economy: null });

    pending.resolve({ ...economy, gemas: 999 });
    await loading;

    expect(getEconomyState()).toMatchObject({ status: 'idle', economy: null });
    await refreshEconomy();
    expect(economyOf).toHaveBeenLastCalledWith('token-beto');
    expect(getEconomyState()).toMatchObject({ status: 'ready', economy: { gemas: 450 } });
  });

  it('A → B → A descarta la respuesta y el error que pidió la primera sesión de A', async () => {
    startSessionForTests(liveSession('ana'));
    const answer = deferred<typeof economy>();
    const failing = deferred<typeof economy>();
    economyOf.mockReturnValueOnce(answer.promise);
    const first = refreshEconomy();
    startSessionForTests(liveSession('beto'));
    startSessionForTests(liveSession('ana'));
    economyOf.mockReturnValueOnce(failing.promise);
    const second = refreshEconomy();

    answer.resolve({ ...economy, gemas: 999 });
    await first;
    expect(getEconomyState()).toMatchObject({ status: 'loading', economy: null });

    failing.resolve({ ...economy, gemas: 500 });
    await second;
    expect(getEconomyState()).toMatchObject({ status: 'ready', economy: { gemas: 500 } });
  });
});
