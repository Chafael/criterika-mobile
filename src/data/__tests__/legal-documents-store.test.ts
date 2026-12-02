import { EconomyError } from '@/data/economy-api';
import * as legalApi from '@/data/legal-api';
import type { LegalAcceptance, LegalAcceptancesPage } from '@/data/legal-api';
import {
  acceptanceStatus,
  confirmAcceptance,
  dismissAcceptance,
  getLegalState,
  loadMoreAcceptances,
  openLegalDocuments,
  resetLegalDocumentsForTests,
  retryAcceptances,
  retryLegalDocuments,
  setAcceptanceSelection,
  waitSeconds,
  type LiveLegal,
} from '@/data/legal-documents-store';
import type { RegistrationDocuments } from '@/data/registration-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const NOW = Date.parse('2026-11-29T18:00:00Z');
const content =
  '# Documento\n\nTexto publicado por el servidor con la extensión mínima del contrato.';

function documents(version: string, required = true): RegistrationDocuments {
  return {
    terminos: {
      id: `terms-${version}`,
      version,
      contenidoMarkdown: content,
      finalidades: [],
      publicadoEn: '2026-11-01T12:00:00Z',
      requiereNuevaAceptacion: required,
    },
    avisoPrivacidad: {
      id: `notice-${version}`,
      version,
      contenidoMarkdown: content,
      finalidades: [
        { id: 'cuenta', descripcion: 'Cuenta', necesaria: true },
        { id: 'publicidad', descripcion: 'Opcional', necesaria: false },
      ],
      publicadoEn: '2026-11-01T12:00:00Z',
      requiereNuevaAceptacion: required,
    },
  };
}

function accepted(id: string, version: string): LegalAcceptance {
  return {
    id,
    acceptedAt: '2026-11-15T19:00:00Z',
    ip: '192.0.2.10',
    termsVersionId: `terms-${version}`,
    noticeVersionId: `notice-${version}`,
    purposeIds: ['cuenta'],
  };
}

const page = (
  items: LegalAcceptance[],
  nextCursor: string | null = null,
): LegalAcceptancesPage => ({
  items,
  nextCursor,
});
const both = { terms: true, privacy: true };

function live(): LiveLegal {
  const state = getLegalState();
  if (state.mode !== 'live') throw new Error('Se esperaba el estado conectado.');
  return state;
}

