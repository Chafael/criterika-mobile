import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { AppState, type AppStateStatus } from 'react-native';

import Niveles from '@/app/(tabs)/index';
import AttemptHistoryRoute from '@/app/historial';
import LevelScreen from '@/app/nivel/[levelId]';
import AttemptScreen from '@/app/partida/[levelId]';
import { MemoramaGame } from '@/components/activities/memorama-game';
import { clearPlayerSession, savePlayerSession } from '@/data/player-auth';
import { currentSession, resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

jest.mock('expo-secure-store', () => {
  let stored: string | null = null;
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    getItemAsync: jest.fn(async () => stored),
    setItemAsync: jest.fn(async (_key: string, value: string) => {
      stored = value;
    }),
    deleteItemAsync: jest.fn(async () => {
      stored = null;
    }),
  };
});
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));

const uuid = (suffix: number) => '10000000-0000-4000-8000-' + suffix.toString().padStart(12, '0');
const levelId = uuid(1);
const unitId = uuid(2);
const attemptId = uuid(3);
const memory = uuid(4);
const soup = uuid(5);
const crossword = uuid(6);
const kind = [{ tipo: 'MEMORAMA' }, { tipo: 'SOPA_LETRAS' }, { tipo: 'CRUCIGRAMA' }];
const level = {
  id: levelId,
  orden: 1,
  tipo: 'NORMAL',
  nombre: 'Ética aplicada',
  disponible: true,
  completado: false,
  motivoNoDisponible: null,
};
const units = {
  items: [
    {
      id: unitId,
      orden: 1,
      nombre: 'Ética',
      descripcion: 'Fundamentos',
      niveles: [level],
      nivelesCompletados: 0,
    },
  ],
  nextCursor: null,
};
const preview = {
  nivel: level,
  unidadId: unitId,
  actividades: kind,
  motivosBloqueo: [],
  puedeIniciar: true,
  recompensa: { gemas: 150, xp: 100, cartaId: null, primeraAprobacionPendiente: true },
};
const liveAttempt = (execution: string | null, completed: number) => ({
  id: attemptId,
  nivelId: levelId,
  unidadId: unitId,
  estado: execution ? 'EN_CURSO' : 'APROBADO',
  motivoFinalizacion: execution ? null : 'TODAS_SUPERADAS',
  ejecucionActualId: execution,
  actividadesSuperadas: completed,
  totalActividades: 3,
  limiteComunicacionEn: '2026-11-29T21:00:00.000Z',
  iniciadoEn: '2026-11-29T20:59:00.000Z',
  finalizadoEn: execution ? null : '2026-11-29T20:59:59.000Z',
  recompensaOtorgada: execution ? null : { gemas: 150, xp: 100, cartaId: null },
});
const execution = (id: string, tipo: string, rest: object) => ({
  id,
  tipo,
  intentoId: attemptId,
  numero: 1,
  instrucciones: 'Sigue las instrucciones del servidor.',
  criterio: {},
  errores: 0,
  ...rest,
});
const cards = [10, 11, 12, 13].map((n) => ({ id: uuid(n), texto: 'Carta del servidor ' + n }));
const memoryBoard = execution(memory, 'MEMORAMA', {
  tarjetas: cards,
  parejasResueltas: [],
  erroresPermitidos: 4,
});
const parsedMemoryBoard = {
  id: memory,
  type: 'MEMORAMA' as const,
  attemptId,
  number: 1,
  instructions: 'Sigue las instrucciones del servidor.',
  errors: 0,
  cards: [
    { id: cards[0].id, texto: 'Concepto uno' },
    { id: cards[1].id, texto: 'Significado dos' },
    { id: cards[2].id, texto: 'Concepto tres' },
    { id: cards[3].id, texto: 'Significado cuatro' },
  ],
  pairs: [] as [string, string][],
  limit: 4,
};
const answerFeedback = (correct: boolean) => ({
  executionId: memory,
  outcome: 'EN_CURSO' as const,
  errors: correct ? 0 : 1,
  correct,
  explanation: null,
  wrongWords: [],
  wordId: null,
  attempt: {
    id: attemptId,
    levelId,
    unitId,
    status: 'EN_CURSO' as const,
    reason: null,
    executionId: memory,
    completed: 0,
    total: 3,
    startedAt: '2026-11-29T20:59:00.000Z',
    finishedAt: null,
    reward: null,
  },
});
const soupBoard = execution(soup, 'SOPA_LETRAS', {
  filas: 2,
  columnas: 3,
  cuadricula: ['LEY', 'ABC'],
  palabras: [{ id: uuid(20), texto: 'LEY', definicion: 'Norma jurídica' }],
  encontradasIds: [],
});
const crosswordBoard = execution(crossword, 'CRUCIGRAMA', {
  filas: 2,
  columnas: 3,
  mascara: ['...', '...'],
  criterio: { comprobacionesIncorrectasPermitidas: 3 },
  comprobacionesIncorrectas: 0,
  pistas: [
    {
      id: uuid(21),
      numero: 1,
      pista: 'Norma',
      inicio: { fila: 0, columna: 0 },
      orientacion: 'HORIZONTAL',
      longitud: 3,
    },
    {
      id: uuid(22),
      numero: 2,
      pista: 'Principio',
      inicio: { fila: 1, columna: 0 },
      orientacion: 'HORIZONTAL',
      longitud: 3,
    },
  ],
});
const economy = {
  gemas: 150,
  xp: 100,
  vidas: { totales: 5, disponibles: 5, reservadas: 0, maximo: 5, proximaRegeneracionEn: null },
  racha: { dias: 1, ultimaFechaLocalAprobada: null, zonaHoraria: 'UTC' },
  calculadaEn: '2026-11-29T20:00:00.000Z',
};
const progress = {
  unidadesCompletadas: 1,
  nivelesCompletados: 1,
  siguienteNivelId: null,
  cartasObtenidas: 0,
  evolucionesObtenidas: 0,
  terminosDesbloqueados: 0,
};

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false, animation: 'none' }} />,
  index: Niveles,
  'nivel/[levelId]': LevelScreen,
  'partida/[levelId]': AttemptScreen,
  historial: AttemptHistoryRoute,
};
const press = async (name: string | RegExp) =>
  fireEvent.press(await screen.findByRole('button', { name }));
