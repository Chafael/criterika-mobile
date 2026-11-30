import {
  CollectionError,
  getCollectionCard,
  listCollectionCards,
  type CollectionCard,
  type CollectionPage,
} from '@/data/collection-api';
import {
  closeCard,
  ensureCollectionLoaded,
  getCollectionState,
  invalidateCollection,
  loadMoreCards,
  openCard,
  releaseCollection,
  resetCollectionForTests,
  restartCollection,
  retryCollection,
  type LiveCollection,
} from '@/data/collection-store';
import {
  resetSessionForTests,
  restoreSession,
  startSessionForTests,
  type Session,
} from '@/data/session';
import { deferred, sampleCard, samplePage } from '@/test-utils/collection';
import { liveSession } from '@/test-utils/economy';

jest.mock('@/data/collection-api', () => ({
  ...jest.requireActual('@/data/collection-api'),
  listCollectionCards: jest.fn(),
  getCollectionCard: jest.fn(),
}));
jest.mock('@/data/session', () => ({
  ...jest.requireActual('@/data/session'),
  restoreSession: jest.fn(),
}));

const list = jest.mocked(listCollectionCards);
const detail = jest.mocked(getCollectionCard);
const renew = jest.mocked(restoreSession);

function live(): LiveCollection {
  const state = getCollectionState();
  if (state.mode !== 'live') throw new Error('La colección no está conectada.');
  return state;
}