describe('Documentos y aceptaciones del perfil', () => {
  let current: jest.SpyInstance;
  let list: jest.SpyInstance;
  let create: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetLegalDocumentsForTests();
    current = jest.spyOn(legalApi, 'getCurrentLegalDocuments');
    list = jest.spyOn(legalApi, 'listMyAcceptances');
    create = jest.spyOn(legalApi, 'createMyAcceptance');
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin sesión del servidor no consulta nada', async () => {
    resetSessionForTests();
    resetLegalDocumentsForTests();

    await openLegalDocuments();

    expect(getLegalState()).toEqual({ mode: 'demo' });
    expect(current).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  describe('consulta', () => {
    it('lee los documentos vigentes y la primera página del historial con el token de la sesión', async () => {
      current.mockResolvedValue(documents('v2'));
      list.mockResolvedValue(page([accepted('a2', 'v2'), accepted('a1', 'v1')], 'c2'));

      await openLegalDocuments();

      expect(list).toHaveBeenCalledWith('token-ana', { limit: 20 });
      expect(live().documents).toMatchObject({ status: 'ready', value: documents('v2') });
      expect(live().history).toMatchObject({ status: 'ready', nextCursor: 'c2' });
      expect(acceptanceStatus(live())).toEqual({ kind: 'current' });
    });

    it('pide nueva aceptación cuando la última no corresponde a las versiones vigentes', async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));

      await openLegalDocuments();

      expect(acceptanceStatus(live())).toEqual({ kind: 'pending', required: true });
    });

    it('distingue una versión nueva que no exige aceptación', async () => {
      current.mockResolvedValue(documents('v3', false));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));

      await openLegalDocuments();

      expect(acceptanceStatus(live())).toEqual({ kind: 'pending', required: false });
    });

    it('no decide nada mientras falta una de las dos consultas', async () => {
      const docs = deferred<RegistrationDocuments>();
      current.mockReturnValue(docs.promise);
      list.mockResolvedValue(page([accepted('a2', 'v2')]));

      const opening = openLegalDocuments();
      await Promise.resolve();

      expect(acceptanceStatus(live())).toEqual({ kind: 'unknown' });
      docs.resolve(documents('v2'));
      await opening;
      expect(acceptanceStatus(live())).toEqual({ kind: 'current' });
    });

    it('un error de documentos conserva el historial y se reintenta por separado', async () => {
      current.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));

      await openLegalDocuments();

      expect(live().documents).toMatchObject({ status: 'error', value: null });
      expect(live().history.status).toBe('ready');
      current.mockResolvedValue(documents('v2'));
      await retryLegalDocuments();
      expect(live().documents.status).toBe('ready');
      expect(list).toHaveBeenCalledTimes(1);
    });

    it('respeta Retry-After de la consulta antes de volver a pedir', async () => {
      current.mockResolvedValue(documents('v2'));
      list.mockRejectedValue(new EconomyError('RATE_LIMITED', 429, 9));

      await openLegalDocuments();
      expect(live().history).toMatchObject({ status: 'error', retryAt: NOW + 9000 });

      await retryAcceptances();
      expect(list).toHaveBeenCalledTimes(1);

      (Date.now as jest.Mock).mockReturnValue(NOW + 9000);
      list.mockResolvedValue(page([]));
      await retryAcceptances();
      expect(list).toHaveBeenCalledTimes(2);
      expect(live().history.status).toBe('ready');
    });

    it('pagina con el cursor de la consulta sin duplicar y reinicia ante INVALID_CURSOR', async () => {
      current.mockResolvedValue(documents('v2'));
      list.mockResolvedValueOnce(page([accepted('a3', 'v2'), accepted('a2', 'v1')], 'c2'));
      await openLegalDocuments();

      list.mockResolvedValueOnce(page([accepted('a2', 'v1'), accepted('a1', 'v0')], null));
      await loadMoreAcceptances();

      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20, cursor: 'c2' });
      expect(live().history.items.map((item) => item.id)).toEqual(['a3', 'a2', 'a1']);
      expect(live().history.nextCursor).toBeNull();

      list.mockResolvedValueOnce(page([accepted('a3', 'v2')], 'c2'));
      await openLegalDocuments();
      list.mockRejectedValueOnce(new EconomyError('INVALID_CURSOR', 400));
      await loadMoreAcceptances();
      expect(live().history).toMatchObject({ more: 'error', items: [accepted('a3', 'v2')] });

      list.mockResolvedValueOnce(page([accepted('a3', 'v2')]));
      await retryAcceptances();
      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
      expect(live().history.more).toBe('idle');
    });
  });

  describe('nueva aceptación', () => {
    beforeEach(async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));
      await openLegalDocuments();
    });

    it('exige las dos casillas antes de enviar', async () => {
      setAcceptanceSelection({ terms: true, privacy: false });
      await confirmAcceptance();
      expect(create).not.toHaveBeenCalled();
    });

    it('acepta exactamente las versiones mostradas y solo las finalidades necesarias', async () => {
      create.mockResolvedValue({ acceptance: accepted('a3', 'v3'), replayed: false });
      list.mockResolvedValue(page([accepted('a3', 'v3'), accepted('a2', 'v2')]));
      setAcceptanceSelection(both);

      await confirmAcceptance();

      expect(create).toHaveBeenCalledWith('token-ana', {
        key: 'key-1',
        body: {
          terminosVersionId: 'terms-v3',
          avisoVersionId: 'notice-v3',
          aceptaTerminos: true,
          reconoceAvisoPresentado: true,
          consienteFinalidadesIds: ['cuenta'],
        },
      });
      expect(live().accept).toMatchObject({ status: 'accepted' });
      expect(live().selection).toEqual({ terms: false, privacy: false });
      // The server is the proof: the history is read again.
      expect(list).toHaveBeenCalledTimes(2);
      expect(acceptanceStatus(live())).toEqual({ kind: 'current' });
    });

    it('un doble toque envía una sola solicitud', async () => {
      const pending = deferred<{ acceptance: LegalAcceptance; replayed: boolean }>();
      create.mockReturnValue(pending.promise);
      setAcceptanceSelection(both);

      const first = confirmAcceptance();
      const second = confirmAcceptance();
      pending.resolve({ acceptance: accepted('a3', 'v3'), replayed: false });
      await Promise.all([first, second]);

      expect(create).toHaveBeenCalledTimes(1);
    });

    it('ante un resultado incierto reintenta con la misma clave y el mismo cuerpo', async () => {
      create.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      setAcceptanceSelection(both);

      await confirmAcceptance();
      expect(live().accept).toMatchObject({ status: 'failed', problem: 'uncertain' });

      create.mockResolvedValueOnce({ acceptance: accepted('a3', 'v3'), replayed: true });
      await confirmAcceptance();

      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
      expect(live().accept).toMatchObject({ status: 'accepted' });
    });

    it('si cambió la publicación vuelve a consultar, muestra lo vigente y pide marcar de nuevo', async () => {
      create.mockRejectedValueOnce(new EconomyError('LEGAL_VERSION_OUTDATED', 409));
      current.mockResolvedValue(documents('v4'));
      setAcceptanceSelection(both);

      await confirmAcceptance();

      expect(live().accept).toMatchObject({ status: 'failed', problem: 'outdated' });
      expect(live().documents.value?.terminos.id).toBe('terms-v4');
      expect(live().selection).toEqual({ terms: false, privacy: false });

      // Nothing is accepted without new checkboxes, and the new intent has its own key.
      await confirmAcceptance();
      expect(create).toHaveBeenCalledTimes(1);
      create.mockResolvedValueOnce({ acceptance: accepted('a4', 'v4'), replayed: false });
      setAcceptanceSelection(both);
      await confirmAcceptance();
      expect(create).toHaveBeenLastCalledWith('token-ana', {
        key: 'key-2',
        body: expect.objectContaining({
          terminosVersionId: 'terms-v4',
          avisoVersionId: 'notice-v4',
        }),
      });
    });

    it('si al volver a consultar cambian las versiones, desmarca las casillas', async () => {
      setAcceptanceSelection(both);
      current.mockResolvedValue(documents('v4'));

      await openLegalDocuments();

      expect(live().selection).toEqual({ terms: false, privacy: false });
    });

    it('un 429 bloquea el reintento hasta que pasa la espera', async () => {
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 5));
      setAcceptanceSelection(both);

      await confirmAcceptance();
      expect(live().accept).toMatchObject({
        status: 'failed',
        problem: 'rate-limited',
        retryAt: NOW + 5000,
      });

      await confirmAcceptance();
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('cerrar el resultado deja el estado en reposo', async () => {
      create.mockRejectedValueOnce(new EconomyError('VALIDATION_FAILED', 422));
      setAcceptanceSelection(both);
      await confirmAcceptance();
      expect(live().accept).toMatchObject({ status: 'failed', problem: 'failed' });

      dismissAcceptance();
      expect(live().accept).toEqual({ status: 'idle' });
    });

    it('cerrar el aviso del 429 no permite reenviar antes de la espera', async () => {
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      setAcceptanceSelection(both);
      await confirmAcceptance();

      dismissAcceptance();
      await confirmAcceptance();
      expect(create).toHaveBeenCalledTimes(1);
      expect(waitSeconds(live().acceptRetryAt)).toBe(60);
      expect(live().selection).toEqual(both);

      setAcceptanceSelection({ terms: false, privacy: false });
      setAcceptanceSelection(both);
      await confirmAcceptance();
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('vencida la espera permite enviar de nuevo', async () => {
      const now = jest.spyOn(Date, 'now');
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      setAcceptanceSelection(both);
      await confirmAcceptance();
      dismissAcceptance();

      now.mockReturnValue(NOW + 61_000);
      create.mockResolvedValueOnce({ acceptance: accepted('a3', 'v3'), replayed: false });
      await confirmAcceptance();

      expect(create).toHaveBeenCalledTimes(2);
      expect(live().acceptRetryAt).toBeNull();
    });
  });

  describe('cambio de cuenta', () => {
    it('descarta respuestas tardías de otra cuenta y empieza limpio en A → B → A', async () => {
      const late = deferred<LegalAcceptancesPage>();
      current.mockResolvedValue(documents('v2'));
      list.mockReturnValueOnce(late.promise);

      const opening = openLegalDocuments();
      startSessionForTests(liveSession('beto'));
      late.resolve(page([accepted('ana-1', 'v2')]));
      await opening;

      expect(live().history).toMatchObject({ status: 'idle', items: [] });

      list.mockResolvedValueOnce(page([accepted('beto-1', 'v2')]));
      await openLegalDocuments();
      expect(list).toHaveBeenLastCalledWith('token-beto', { limit: 20 });
      setAcceptanceSelection(both);

      startSessionForTests(liveSession('ana'));
      expect(live().history.items).toEqual([]);
      expect(live().selection).toEqual({ terms: false, privacy: false });
    });

    it('una aceptación en vuelo de otra cuenta no toca el estado nuevo', async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));
      await openLegalDocuments();
      const pending = deferred<{ acceptance: LegalAcceptance; replayed: boolean }>();
      create.mockReturnValue(pending.promise);
      setAcceptanceSelection(both);

      const accepting = confirmAcceptance();
      startSessionForTests(liveSession('beto'));
      pending.resolve({ acceptance: accepted('a3', 'v3'), replayed: false });
      await accepting;

      expect(live().accept).toEqual({ status: 'idle' });
      expect(list).toHaveBeenCalledTimes(1);
    });

    it('la aceptación pendiente de otra sesión no bloquea la de la nueva', async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));
      await openLegalDocuments();
      const pending = deferred<{ acceptance: LegalAcceptance; replayed: boolean }>();
      create.mockReturnValueOnce(pending.promise);
      setAcceptanceSelection(both);
      const old = confirmAcceptance();

      startSessionForTests(liveSession('beto'));
      await openLegalDocuments();
      setAcceptanceSelection(both);
      create.mockResolvedValueOnce({ acceptance: accepted('b1', 'v3'), replayed: false });
      await confirmAcceptance();

      expect(create).toHaveBeenCalledTimes(2);
      expect(create).toHaveBeenLastCalledWith('token-beto', expect.anything());
      expect(live().accept).toMatchObject({ status: 'accepted' });

      pending.resolve({ acceptance: accepted('a3', 'v3'), replayed: false });
      await old;
      expect(live().accept).toMatchObject({ status: 'accepted', acceptance: { id: 'b1' } });
    });

    it('el final de la promesa vieja no libera la aceptación en curso de la sesión nueva', async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));
      await openLegalDocuments();
      const oldPending = deferred<{ acceptance: LegalAcceptance; replayed: boolean }>();
      const newPending = deferred<{ acceptance: LegalAcceptance; replayed: boolean }>();
      create.mockReturnValueOnce(oldPending.promise).mockReturnValueOnce(newPending.promise);
      setAcceptanceSelection(both);
      const old = confirmAcceptance();

      startSessionForTests(liveSession('beto'));
      await openLegalDocuments();
      setAcceptanceSelection(both);
      const fresh = confirmAcceptance();
      oldPending.resolve({ acceptance: accepted('a3', 'v3'), replayed: false });
      await old;
      const again = confirmAcceptance();

      expect(create).toHaveBeenCalledTimes(2);
      newPending.resolve({ acceptance: accepted('b1', 'v3'), replayed: false });
      await Promise.all([fresh, again]);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it('la espera del 429 de otra sesión no bloquea a la nueva', async () => {
      current.mockResolvedValue(documents('v3'));
      list.mockResolvedValue(page([accepted('a2', 'v2')]));
      await openLegalDocuments();
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      setAcceptanceSelection(both);
      await confirmAcceptance();

      startSessionForTests(liveSession('beto'));
      await openLegalDocuments();
      setAcceptanceSelection(both);
      create.mockResolvedValueOnce({ acceptance: accepted('b1', 'v3'), replayed: false });
      await confirmAcceptance();

      expect(create).toHaveBeenCalledTimes(2);
    });
  });
});
