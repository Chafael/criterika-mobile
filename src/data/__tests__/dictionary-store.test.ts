import {
  DictionaryError,
  getDictionaryTerm,
  listDictionaryTerms,
  type DictionaryPage,
  type DictionaryTerm,
} from '@/data/dictionary-api';
import {
  applyFilters,
  clearFilters,
  closeTerm,
  ensureDictionaryLoaded,
  getDictionaryState,
  loadMoreTerms,
  openTerm,
  resetDictionaryForTests,
  restartDictionary,
  retryDictionary,
  setDraftFilters,
  type LiveDictionary,
} from '@/data/dictionary-store';
import {
  resetSessionForTests,
  restoreSession,
  startSessionForTests,
  type Session,
} from '@/data/session';
import { liveSession } from '@/test-utils/economy';
import { deferred, samplePage, sampleTerm } from '@/test-utils/dictionary';

jest.mock('@/data/dictionary-api', () => ({
  ...jest.requireActual('@/data/dictionary-api'),
  listDictionaryTerms: jest.fn(),
  getDictionaryTerm: jest.fn(),
}));
jest.mock('@/data/session', () => ({
  ...jest.requireActual('@/data/session'),
  restoreSession: jest.fn(),
}));

const list = jest.mocked(listDictionaryTerms);
const detail = jest.mocked(getDictionaryTerm);
const renew = jest.mocked(restoreSession);