function names() {
  return live().items.map((item) => item.nombre);
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function withToken(session: Session, accessToken: string): Session {
  return { ...session, backend: { ...session.backend!, accessToken } };
}

describe('Estado de la colección', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    resetSessionForTests();
    resetCollectionForTests();
    renew.mockResolvedValue(undefined);
  });

  it('sin sesión del servidor queda en demostración y no consulta', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });

    await ensureCollectionLoaded();

    expect(getCollectionState()).toEqual({ mode: 'demo' });
    expect(list).not.toHaveBeenCalled();
  });

  it('una cuenta sin cartas queda lista y vacía', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockResolvedValue(samplePage([]));

    await ensureCollectionLoaded();

    expect(live()).toMatchObject({ status: 'ready', items: [], nextCursor: null });
    expect(list).toHaveBeenCalledWith('token-ana', { limit: 20 }, expect.any(AbortSignal));
  });

  it('muestra el estado de adquisición y etapa que devuelve el servidor', async () => {
    startSessionForTests(liveSession('ana'));
    const owned = sampleCard(2, { obtenida: true, etapaActual: 2 });
    list.mockResolvedValue(samplePage([sampleCard(1), owned]));

    await ensureCollectionLoaded();

    expect(live().items).toEqual([sampleCard(1), owned]);
  });

  it('una segunda visita no vuelve a consultar', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockResolvedValue(samplePage([sampleCard(1)]));

    await ensureCollectionLoaded();
    await ensureCollectionLoaded();

    expect(list).toHaveBeenCalledTimes(1);
  });

  describe('cursor', () => {
    it('pide la página siguiente con el cursor y agrega sin duplicar', async () => {
      startSessionForTests(liveSession('ana'));
      list
        .mockResolvedValueOnce(samplePage([sampleCard(1), sampleCard(2)], 'c1'))
        .mockResolvedValueOnce(samplePage([sampleCard(2), sampleCard(3)], null));

      await ensureCollectionLoaded();
      await loadMoreCards();

      expect(list).toHaveBeenLastCalledWith(
        'token-ana',
        { cursor: 'c1', limit: 20 },
        expect.any(AbortSignal),
      );
      expect(names()).toEqual(['Carta 1', 'Carta 2', 'Carta 3']);
      expect(live().nextCursor).toBeNull();
    });

    it('un doble toque en "Cargar más" hace una sola solicitud', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'));
      await ensureCollectionLoaded();
      const page = deferred<CollectionPage>();
      list.mockReturnValueOnce(page.promise);

      void loadMoreCards();
      void loadMoreCards();
      page.resolve(samplePage([sampleCard(2)]));
      await flush();

      expect(list).toHaveBeenCalledTimes(2);
    });

    it('un fallo de red en la página siguiente conserva lo cargado y reintenta el mismo cursor', async () => {
      startSessionForTests(liveSession('ana'));
      list
        .mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'))
        .mockRejectedValueOnce(new CollectionError('NETWORK_ERROR'))
        .mockResolvedValueOnce(samplePage([sampleCard(2)]));

      await ensureCollectionLoaded();
      await loadMoreCards();
      expect(live()).toMatchObject({ more: 'error', nextCursor: 'c1' });
      expect(names()).toEqual(['Carta 1']);

      await retryCollection();

      expect(list).toHaveBeenLastCalledWith(
        'token-ana',
        { cursor: 'c1', limit: 20 },
        expect.any(AbortSignal),
      );
      expect(names()).toEqual(['Carta 1', 'Carta 2']);
    });

    it('un cursor inválido no se reintenta: se vuelve a cargar desde el inicio', async () => {
      startSessionForTests(liveSession('ana'));
      list
        .mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'))
        .mockRejectedValueOnce(new CollectionError('INVALID_CURSOR', 400))
        .mockResolvedValueOnce(samplePage([sampleCard(1), sampleCard(2)]));

      await ensureCollectionLoaded();
      await loadMoreCards();
      await retryCollection();
      expect(list).toHaveBeenCalledTimes(2);

      await restartCollection();

      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 }, expect.any(AbortSignal));
      expect(names()).toEqual(['Carta 1', 'Carta 2']);
    });
  });

  describe('errores', () => {
    it('un error de red en la primera página permite reintentar', async () => {
      startSessionForTests(liveSession('ana'));
      list
        .mockRejectedValueOnce(new CollectionError('NETWORK_ERROR'))
        .mockResolvedValueOnce(samplePage([sampleCard(1)]));

      await ensureCollectionLoaded();
      expect(live().status).toBe('error');
      expect(live().error?.code).toBe('NETWORK_ERROR');

      await retryCollection();

      expect(names()).toEqual(['Carta 1']);
    });

    it('después de un 429 no inicia solicitudes antes de Retry-After', async () => {
      jest.useFakeTimers({ now: 1_000_000 });
      startSessionForTests(liveSession('ana'));
      list.mockRejectedValueOnce(new CollectionError('RATE_LIMITED', 429, 10));

      await ensureCollectionLoaded();
      expect(live().retryAt).toBe(1_010_000);
      await retryCollection();
      expect(list).toHaveBeenCalledTimes(1);

      list.mockResolvedValueOnce(samplePage([]));
      jest.setSystemTime(1_010_001);
      await retryCollection();

      expect(list).toHaveBeenCalledTimes(2);
    });

    it('con sesión vencida renueva una vez y repite con el token nuevo', async () => {
      const ana = liveSession('ana');
      startSessionForTests(ana);
      list
        .mockRejectedValueOnce(new CollectionError('AUTHENTICATION_REQUIRED', 401))
        .mockResolvedValueOnce(samplePage([sampleCard(1)]));
      renew.mockImplementation(async () => startSessionForTests(withToken(ana, 'token-nuevo')));

      await ensureCollectionLoaded();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenLastCalledWith('token-nuevo', { limit: 20 }, expect.any(AbortSignal));
      expect(names()).toEqual(['Carta 1']);
    });

    it('si la renovación no da otro token, muestra la sesión vencida sin repetir', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockRejectedValue(new CollectionError('AUTHENTICATION_REQUIRED', 401));

      await ensureCollectionLoaded();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledTimes(1);
      expect(live().error?.code).toBe('AUTHENTICATION_REQUIRED');
    });

    it('si el token renovado también se rechaza, no renueva otra vez', async () => {
      const ana = liveSession('ana');
      startSessionForTests(ana);
      list.mockRejectedValue(new CollectionError('AUTHENTICATION_REQUIRED', 401));
      renew.mockImplementation(async () => startSessionForTests(withToken(ana, 'token-nuevo')));

      await ensureCollectionLoaded();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledTimes(2);
      expect(list).toHaveBeenLastCalledWith('token-nuevo', { limit: 20 }, expect.any(AbortSignal));
      expect(live().error?.code).toBe('AUTHENTICATION_REQUIRED');
    });

    it('si la renovación deja otra cuenta, no repite la consulta con su token', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockRejectedValueOnce(new CollectionError('AUTHENTICATION_REQUIRED', 401));
      renew.mockImplementation(async () => startSessionForTests(liveSession('beto')));

      await ensureCollectionLoaded();

      expect(list).toHaveBeenCalledTimes(1);
      expect(live().status).toBe('idle');
      expect(live().items).toEqual([]);
    });
  });

  describe('detalle', () => {
    it('lee la carta de nuevo del servidor', async () => {
      startSessionForTests(liveSession('ana'));
      const card = sampleCard(1, { obtenida: true, etapaActual: 1 });
      detail.mockResolvedValue(card);

      await openCard(card.id);

      expect(detail).toHaveBeenCalledWith('token-ana', card.id, expect.any(AbortSignal));
      expect(live().detail).toEqual({ status: 'ready', card });
    });

    it('un identificador inexistente queda como error 404', async () => {
      startSessionForTests(liveSession('ana'));
      detail.mockRejectedValue(new CollectionError('RESOURCE_NOT_FOUND', 404));

      await openCard('c0000000-0000-4000-8000-000000000099');

      expect(live().detail).toMatchObject({ status: 'error', error: { code: 'RESOURCE_NOT_FOUND' } });
    });

    it('un detalle que llega después de cerrarlo se descarta', async () => {
      startSessionForTests(liveSession('ana'));
      const pending = deferred<CollectionCard>();
      detail.mockReturnValue(pending.promise);

      const opened = openCard(sampleCard(1).id);
      closeCard();
      pending.resolve(sampleCard(1));
      await opened;

      expect(live().detail).toEqual({ status: 'closed' });
    });
  });

  describe('cuentas y sesión', () => {
    it('una respuesta tardía de A no puebla la colección de B y se cancela', async () => {
      startSessionForTests(liveSession('ana'));
      const pending = deferred<CollectionPage>();
      list.mockReturnValueOnce(pending.promise);
      const loading = ensureCollectionLoaded();
      const signal = list.mock.calls[0][2] as AbortSignal;

      startSessionForTests(liveSession('beto'));
      expect(signal.aborted).toBe(true);
      pending.resolve(samplePage([sampleCard(1, { obtenida: true })]));
      await loading;

      expect(live()).toMatchObject({ status: 'idle', items: [] });
      list.mockResolvedValueOnce(samplePage([]));
      await ensureCollectionLoaded();
      expect(list).toHaveBeenLastCalledWith('token-beto', { limit: 20 }, expect.any(AbortSignal));
      expect(live().items).toEqual([]);
    });

    it('A → B → A empieza de cero y descarta las respuestas de la primera A', async () => {
      const ana = liveSession('ana');
      startSessionForTests(ana);
      const pending = deferred<CollectionPage>();
      list.mockReturnValueOnce(pending.promise);
      const loading = ensureCollectionLoaded();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(ana);
      pending.resolve(samplePage([sampleCard(9)]));
      await loading;

      expect(live()).toMatchObject({ status: 'idle', items: [] });
    });

    it('cerrar sesión vuelve a demostración y borra la colección', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValue(samplePage([sampleCard(1)]));
      await ensureCollectionLoaded();

      resetSessionForTests();

      expect(getCollectionState()).toEqual({ mode: 'demo' });
    });

    it('renovar el token de la misma cuenta conserva la colección', async () => {
      const ana = liveSession('ana');
      startSessionForTests(ana);
      list.mockResolvedValue(samplePage([sampleCard(1)]));
      await ensureCollectionLoaded();

      startSessionForTests(withToken(ana, 'token-nuevo'));

      expect(names()).toEqual(['Carta 1']);
    });
  });

  describe('invalidación después de una compra o recompensa', () => {
    it('si la lista ya se cargó, la vuelve a pedir desde el inicio', async () => {
      startSessionForTests(liveSession('ana'));
      list
        .mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'))
        .mockResolvedValueOnce(samplePage([sampleCard(1, { obtenida: true })]));
      await ensureCollectionLoaded();

      await invalidateCollection();

      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 }, expect.any(AbortSignal));
      expect(live().items).toEqual([sampleCard(1, { obtenida: true })]);
      expect(live().nextCursor).toBeNull();
    });

    it('con un detalle abierto también lo vuelve a leer', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValue(samplePage([]));
      detail
        .mockResolvedValueOnce(sampleCard(1, { obtenida: true }))
        .mockResolvedValueOnce(sampleCard(1, { obtenida: true, etapaActual: 1 }));
      await ensureCollectionLoaded();
      await openCard(sampleCard(1).id);

      await invalidateCollection();

      expect(live().detail).toEqual({
        status: 'ready',
        card: sampleCard(1, { obtenida: true, etapaActual: 1 }),
      });
    });

    it('si la colección no se ha abierto, no consulta hasta la primera visita', async () => {
      startSessionForTests(liveSession('ana'));

      await invalidateCollection();

      expect(list).not.toHaveBeenCalled();
    });

    it('descarta una página en vuelo pedida antes de la invalidación', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'));
      await ensureCollectionLoaded();
      const old = deferred<CollectionPage>();
      list.mockReturnValueOnce(old.promise);
      const more = loadMoreCards();
      list.mockResolvedValueOnce(samplePage([sampleCard(1, { obtenida: true })]));

      await invalidateCollection();
      old.resolve(samplePage([sampleCard(2)]));
      await more;

      expect(names()).toEqual(['Carta 1']);
      expect(live().items[0].obtenida).toBe(true);
    });
  });

  describe('invalidación durante Retry-After', () => {
    const limited = () => new CollectionError('RATE_LIMITED', 429, 30);

    beforeEach(() => {
      jest.useFakeTimers({ now: 1_000_000 });
      startSessionForTests(liveSession('ana'));
    });

    afterEach(() => {
      jest.clearAllTimers();
    });

    it('al terminar el plazo recarga la colección una sola vez', async () => {
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();
      list.mockResolvedValue(samplePage([sampleCard(1, { obtenida: true })]));

      await invalidateCollection();
      expect(live().status).not.toBe('idle');
      await jest.advanceTimersByTimeAsync(30_000);

      expect(list).toHaveBeenCalledTimes(2);
      expect(live().status).toBe('ready');
      expect(names()).toEqual(['Carta 1']);
    });

    it('antes del plazo no consulta aunque se invalide varias veces', async () => {
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();

      await invalidateCollection();
      await jest.advanceTimersByTimeAsync(10_000);
      await invalidateCollection();
      await invalidateCollection();
      await jest.advanceTimersByTimeAsync(19_000);

      expect(list).toHaveBeenCalledTimes(1);
      expect(live().retryAt).toBe(1_030_000);
    });

    it('repetir la invalidación durante la espera no duplica cargas', async () => {
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();
      list.mockResolvedValue(samplePage([sampleCard(1)]));

      await invalidateCollection();
      await invalidateCollection();
      await invalidateCollection();
      await jest.advanceTimersByTimeAsync(31_000);
      await jest.advanceTimersByTimeAsync(120_000);

      expect(list).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('con el detalle abierto conserva cuál era y lo vuelve a leer al terminar el plazo', async () => {
      list.mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'));
      detail.mockResolvedValueOnce(sampleCard(1));
      await ensureCollectionLoaded();
      await openCard(sampleCard(1).id);
      list.mockRejectedValueOnce(limited());
      await loadMoreCards();
      list.mockResolvedValue(samplePage([sampleCard(1, { obtenida: true })]));
      detail.mockResolvedValueOnce(sampleCard(1, { obtenida: true }));

      await invalidateCollection();
      expect(live().detail).toEqual({ status: 'ready', card: sampleCard(1) });
      await jest.advanceTimersByTimeAsync(30_000);

      expect(detail).toHaveBeenCalledTimes(2);
      expect(live().detail).toEqual({ status: 'ready', card: sampleCard(1, { obtenida: true }) });
      expect(names()).toEqual(['Carta 1']);
      expect(live().nextCursor).toBeNull();
    });

    it('si se cierra el detalle durante la espera no lo reabre y se puede abrir otra carta', async () => {
      list.mockResolvedValueOnce(samplePage([sampleCard(1), sampleCard(2)], 'c1'));
      detail.mockResolvedValueOnce(sampleCard(1));
      await ensureCollectionLoaded();
      await openCard(sampleCard(1).id);
      list.mockRejectedValueOnce(limited());
      await loadMoreCards();
      list.mockResolvedValue(samplePage([sampleCard(1), sampleCard(2)], 'c2'));

      await invalidateCollection();
      closeCard();
      await loadMoreCards();
      await jest.advanceTimersByTimeAsync(30_000);

      expect(detail).toHaveBeenCalledTimes(1);
      expect(live().detail).toEqual({ status: 'closed' });
      expect(live().nextCursor).toBe('c2');
      detail.mockResolvedValueOnce(sampleCard(2));
      await openCard(sampleCard(2).id);
      expect(live().detail).toEqual({ status: 'ready', card: sampleCard(2) });
    });

    it('A → B → A antes del plazo no ejecuta la carga diferida de la primera A', async () => {
      const ana = liveSession('ana');
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();
      await invalidateCollection();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(ana);
      await jest.advanceTimersByTimeAsync(31_000);

      expect(list).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
      expect(live()).toMatchObject({ status: 'idle', items: [], retryAt: null });
    });

    it('cerrar sesión antes del plazo cancela la carga diferida', async () => {
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();
      await invalidateCollection();

      resetSessionForTests();
      await jest.advanceTimersByTimeAsync(31_000);

      expect(list).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
      expect(getCollectionState()).toEqual({ mode: 'demo' });
    });

    it('al desmontar durante la espera no deja timers y la siguiente visita espera el plazo', async () => {
      list.mockRejectedValueOnce(limited());
      await ensureCollectionLoaded();
      await invalidateCollection();

      releaseCollection();
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(list).toHaveBeenCalledTimes(1);

      list.mockResolvedValue(samplePage([sampleCard(1)]));
      await ensureCollectionLoaded();
      await ensureCollectionLoaded();
      expect(list).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(20_000);

      expect(list).toHaveBeenCalledTimes(2);
      expect(names()).toEqual(['Carta 1']);
    });
  });

  it('al desmontar cancela lo que está en vuelo y vuelve a cargar en la siguiente visita', async () => {
    startSessionForTests(liveSession('ana'));
    const pending = deferred<CollectionPage>();
    list.mockReturnValueOnce(pending.promise);
    const loading = ensureCollectionLoaded();
    const signal = list.mock.calls[0][2] as AbortSignal;

    releaseCollection();
    pending.resolve(samplePage([sampleCard(1)]));
    await loading;

    expect(signal.aborted).toBe(true);
    expect(live().status).toBe('idle');
    list.mockResolvedValueOnce(samplePage([sampleCard(1)]));
    await ensureCollectionLoaded();
    expect(names()).toEqual(['Carta 1']);
  });
});