const reply = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  }) as Response;

describe('Juego con el servidor', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    startSessionForTests({
      firstName: 'Ana',
      email: 'ana@example.test',
      backend: {
        usuario: { id: uuid(35), nombre: 'Ana', correo: 'ana@example.test' },
        accessToken: 'access',
        refreshToken: 'refresh',
        accessExpiresIn: 300,
        sessionExpiresAt: '2026-11-29T22:00:00.000Z',
        sessionId: uuid(36),
        tokenType: 'Bearer',
      },
    });
  });
  afterEach(async () => {
    await cleanup();
    await clearPlayerSession();
    resetSessionForTests();
    jest.restoreAllMocks();
    if (original === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = original;
  });
  it('evita iniciar dos veces, recupera una respuesta perdida y muestra la recompensa confirmada', async () => {
    let board: object = memoryBoard;
    let played: ReturnType<typeof liveAttempt> | null = null;
    const writes: { executionId: string; key: string | undefined; body: unknown }[] = [];
    let starts = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, setup) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/me/economy')) return reply(economy);
      if (path.endsWith('/me/progress')) return reply(progress);
      if (path.endsWith('/learning/path')) return reply(units);
      if (path.endsWith('/me/attempts/current')) return reply({ intento: played });
      if (path.endsWith('/me/attempts')) return reply({ items: [], nextCursor: null });
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/levels/' + levelId + '/attempts')) {
        starts += 1;
        played = liveAttempt(memory, 0);
        return reply(played, 201);
      }
      if (path.endsWith('/attempts/' + attemptId)) return reply(played);
      if (path.endsWith('/execution')) return reply(board);
      if (path.endsWith('/answers')) {
        const executionId = path.split('/').at(-2)!;
        const header = setup?.headers as Record<string, string>;
        writes.push({
          executionId,
          key: header['Idempotency-Key'],
          body: JSON.parse(String(setup?.body)),
        });
        if (executionId === memory) {
          board = soupBoard;
          played = liveAttempt(soup, 1);
          if (writes.length === 1) throw new Error('Lost response after commit');
        } else if (executionId === soup) {
          board = crosswordBoard;
          played = liveAttempt(crossword, 2);
        } else {
          played = liveAttempt(null, 3);
        }
        return reply({
          ejecucionEvaluadaId: executionId,
          resultadoEjecucion: 'SUPERADA',
          errores: 0,
          intento: played,
          retroalimentacion: {
            tipo:
              executionId === memory
                ? 'MEMORAMA'
                : executionId === soup
                  ? 'SOPA_LETRAS'
                  : 'CRUCIGRAMA',
            correcta: true,
            palabraId: uuid(20),
            palabrasIncorrectasIds: [],
          },
        });
      }
      throw new Error('unexpected ' + path);
    });
    await renderRouter(routes);
    await press(/Nivel 1: Ética aplicada/);
    await press('Ir al nivel');
    const start = await screen.findByRole('button', { name: 'Jugar' });
    expect(screen.queryByRole('button', { name: 'Ver último resultado' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Volver al camino' })).toBeNull();
    await act(async () => {
      const first = fireEvent.press(start);
      const second = fireEvent.press(start);
      await Promise.all([first, second]);
    });
    expect(screen.queryByText(/recompensas son de prueba/)).toBeNull();
    await press('Carta oculta 1');
    await press('Carta oculta 2');
    expect(screen.getByText('Carta del servidor 10')).toBeOnTheScreen();
    expect(screen.getByText('Carta del servidor 11')).toBeOnTheScreen();
    await press('Confirmar operación pendiente');
    expect(writes[0].key).toBeTruthy();
    expect(starts).toBe(1);
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[0].body).toEqual({ tipo: 'MEMORAMA', tarjetasIds: [cards[0].id, cards[1].id] });
    await press('Siguiente actividad');
    await press('Y, fila 1, columna 3');
    await press('L, fila 1, columna 1');
    await press('Comprobar palabra');
    await press('Siguiente actividad');
    for (const letter of 'LEY') await press('Letra ' + letter);
    await press('Pista 2, Principio');
    for (const letter of 'PAZ') await press('Letra ' + letter);
    await press('Comprobar');
    expect(await screen.findByRole('header', { name: '¡Nivel superado!' })).toBeOnTheScreen();
    expect(writes[2].body).toEqual({
      tipo: 'SOPA_LETRAS',
      inicio: { fila: 0, columna: 2 },
      fin: { fila: 0, columna: 0 },
    });
    expect(writes[3].body).toEqual({
      tipo: 'CRUCIGRAMA',
      respuestas: [
        { palabraId: uuid(21), texto: 'LEY' },
        { palabraId: uuid(22), texto: 'PAZ' },
      ],
    });
    expect(screen.getByText('+150')).toBeOnTheScreen();
    expect(screen.getByText('+100')).toBeOnTheScreen();
  });

  it('mantiene visible un par incorrecto hasta continuar y permite elegir otro par', async () => {
    const submit = jest.fn();
    const clearFeedback = jest.fn();
    const renderGame = (
      feedback: ReturnType<typeof answerFeedback> | null,
      pairs: [string, string][] = [],
    ) => (
      <MemoramaGame
        execution={1}
        wide={false}
        remote={{
          board: { ...parsedMemoryBoard, pairs },
          blocked: false,
          feedback,
          clearFeedback,
          submit,
        }}
      />
    );
    const { rerender } = await render(renderGame(null));

    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 1' }));
    await fireEvent.press(screen.getByRole('button', { name: /Concepto uno/ }));
    expect(submit).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 2' }));
    expect(screen.getByText('Concepto uno')).toBeOnTheScreen();
    expect(screen.getByText('Significado dos')).toBeOnTheScreen();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith({
      tipo: 'MEMORAMA',
      tarjetasIds: [cards[0].id, cards[1].id],
    });
    expect(screen.getByRole('button', { name: 'Carta oculta 3' })).toBeDisabled();

    await rerender(renderGame(answerFeedback(false)));
    expect(screen.getByText('Concepto uno')).toBeOnTheScreen();
    expect(screen.getByText('Significado dos')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar resolución' }));
    await rerender(renderGame(null));
    expect(clearFeedback).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Concepto uno')).toBeNull();
    expect(screen.queryByText('Significado dos')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 3' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 4' }));
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenLastCalledWith({
      tipo: 'MEMORAMA',
      tarjetasIds: [cards[2].id, cards[3].id],
    });
  });

  it('conserva una pareja confirmada y deshabilitada después del feedback del servidor', async () => {
    const submit = jest.fn();
    const clearFeedback = jest.fn();
    const renderGame = (
      feedback: ReturnType<typeof answerFeedback> | null,
      pairs: [string, string][] = [],
    ) => (
      <MemoramaGame
        execution={1}
        wide={false}
        remote={{
          board: { ...parsedMemoryBoard, pairs },
          blocked: false,
          feedback,
          clearFeedback,
          submit,
        }}
      />
    );
    const { rerender } = await render(renderGame(null));

    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 1' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Carta oculta 2' }));
    await rerender(renderGame(answerFeedback(true), [[cards[0].id, cards[1].id]]));
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar resolución' }));
    await rerender(renderGame(null, [[cards[0].id, cards[1].id]]));

    expect(screen.getAllByRole('button', { name: /Pareja encontrada/ })).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Concepto uno.*Pareja encontrada/ })).toBeDisabled();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(clearFeedback).toHaveBeenCalledTimes(1);
  });

  it('avisa cuando la API todavía no tiene intentos y no inicia una partida de demostración', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/learning/path')) return reply(units);
      if (path.endsWith('/me/attempts/current')) return reply({}, 404);
      throw new Error('unexpected ' + path);
    });
    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El servidor todavía no tiene disponible este flujo de juego.',
    );
    expect(screen.queryByRole('button', { name: 'Jugar' })).toBeNull();
    expect(fetcher.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });

  it('consulta el estado confirmado al volver del segundo plano y muestra el vencimiento', async () => {
    let notify: (state: AppStateStatus) => void = () => undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      notify = handler;
      return { remove: jest.fn() };
    });
    let expired = false;
    let pings = 0;
    const terminal = {
      ...liveAttempt(null, 0),
      estado: 'ABANDONADO',
      motivoFinalizacion: 'TIMEOUT',
      recompensaOtorgada: null,
    };
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/learning/path')) return reply(units);
      if (path.endsWith('/me/economy')) return reply(economy);
      if (path.endsWith('/me/progress')) return reply(progress);
      if (path.endsWith('/me/attempts/current'))
        return reply({ intento: expired ? null : liveAttempt(memory, 0) });
      if (path.endsWith('/attempts/' + attemptId))
        return reply(expired ? terminal : liveAttempt(memory, 0));
      if (path.endsWith('/heartbeats')) {
        pings += 1;
        return reply({ intentoId: attemptId, estado: 'EN_CURSO' });
      }
      if (path.endsWith('/execution')) return reply(memoryBoard);
      throw new Error('unexpected ' + path);
    });
    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    expect(await screen.findByRole('button', { name: 'Carta oculta 1' })).toBeOnTheScreen();
    expect(pings).toBe(1);
    await act(() => notify('background'));
    expired = true;
    await act(() => notify('active'));
    expect(await screen.findByRole('header', { name: 'El intento venció' })).toBeOnTheScreen();
    expect(pings).toBe(1);
    expect(
      fetcher.mock.calls.some(([url]) => String(url).endsWith('/levels/' + levelId + '/attempts')),
    ).toBe(false);
  });

  it('conserva la recuperación del tablero cuando el heartbeat posterior responde EN_CURSO', async () => {
    let notify: (state: AppStateStatus) => void = () => undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      notify = handler;
      return { remove: jest.fn() };
    });
    let pings = 0;
    let executions = 0;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/me/attempts/current')) return reply({ intento: liveAttempt(memory, 0) });
      if (path.endsWith('/attempts/' + attemptId)) return reply(liveAttempt(memory, 0));
      if (path.endsWith('/heartbeats')) {
        pings += 1;
        return reply({ intentoId: attemptId, estado: 'EN_CURSO' });
      }
      if (path.endsWith('/execution')) {
        executions += 1;
        if (executions <= 2) throw new Error('network unavailable');
        return reply(memoryBoard);
      }
      throw new Error('unexpected ' + path);
    });

    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Carta oculta 1' })).toBeNull();

    await act(() => notify('background'));
    await act(() => notify('active'));
    await waitFor(() => expect(pings).toBe(2));
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeOnTheScreen();

    await press('Reintentar');
    expect(await screen.findByRole('button', { name: 'Carta oculta 1' })).toBeOnTheScreen();
    expect(fetcher.mock.calls.filter(([url, init]) =>
      String(url).endsWith('/answers') && init?.method === 'POST',
    )).toHaveLength(0);
  });

  it('recupera la nueva actividad tras fallo de carga sin reenviar la respuesta confirmada', async () => {
    let current = liveAttempt(memory, 0);
    let pings = 0;
    let executions = 0;
    const answers: object[] = [];
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/me/attempts/current')) return reply({ intento: null });
      if (path.endsWith('/me/attempts')) return reply({ items: [], nextCursor: null });
      if (path.endsWith('/levels/' + levelId + '/attempts')) return reply(current, 201);
      if (path.endsWith('/attempts/' + attemptId)) return reply(current);
      if (path.endsWith('/heartbeats')) {
        pings += 1;
        return reply({ intentoId: attemptId, estado: 'EN_CURSO' });
      }
      if (path.endsWith('/execution')) {
        executions += 1;
        if (current.ejecucionActualId === memory) return reply(memoryBoard);
        if (executions === 2) throw new Error('next board unavailable');
        return reply(soupBoard);
      }
      if (path.endsWith('/answers')) {
        const body = JSON.parse(String(init?.body)) as object;
        answers.push(body);
        current = liveAttempt(soup, 1);
        return reply({
          ejecucionEvaluadaId: memory,
          resultadoEjecucion: 'EN_CURSO',
          errores: 0,
          intento: current,
          retroalimentacion: { tipo: 'MEMORAMA', correcta: true },
        });
      }
      throw new Error('unexpected ' + path);
    });

    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    await press('Jugar');
    await press('Carta oculta 1');
    await press('Carta oculta 2');
    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    expect(answers).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled());

    await press('Reintentar');
    expect(await screen.findByRole('button', { name: 'Y, fila 1, columna 3' })).toBeOnTheScreen();
    expect(answers).toHaveLength(1);
    expect(pings).toBe(1);
    expect(fetcher.mock.calls.filter(([url, init]) =>
      String(url).endsWith('/levels/' + levelId + '/attempts') && init?.method === 'POST',
    )).toHaveLength(1);
  });

  it('sigue el cursor del historial y abre el detalle por identificador', async () => {
    const second = { ...liveAttempt(null, 3), id: uuid(40) };
    const requests: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/learning/path')) return reply(units);
      if (url.pathname.endsWith('/me/attempts')) {
        requests.push(url.search);
        return url.searchParams.has('cursor')
          ? reply({ items: [second], nextCursor: null })
          : reply({ items: [liveAttempt(null, 3)], nextCursor: 'pagina.firma' });
      }
      if (url.pathname.endsWith('/attempts/' + second.id)) {
        requests.push(url.pathname);
        return reply(second);
      }
      throw new Error('unexpected ' + url.pathname);
    });
    await renderRouter(routes, { initialUrl: '/historial' });
    await press('Página siguiente');
    await press(/Ética aplicada\. Aprobado/);
    expect(await screen.findByText('150 gemas · 100 XP')).toBeOnTheScreen();
    expect(requests).toEqual([
      '?limit=20',
      '?limit=20&cursor=pagina.firma',
      '/api/v1/attempts/' + second.id,
    ]);
  });

  it('reanuda después de salir, conserva los pares y valida preguntas y relaciones en el servidor', async () => {
    const questionExecution = uuid(41);
    const matchingExecution = uuid(42);
    const options = [
      { id: uuid(43), texto: 'Conservar evidencia' },
      { id: uuid(44), texto: 'Ocultarla' },
    ];
    const left = [
      { id: uuid(45), texto: 'Principio' },
      { id: uuid(46), texto: 'Deber' },
    ];
    const right = [
      { id: uuid(47), texto: 'Responsabilidad' },
      { id: uuid(48), texto: 'Obligación' },
    ];
    const questions = execution(questionExecution, 'PREGUNTAS', {
      preguntaActual: {
        id: uuid(49),
        enunciado: '¿Qué debe hacerse?',
        opciones: options,
        pista: null,
      },
      preguntasRespondidas: 0,
      totalPreguntas: 1,
      aciertosMinimos: 1,
    });
    const matching = execution(matchingExecution, 'RELACIONAR', {
      izquierda: left,
      derecha: right,
      criterio: { erroresPermitidos: 3 },
      asociacionesResueltas: [{ izquierdaId: left[1].id, derechaId: right[1].id }],
    });
    const blockedPreview = { ...preview, puedeIniciar: false, motivosBloqueo: ['INTENTO_ACTIVO'] };
    const writes: unknown[] = [];
    let board = {
      ...memoryBoard,
      parejasResueltas: [[cards[0].id, cards[1].id]],
    } as object;
    let current = liveAttempt(memory, 0);
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/learning/path')) return reply(units);
      if (path.endsWith('/me/economy')) return reply(economy);
      if (path.endsWith('/me/progress')) return reply(progress);
      if (path.endsWith('/levels/' + levelId)) return reply(blockedPreview);
      if (path.endsWith('/me/attempts/current')) return reply({ intento: current });
      if (path.endsWith('/attempts/' + attemptId)) return reply(current);
      if (path.endsWith('/heartbeats'))
        return reply({ intentoId: attemptId, estado: current.estado });
      if (path.endsWith('/execution')) return reply(board);
      if (path.endsWith('/answers')) {
        const body = JSON.parse(String(init?.body));
        const executionId = current.ejecucionActualId;
        writes.push(body);
        if (body.tipo === 'MEMORAMA') {
          current = liveAttempt(questionExecution, 1);
          board = questions;
        } else if (body.tipo === 'PREGUNTAS') {
          current = liveAttempt(matchingExecution, 2);
          board = matching;
        } else {
          current = liveAttempt(null, 3);
        }
        return reply({
          ejecucionEvaluadaId: executionId,
          resultadoEjecucion: 'SUPERADA',
          errores: 0,
          intento: current,
          retroalimentacion: {
            tipo: body.tipo,
            correcta: true,
            explicacion: 'La opción es correcta.',
          },
        });
      }
      throw new Error('unexpected ' + path);
    });
    const navigation = await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    expect(await screen.findAllByRole('button', { name: /Pareja encontrada/ })).toHaveLength(2);
    await press('Volver al camino y retomar después');
    await waitFor(() => expect(navigation.getPathname()).toBe('/'));
    await press(/Nivel 1: Ética aplicada/);
    await press('Ver intento en curso');
    expect(await screen.findAllByRole('button', { name: /Pareja encontrada/ })).toHaveLength(2);
    await press('Carta oculta 3');
    await press('Carta oculta 4');
    await press('Siguiente actividad');
    await fireEvent.press(await screen.findByRole('radio', { name: options[0].texto }));
    await press('Confirmar respuesta');
    expect(screen.getByText('¿Qué debe hacerse?')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: options[0].texto })).toBeDisabled();
    const questionFeedbackModal = screen.getByTestId('question-feedback-modal');
    expect(questionFeedbackModal.props.visible).toBe(true);
    await fireEvent.press(screen.getByTestId('question-feedback-next'));
    await fireEvent.press(await screen.findByRole('radio', { name: left[0].texto }));
    await fireEvent.press(await screen.findByRole('radio', { name: right[0].texto }));
    await press('Comprobar relación');
    expect(await screen.findByRole('header', { name: '¡Nivel superado!' })).toBeOnTheScreen();
    expect(writes).toEqual([
      { tipo: 'MEMORAMA', tarjetasIds: [cards[2].id, cards[3].id] },
      { tipo: 'PREGUNTAS', preguntaId: uuid(49), opcionId: options[0].id },
      { tipo: 'RELACIONAR', izquierdaId: left[0].id, derechaId: right[0].id },
    ]);
  });

  it('descarta la respuesta de juego si cambia la cuenta durante la consulta', async () => {
    let finishOld: (value: Response) => void = () => undefined;
    const late = new Promise<Response>((resolve) => {
      finishOld = resolve;
    });
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      const authorization = new Headers(init?.headers).get('Authorization');
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/me/attempts/current'))
        return authorization === 'Bearer access' ? late : reply({ intento: null });
      if (path.endsWith('/me/attempts')) return reply({ items: [], nextCursor: null });
      if (path.endsWith('/learning/path')) return reply(units);
      throw new Error('unexpected ' + path);
    });
    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    await waitFor(() =>
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/me/attempts/current'))).toBe(
        true,
      ),
    );
    await act(() => startSessionForTests(liveSession('beto')));
    expect(await screen.findByRole('button', { name: 'Jugar' })).toBeOnTheScreen();
    await act(() => finishOld(reply({ intento: liveAttempt(memory, 0) })));
    expect(screen.queryByRole('button', { name: 'Carta oculta 1' })).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/attempts/' + attemptId))).toBe(
      false,
    );
  });

  it('una sesión revocada ejecuta el refresh real y bloquea las escrituras de juego', async () => {
    const revoked = liveSession('revocada');
    await savePlayerSession(revoked.backend!);
    startSessionForTests(revoked);
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/levels/' + levelId)) return reply(preview);
      if (path.endsWith('/me/attempts/current'))
        return reply({ code: 'AUTHENTICATION_REQUIRED' }, 401);
      if (path.endsWith('/auth/refresh'))
        return reply({ code: 'AUTHENTICATION_REQUIRED' }, 401);
      throw new Error('unexpected ' + path);
    });

    await renderRouter(routes, { initialUrl: '/partida/' + levelId });
    await waitFor(() => expect(currentSession()).toBeNull());
    const refreshes = fetcher.mock.calls.filter(([url]) =>
      String(url).endsWith('/auth/refresh'),
    );
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0][1]?.method).toBe('POST');
    expect(fetcher.mock.calls.filter(([url, options]) =>
      String(url).includes('/attempts') && options?.method === 'POST',
    )).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Jugar' })).toBeNull();
  });
});