function live(): LiveDictionary {
  const state = getDictionaryState();
  if (state.mode !== 'live') throw new Error('El diccionario no está conectado.');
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

describe('Estado del diccionario', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    resetSessionForTests();
    resetDictionaryForTests();
    renew.mockResolvedValue(undefined);
  });

  it('sin sesión del servidor queda en demostración y no consulta', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });

    await ensureDictionaryLoaded();

    expect(getDictionaryState()).toEqual({ mode: 'demo' });
    expect(list).not.toHaveBeenCalled();
  });

  describe('Listado', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    it('carga la primera página una sola vez y distingue el catálogo vacío', async () => {
      list.mockResolvedValue(samplePage([]));

      await Promise.all([ensureDictionaryLoaded(), ensureDictionaryLoaded()]);
      await ensureDictionaryLoaded();

      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledWith('token-ana', { limit: 20 });
      expect(live()).toMatchObject({ status: 'ready', items: [], applied: { q: '', categoria: '' } });
    });

    it('escribir no consulta; buscar aplica los filtros recortados y exactos', async () => {
      list.mockResolvedValue(samplePage([]));
      await ensureDictionaryLoaded();

      setDraftFilters({ q: ' sesgo ' });
      setDraftFilters({ categoria: 'Ética' });
      expect(list).toHaveBeenCalledTimes(1);

      await applyFilters();

      expect(list).toHaveBeenLastCalledWith('token-ana', {
        q: 'sesgo',
        categoria: 'Ética',
        limit: 20,
      });
      expect(live().applied).toEqual({ q: 'sesgo', categoria: 'Ética' });
    });

    it('no envía un filtro inválido y lo marca en el borrador', async () => {
      list.mockResolvedValue(samplePage([sampleTerm(1)]));
      await ensureDictionaryLoaded();

      setDraftFilters({ q: 'a'.repeat(121) });
      await applyFilters();

      expect(list).toHaveBeenCalledTimes(1);
      expect(live().draftError).toBe('TOO_LONG');
      expect(names()).toEqual(['Término 1']);
    });

    it('limpiar filtros vacía el borrador y consulta sin filtros', async () => {
      list.mockResolvedValue(samplePage([]));
      setDraftFilters({ q: 'x', categoria: 'Ley' });
      await applyFilters();

      await clearFilters();

      expect(live().draft).toEqual({ q: '', categoria: '' });
      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
    });

    it('un error inicial se reintenta y no muestra términos', async () => {
      list.mockRejectedValueOnce(new DictionaryError('NETWORK_ERROR'));
      await ensureDictionaryLoaded();
      expect(live()).toMatchObject({ status: 'error', items: [] });

      list.mockResolvedValueOnce(samplePage([sampleTerm(1)]));
      await retryDictionary();

      expect(live()).toMatchObject({ status: 'ready', error: null });
      expect(names()).toEqual(['Término 1']);
    });

    it('un fallo al cambiar de filtro no deja la lista anterior como si fuera del nuevo', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)]));
      await ensureDictionaryLoaded();

      list.mockRejectedValueOnce(new DictionaryError('INTERNAL_ERROR', 500));
      setDraftFilters({ categoria: 'Ley' });
      await applyFilters();

      expect(live()).toMatchObject({ status: 'error', items: [], applied: { categoria: 'Ley' } });
    });

    it('cargar más agrega la página siguiente con el mismo filtro y evita duplicados por ID', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1), sampleTerm(2)], 'c1'));
      setDraftFilters({ q: 'dat' });
      await applyFilters();

      list.mockResolvedValueOnce(samplePage([sampleTerm(2), sampleTerm(3)], null));
      await loadMoreTerms();

      expect(list).toHaveBeenLastCalledWith('token-ana', { q: 'dat', cursor: 'c1', limit: 20 });
      expect(names()).toEqual(['Término 1', 'Término 2', 'Término 3']);
      expect(live().nextCursor).toBeNull();
    });

    it('un fallo de cargar más conserva la lista y el cursor, y reintenta esa página', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      await ensureDictionaryLoaded();

      list.mockRejectedValueOnce(new DictionaryError('NETWORK_ERROR'));
      await loadMoreTerms();

      expect(live()).toMatchObject({ status: 'ready', more: 'error', nextCursor: 'c1' });
      expect(names()).toEqual(['Término 1']);

      list.mockResolvedValueOnce(samplePage([sampleTerm(2)], null));
      await retryDictionary();

      expect(list).toHaveBeenLastCalledWith('token-ana', { cursor: 'c1', limit: 20 });
      expect(names()).toEqual(['Término 1', 'Término 2']);
      expect(live()).toMatchObject({ more: 'idle', moreError: null });
    });
  });

  describe('Concurrencia', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    it('un doble toque en buscar o en cargar más hace una sola solicitud', async () => {
      const first = deferred<DictionaryPage>();
      list.mockReturnValueOnce(first.promise);
      setDraftFilters({ q: 'a' });
      void applyFilters();
      void applyFilters();
      expect(list).toHaveBeenCalledTimes(1);
      first.resolve(samplePage([sampleTerm(1)], 'c1'));
      await flush();

      const more = deferred<DictionaryPage>();
      list.mockReturnValueOnce(more.promise);
      void loadMoreTerms();
      void loadMoreTerms();
      expect(list).toHaveBeenCalledTimes(2);
      more.resolve(samplePage([sampleTerm(2)]));
      await flush();
      expect(names()).toEqual(['Término 1', 'Término 2']);
    });

    it('una respuesta tardía de un filtro anterior no sustituye a la vigente', async () => {
      const old = deferred<DictionaryPage>();
      list.mockReturnValueOnce(old.promise);
      setDraftFilters({ q: 'viejo' });
      void applyFilters();

      list.mockResolvedValueOnce(samplePage([sampleTerm(2, { nombre: 'Nuevo' })]));
      setDraftFilters({ q: 'nuevo' });
      await applyFilters();

      old.resolve(samplePage([sampleTerm(1, { nombre: 'Viejo' })]));
      await flush();

      expect(names()).toEqual(['Nuevo']);
      expect(live()).toMatchObject({ status: 'ready', applied: { q: 'nuevo' } });
    });

    it('una página adicional tardía no se mezcla con un filtro nuevo', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      await ensureDictionaryLoaded();
      const more = deferred<DictionaryPage>();
      list.mockReturnValueOnce(more.promise);
      void loadMoreTerms();

      list.mockResolvedValueOnce(samplePage([sampleTerm(5)]));
      setDraftFilters({ categoria: 'Ley' });
      await applyFilters();
      more.resolve(samplePage([sampleTerm(2)]));
      await flush();

      expect(names()).toEqual(['Término 5']);
    });

    it('al cerrar sesión limpia listado, detalle, filtros y cursor', async () => {
      list.mockResolvedValue(samplePage([sampleTerm(1)], 'c1'));
      detail.mockResolvedValue(sampleTerm(1));
      setDraftFilters({ q: 'x' });
      await applyFilters();
      await openTerm(sampleTerm(1).id);

      // The store only observes the session becoming null, as signOut() leaves it.
      resetSessionForTests();
      expect(getDictionaryState()).toEqual({ mode: 'demo' });

      startSessionForTests(liveSession('ana'));
      expect(live()).toMatchObject({
        draft: { q: '' },
        applied: { q: '' },
        items: [],
        nextCursor: null,
        detail: { status: 'closed' },
      });
    });

    it('al cambiar de jugador descarta la respuesta en vuelo de la cuenta anterior', async () => {
      const fromAna = deferred<DictionaryPage>();
      list.mockReturnValueOnce(fromAna.promise);
      void ensureDictionaryLoaded();

      startSessionForTests(liveSession('beto'));
      list.mockResolvedValueOnce(samplePage([sampleTerm(9, { nombre: 'De Beto' })]));
      await ensureDictionaryLoaded();
      fromAna.resolve(samplePage([sampleTerm(1, { nombre: 'De Ana' })]));
      await flush();

      expect(list).toHaveBeenLastCalledWith('token-beto', { limit: 20 });
      expect(names()).toEqual(['De Beto']);
    });

    it('A → B → A: la respuesta vieja de A no aparece en la nueva sesión de A', async () => {
      const oldAna = deferred<DictionaryPage>();
      list.mockReturnValueOnce(oldAna.promise);
      void ensureDictionaryLoaded();
      const oldDetail = deferred<DictionaryTerm>();
      detail.mockReturnValueOnce(oldDetail.promise);
      void openTerm(sampleTerm(1).id);

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      expect(live()).toMatchObject({ status: 'idle', items: [], detail: { status: 'closed' } });

      const freshAna = deferred<DictionaryPage>();
      list.mockReturnValueOnce(freshAna.promise);
      void ensureDictionaryLoaded();
      oldAna.resolve(samplePage([sampleTerm(1, { nombre: 'Vieja' })]));
      oldDetail.resolve(sampleTerm(1, { nombre: 'Vieja' }));
      await flush();

      expect(live()).toMatchObject({ status: 'loading', items: [], detail: { status: 'closed' } });
      freshAna.resolve(samplePage([sampleTerm(2, { nombre: 'Vigente' })]));
      await flush();
      expect(names()).toEqual(['Vigente']);
    });

    it('renovar el token de la misma cuenta conserva el listado', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)]));
      await ensureDictionaryLoaded();

      startSessionForTests(withToken(liveSession('ana'), 'token-nuevo'));

      expect(names()).toEqual(['Término 1']);
    });
  });

  describe('Cursor inválido y límite de frecuencia', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    it('INVALID_CURSOR no reintenta solo; reiniciar pide la primera página sin cursor', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      setDraftFilters({ q: 'x' });
      await applyFilters();
      list.mockRejectedValueOnce(new DictionaryError('INVALID_CURSOR', 400));
      await loadMoreTerms();
      await flush();

      expect(list).toHaveBeenCalledTimes(2);
      expect(live()).toMatchObject({ more: 'error', moreError: { code: 'INVALID_CURSOR' } });

      await retryDictionary();
      expect(list).toHaveBeenCalledTimes(2);

      list.mockResolvedValueOnce(samplePage([sampleTerm(3)]));
      await restartDictionary();

      expect(list).toHaveBeenLastCalledWith('token-ana', { q: 'x', limit: 20 });
      expect(names()).toEqual(['Término 3']);
      expect(live().moreError).toBeNull();
    });

    it('un doble toque en reiniciar hace una sola solicitud', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)]));
      await ensureDictionaryLoaded();
      const page = deferred<DictionaryPage>();
      list.mockReturnValueOnce(page.promise);

      void restartDictionary();
      void restartDictionary();

      expect(list).toHaveBeenCalledTimes(2);
      page.resolve(samplePage([]));
      await flush();
    });

    it('un 429 bloquea nuevas solicitudes hasta que pasa Retry-After', async () => {
      jest.useFakeTimers({ now: 1_000_000 });
      list.mockRejectedValueOnce(new DictionaryError('RATE_LIMITED', 429, 30));
      await ensureDictionaryLoaded();
      expect(live()).toMatchObject({ status: 'error', retryAt: 1_030_000 });

      await retryDictionary();
      setDraftFilters({ q: 'x' });
      await applyFilters();
      expect(list).toHaveBeenCalledTimes(1);

      jest.setSystemTime(1_030_001);
      list.mockResolvedValueOnce(samplePage([]));
      await retryDictionary();

      expect(list).toHaveBeenCalledTimes(2);
      expect(live().retryAt).toBeNull();
    });
  });

  describe('Sesión vencida', () => {
    it('renueva la sesión una vez y repite la consulta con el token nuevo', async () => {
      startSessionForTests(liveSession('ana'));
      renew.mockImplementation(async () => {
        startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
      });
      list
        .mockRejectedValueOnce(new DictionaryError('AUTHENTICATION_REQUIRED', 401))
        .mockResolvedValueOnce(samplePage([sampleTerm(1)]));

      await ensureDictionaryLoaded();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenLastCalledWith('token-renovado', { limit: 20 });
      expect(names()).toEqual(['Término 1']);
    });

    it('si el 401 se repite tras renovar, pide acceso de nuevo sin datos de demostración', async () => {
      startSessionForTests(liveSession('ana'));
      renew.mockImplementation(async () => {
        startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
      });
      list.mockRejectedValue(new DictionaryError('AUTHENTICATION_REQUIRED', 401));

      await ensureDictionaryLoaded();

      expect(list).toHaveBeenCalledTimes(2);
      expect(renew).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({
        status: 'error',
        items: [],
        error: { code: 'AUTHENTICATION_REQUIRED' },
      });
    });

    it('si la renovación no da un token nuevo no repite la consulta', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockRejectedValue(new DictionaryError('AUTHENTICATION_REQUIRED', 401));

      await ensureDictionaryLoaded();

      expect(list).toHaveBeenCalledTimes(1);
      expect(live().error?.code).toBe('AUTHENTICATION_REQUIRED');
    });

    it('la sesión de desarrollo no intenta renovar', async () => {
      startSessionForTests({ ...liveSession('ana'), development: true });
      list.mockRejectedValue(new DictionaryError('AUTHENTICATION_REQUIRED', 401));

      await ensureDictionaryLoaded();

      expect(renew).not.toHaveBeenCalled();
    });
  });

  describe('Detalle', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    it('abre el detalle y al cerrarlo conserva la consulta y la lista', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      setDraftFilters({ q: 'tér' });
      await applyFilters();
      detail.mockResolvedValueOnce(sampleTerm(1));

      await openTerm(sampleTerm(1).id);
      expect(live().detail).toEqual({ status: 'ready', term: sampleTerm(1) });

      closeTerm();
      expect(live()).toMatchObject({
        detail: { status: 'closed' },
        applied: { q: 'tér' },
        draft: { q: 'tér' },
        nextCursor: 'c1',
      });
      expect(names()).toEqual(['Término 1']);
      expect(list).toHaveBeenCalledTimes(1);
    });

    it('un 404 deja el detalle en error sin rellenar el término', async () => {
      detail.mockRejectedValueOnce(new DictionaryError('RESOURCE_NOT_FOUND', 404));

      await openTerm(sampleTerm(1).id);

      expect(live().detail).toMatchObject({
        status: 'error',
        id: sampleTerm(1).id,
        error: { code: 'RESOURCE_NOT_FOUND' },
      });
    });

    it('un detalle tardío de otro término no reemplaza al abierto', async () => {
      const first = deferred<DictionaryTerm>();
      detail.mockReturnValueOnce(first.promise);
      void openTerm(sampleTerm(1).id);
      detail.mockResolvedValueOnce(sampleTerm(2));
      await openTerm(sampleTerm(2).id);

      first.resolve(sampleTerm(1));
      await flush();

      expect(live().detail).toEqual({ status: 'ready', term: sampleTerm(2) });
    });
  });
});
