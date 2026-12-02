import { EconomyError } from '@/data/economy-api';
import * as legalApi from '@/data/legal-api';
import * as privacyApi from '@/data/privacy-api';
import type { PrivacyCase, PrivacyHelp, PrivacyRequestBody } from '@/data/privacy-api';
import {
  dismissPrivacyMessage,
  dismissPrivacySubmission,
  getPrivacyState,
  loadMorePrivacyRequests,
  openPrivacyCenter,
  openPrivacyForm,
  openPrivacyRequest,
  resetPrivacyForTests,
  retryPrivacyHelp,
  retryPrivacyRequests,
  sendPrivacyMessage,
  submitPrivacyRequest,
  waitSeconds,
  type LivePrivacy,
} from '@/data/privacy-store';
import type { RegistrationDocuments } from '@/data/registration-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const NOW = Date.parse('2026-11-29T18:00:00Z');

const help: PrivacyHelp = {
  responsible: 'Criterika S.A. de C.V.',
  contact: 'privacidad@criterika.test',
  identityInstructions: 'Responde desde el correo de tu cuenta.',
  retentionPolicyUrl: 'https://criterika.test/retencion',
  noticeVersionId: 'notice-1',
};

function privacyCase(id: string, change: Partial<PrivacyCase> = {}): PrivacyCase {
  return {
    id,
    folio: id,
    type: 'ACCESO',
    state: 'RECIBIDA',
    scope: 'TODOS_MIS_DATOS',
    description: 'Quiero conocer mis datos.',
    createdAt: '2026-11-15T19:00:00Z',
    responseDueAt: '2026-12-05T19:00:00Z',
    executionDueAt: null,
    identityVerified: false,
    resolution: null,
    completedAt: null,
    version: 1,
    corrections: [],
    purposeIds: [],
    messages: [],
    ...change,
  };
}

const body: PrivacyRequestBody = {
  tipo: 'ACCESO',
  alcance: 'TODOS_MIS_DATOS',
  descripcion: 'Quiero conocer mis datos.',
};

const receipt = {
  id: 'r1',
  folio: 'r1',
  state: 'RECIBIDA' as const,
  createdAt: '2026-11-29T18:00:00Z',
  responseDueAt: '2026-12-19T18:00:00Z',
  message: 'Recibimos tu solicitud.',
};

const sentMessage = { id: 'm1', createdAt: '2026-11-29T18:00:00Z', text: 'Aclaración' };

function live(): LivePrivacy {
  const state = getPrivacyState();
  if (state.mode !== 'live') throw new Error('Se esperaba el estado conectado.');
  return state;
}

describe('Centro de privacidad del perfil', () => {
  let getHelp: jest.SpyInstance;
  let list: jest.SpyInstance;
  let detail: jest.SpyInstance;
  let create: jest.SpyInstance;
  let message: jest.SpyInstance;
  let documents: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetPrivacyForTests();
    getHelp = jest.spyOn(privacyApi, 'getPrivacyHelp').mockResolvedValue(help);
    list = jest
      .spyOn(privacyApi, 'listMyPrivacyRequests')
      .mockResolvedValue({ items: [], nextCursor: null });
    detail = jest.spyOn(privacyApi, 'getMyPrivacyRequest');
    create = jest.spyOn(privacyApi, 'createMyPrivacyRequest');
    message = jest.spyOn(privacyApi, 'addMyPrivacyMessage');
    documents = jest.spyOn(legalApi, 'getCurrentLegalDocuments');
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin sesión del servidor no consulta nada', async () => {
    resetSessionForTests();
    resetPrivacyForTests();

    await openPrivacyCenter();

    expect(getPrivacyState()).toEqual({ mode: 'demo' });
    expect(getHelp).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  describe('ayuda y listado', () => {
    it('lee la ayuda real y la primera página con el token de la sesión', async () => {
      list.mockResolvedValue({ items: [privacyCase('p2'), privacyCase('p1')], nextCursor: 'c2' });

      await openPrivacyCenter();

      expect(list).toHaveBeenCalledWith('token-ana', { limit: 20 });
      expect(live().help).toMatchObject({ status: 'ready', value: help });
      expect(live().requests).toMatchObject({ status: 'ready', nextCursor: 'c2' });
      expect(live().requests.items.map((item) => item.id)).toEqual(['p2', 'p1']);
    });

    it('un 503 de la ayuda queda como error sin datos inventados y se puede reintentar', async () => {
      getHelp.mockRejectedValueOnce(new EconomyError('LEGAL_CONFIGURATION_MISSING', 503));

      await openPrivacyCenter();

      expect(live().help).toMatchObject({ status: 'error', value: null });
      expect(live().help.error?.code).toBe('LEGAL_CONFIGURATION_MISSING');

      await retryPrivacyHelp();
      expect(live().help).toMatchObject({ status: 'ready', value: help });
    });

    it('respeta Retry-After antes de volver a consultar', async () => {
      list.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 8));

      await openPrivacyCenter();
      expect(live().requests).toMatchObject({ status: 'error', retryAt: NOW + 8000 });

      await retryPrivacyRequests();
      expect(list).toHaveBeenCalledTimes(1);

      jest.spyOn(Date, 'now').mockReturnValue(NOW + 8000);
      await retryPrivacyRequests();
      expect(list).toHaveBeenCalledTimes(2);
      expect(live().requests.status).toBe('ready');
    });

    it('agrega la página siguiente sin repetir y reinicia ante un cursor inválido', async () => {
      list.mockResolvedValueOnce({ items: [privacyCase('p2')], nextCursor: 'c2' });
      await openPrivacyCenter();

      list.mockRejectedValueOnce(new EconomyError('INVALID_CURSOR', 400));
      await loadMorePrivacyRequests();
      expect(live().requests).toMatchObject({ more: 'error', items: [privacyCase('p2')] });

      list.mockResolvedValueOnce({ items: [privacyCase('p3')], nextCursor: null });
      await retryPrivacyRequests();
      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
      expect(live().requests.items.map((item) => item.id)).toEqual(['p3']);
    });

    it('descarta una respuesta tardía de otra cuenta (A → B → A)', async () => {
      const late = deferred<privacyApi.PrivacyCasesPage>();
      list.mockReturnValueOnce(late.promise);
      const opening = openPrivacyCenter();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      late.resolve({ items: [privacyCase('ajeno')], nextCursor: null });
      await opening;

      expect(live().requests.items).toEqual([]);
    });
  });

  describe('detalle', () => {
    it('lee el expediente propio y descarta el de un identificador anterior', async () => {
      const first = deferred<PrivacyCase>();
      detail.mockReturnValueOnce(first.promise).mockResolvedValueOnce(privacyCase('p2'));

      const a = openPrivacyRequest('p1');
      await openPrivacyRequest('p2');
      first.resolve(privacyCase('p1'));
      await a;

      expect(detail).toHaveBeenCalledWith('token-ana', 'p2');
      expect(live().detail).toMatchObject({
        requestId: 'p2',
        status: 'ready',
        value: { id: 'p2' },
      });
    });

    it('un expediente ajeno o inexistente queda como no encontrado', async () => {
      detail.mockRejectedValue(new EconomyError('RESOURCE_NOT_FOUND', 404));

      await openPrivacyRequest('otro');

      expect(live().detail).toMatchObject({ status: 'error', value: null });
      expect(live().detail.error?.code).toBe('RESOURCE_NOT_FOUND');
    });
  });

  describe('alta', () => {
    it('envía una sola vez ante doble toque y vuelve a leer el listado', async () => {
      const pending = deferred<{ receipt: typeof receipt; replayed: boolean }>();
      create.mockReturnValue(pending.promise);

      const first = submitPrivacyRequest(body);
      const second = submitPrivacyRequest(body);
      expect(live().create.status).toBe('submitting');
      pending.resolve({ receipt, replayed: false });
      await Promise.all([first, second]);

      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith('token-ana', { key: 'key-1', body });
      expect(live().create).toEqual({ status: 'created', receipt });
      expect(list).toHaveBeenCalledTimes(1);
    });

    it('un resultado incierto conserva clave y cuerpo; otro cuerpo usa clave nueva', async () => {
      create.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      await submitPrivacyRequest(body);
      expect(live().create).toMatchObject({ status: 'failed', problem: 'uncertain' });

      create.mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500));
      await submitPrivacyRequest(body);
      expect(create).toHaveBeenLastCalledWith('token-ana', { key: 'key-1', body });

      create.mockResolvedValueOnce({ receipt, replayed: true });
      const changed = { ...body, descripcion: 'Quiero conocer todos mis datos.' };
      await submitPrivacyRequest(changed);
      expect(create).toHaveBeenLastCalledWith('token-ana', { key: 'key-2', body: changed });
    });

    it('un rechazo definitivo libera la clave y conserva el formulario para corregirlo', async () => {
      create.mockRejectedValueOnce(new EconomyError('VALIDATION_FAILED', 422));
      await submitPrivacyRequest(body);
      expect(live().create).toMatchObject({ status: 'failed', problem: 'invalid' });

      create.mockResolvedValueOnce({ receipt, replayed: false });
      await submitPrivacyRequest(body);
      expect(create).toHaveBeenLastCalledWith('token-ana', { key: 'key-2', body });
    });

    it('distingue la cancelación total pendiente y el límite de solicitudes', async () => {
      create.mockRejectedValueOnce(new EconomyError('PRIVACY_REQUEST_PENDING', 409));
      await submitPrivacyRequest(body);
      expect(live().create).toMatchObject({ status: 'failed', problem: 'pending' });

      dismissPrivacySubmission();
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
      await submitPrivacyRequest(body);
      expect(live().create).toMatchObject({ problem: 'rate-limited', retryAt: NOW + 30000 });

      await submitPrivacyRequest(body);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it('al cambiar de cuenta descarta la respuesta y la clave pendiente', async () => {
      const pending = deferred<{ receipt: typeof receipt; replayed: boolean }>();
      create.mockReturnValueOnce(pending.promise);
      const sending = submitPrivacyRequest(body);

      startSessionForTests(liveSession('beto'));
      pending.reject(new EconomyError('NETWORK_ERROR'));
      await sending;

      expect(live().create).toEqual({ status: 'idle' });
      create.mockResolvedValueOnce({ receipt, replayed: false });
      await submitPrivacyRequest(body);
      expect(create).toHaveBeenLastCalledWith('token-beto', { key: 'key-2', body });
    });

    it('la creación pendiente de otra sesión no bloquea la de la nueva', async () => {
      const oldPending = deferred<{ receipt: typeof receipt; replayed: boolean }>();
      create.mockReturnValueOnce(oldPending.promise);
      const old = submitPrivacyRequest(body);

      startSessionForTests(liveSession('beto'));
      create.mockResolvedValueOnce({
        receipt: { ...receipt, id: 'r2', folio: 'r2' },
        replayed: false,
      });
      await submitPrivacyRequest(body);

      expect(create).toHaveBeenCalledTimes(2);
      expect(create).toHaveBeenLastCalledWith('token-beto', { key: 'key-2', body });
      expect(live().create).toMatchObject({ status: 'created', receipt: { id: 'r2' } });

      oldPending.resolve({ receipt, replayed: false });
      await old;
      expect(live().create).toMatchObject({ status: 'created', receipt: { id: 'r2' } });
    });

    it('el final de la creación vieja no libera la creación en curso de la sesión nueva', async () => {
      const oldPending = deferred<{ receipt: typeof receipt; replayed: boolean }>();
      const newPending = deferred<{ receipt: typeof receipt; replayed: boolean }>();
      create.mockReturnValueOnce(oldPending.promise).mockReturnValueOnce(newPending.promise);
      const old = submitPrivacyRequest(body);

      startSessionForTests(liveSession('beto'));
      const fresh = submitPrivacyRequest(body);
      oldPending.resolve({ receipt, replayed: false });
      await old;
      const again = submitPrivacyRequest(body);

      expect(create).toHaveBeenCalledTimes(2);
      newPending.resolve({ receipt, replayed: false });
      await Promise.all([fresh, again]);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it('cerrar el aviso del 429 no permite reenviar antes de la espera', async () => {
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await submitPrivacyRequest(body);

      dismissPrivacySubmission();
      await submitPrivacyRequest(body);
      expect(create).toHaveBeenCalledTimes(1);
      expect(waitSeconds(live().createRetryAt)).toBe(60);

      await submitPrivacyRequest({ ...body, descripcion: 'Otro texto.' });
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('vencida la espera de la creación permite enviar de nuevo', async () => {
      const now = jest.spyOn(Date, 'now');
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await submitPrivacyRequest(body);
      dismissPrivacySubmission();

      now.mockReturnValue(NOW + 61_000);
      create.mockResolvedValueOnce({ receipt, replayed: false });
      await submitPrivacyRequest(body);

      expect(create).toHaveBeenCalledTimes(2);
      expect(live().createRetryAt).toBeNull();
    });

    it('un resultado incierto cerrado y reabierto conserva su clave', async () => {
      create.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      await submitPrivacyRequest(body);
      dismissPrivacySubmission();
      create.mockResolvedValueOnce({ receipt, replayed: true });
      await submitPrivacyRequest(body);

      expect(create.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
    });

    it('carga las finalidades del aviso vigente para oposición y revocación', async () => {
      documents.mockResolvedValue({
        terminos: { id: 't', version: '1', contenidoMarkdown: '#', finalidades: [] },
        avisoPrivacidad: {
          id: 'n',
          version: '1',
          contenidoMarkdown: '#',
          finalidades: [{ id: 'metricas', descripcion: 'Métricas', necesaria: false }],
        },
      } satisfies RegistrationDocuments);

      await openPrivacyForm();

      expect(live().purposes).toMatchObject({
        status: 'ready',
        value: [{ id: 'metricas', descripcion: 'Métricas', necesaria: false }],
      });
    });
  });

  describe('mensajes', () => {
    beforeEach(async () => {
      detail.mockResolvedValue(privacyCase('p1'));
      await openPrivacyRequest('p1');
    });

    it('envía con su clave, ignora el doble toque y vuelve a leer el expediente', async () => {
      const pending = deferred<{ message: typeof sentMessage; replayed: boolean }>();
      message.mockReturnValue(pending.promise);

      const first = sendPrivacyMessage('p1', ' Aclaración ');
      const second = sendPrivacyMessage('p1', ' Aclaración ');
      pending.resolve({ message: sentMessage, replayed: false });
      await Promise.all([first, second]);

      expect(message).toHaveBeenCalledTimes(1);
      expect(message).toHaveBeenCalledWith('token-ana', {
        requestId: 'p1',
        key: 'key-1',
        text: 'Aclaración',
      });
      expect(live().message).toEqual({ status: 'sent', requestId: 'p1' });
      expect(detail).toHaveBeenCalledTimes(2);
    });

    it('reutiliza la clave tras un resultado incierto y no envía texto vacío', async () => {
      await sendPrivacyMessage('p1', '   ');
      expect(message).not.toHaveBeenCalled();

      message.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      await sendPrivacyMessage('p1', 'Aclaración');
      message.mockResolvedValueOnce({ message: sentMessage, replayed: true });
      await sendPrivacyMessage('p1', 'Aclaración');

      expect(message.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
    });

    it('el mensaje pendiente de otra sesión no bloquea el de la nueva', async () => {
      const oldPending = deferred<{ message: typeof sentMessage; replayed: boolean }>();
      message.mockReturnValueOnce(oldPending.promise);
      const old = sendPrivacyMessage('p1', 'Aclaración');

      startSessionForTests(liveSession('beto'));
      detail.mockResolvedValue(privacyCase('p2'));
      await openPrivacyRequest('p2');
      message.mockResolvedValueOnce({ message: sentMessage, replayed: false });
      await expect(sendPrivacyMessage('p2', 'Otra aclaración')).resolves.toBe(true);

      expect(message).toHaveBeenCalledTimes(2);
      expect(message).toHaveBeenLastCalledWith('token-beto', {
        requestId: 'p2',
        key: 'key-2',
        text: 'Otra aclaración',
      });

      oldPending.resolve({ message: sentMessage, replayed: false });
      await expect(old).resolves.toBe(false);
      expect(live().message).toEqual({ status: 'sent', requestId: 'p2' });
    });

    it('el final del mensaje viejo no libera el envío en curso de la sesión nueva', async () => {
      const oldPending = deferred<{ message: typeof sentMessage; replayed: boolean }>();
      const newPending = deferred<{ message: typeof sentMessage; replayed: boolean }>();
      message.mockReturnValueOnce(oldPending.promise).mockReturnValueOnce(newPending.promise);
      const old = sendPrivacyMessage('p1', 'Aclaración');

      startSessionForTests(liveSession('beto'));
      detail.mockResolvedValue(privacyCase('p2'));
      await openPrivacyRequest('p2');
      const fresh = sendPrivacyMessage('p2', 'Otra aclaración');
      oldPending.resolve({ message: sentMessage, replayed: false });
      await old;
      const again = sendPrivacyMessage('p2', 'Otra aclaración');

      expect(message).toHaveBeenCalledTimes(2);
      newPending.resolve({ message: sentMessage, replayed: false });
      await Promise.all([fresh, again]);
      expect(message).toHaveBeenCalledTimes(2);
    });

    it('cerrar el aviso del 429 de un mensaje no permite reenviar antes de la espera', async () => {
      message.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await sendPrivacyMessage('p1', 'Aclaración');

      dismissPrivacyMessage();
      await expect(sendPrivacyMessage('p1', 'Aclaración')).resolves.toBe(false);
      expect(message).toHaveBeenCalledTimes(1);
      expect(waitSeconds(live().messageRetryAt)).toBe(60);
    });

    it('las esperas de creación y de mensajes son independientes', async () => {
      create.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await submitPrivacyRequest(body);
      dismissPrivacySubmission();

      message.mockResolvedValueOnce({ message: sentMessage, replayed: false });
      await expect(sendPrivacyMessage('p1', 'Aclaración')).resolves.toBe(true);
      expect(live().messageRetryAt).toBeNull();
      expect(waitSeconds(live().createRetryAt)).toBe(60);
    });

    it('un resultado incierto de mensaje cerrado y reabierto conserva su clave', async () => {
      message.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      await sendPrivacyMessage('p1', 'Aclaración');
      dismissPrivacyMessage();
      message.mockResolvedValueOnce({ message: sentMessage, replayed: true });
      await sendPrivacyMessage('p1', 'Aclaración');

      expect(message.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
    });

    describe('con otra solicitud abierta mientras el mensaje está pendiente', () => {
      const answer = { message: sentMessage, replayed: false };

      it('el éxito del mensaje de p1 no reemplaza el detalle de p2', async () => {
        const pending = deferred<typeof answer>();
        message.mockReturnValue(pending.promise);
        const sending = sendPrivacyMessage('p1', 'Aclaración');

        detail.mockResolvedValue(privacyCase('p2'));
        await openPrivacyRequest('p2');
        detail.mockClear();
        pending.resolve(answer);

        await expect(sending).resolves.toBe(true);
        expect(live().detail).toMatchObject({ requestId: 'p2', status: 'ready' });
        expect(live().detail.value?.id).toBe('p2');
        expect(detail).not.toHaveBeenCalled();
        expect(live().message).toEqual({ status: 'sent', requestId: 'p1' });
      });

      it.each([
        ['STATE_CONFLICT', 409],
        ['RESOURCE_NOT_FOUND', 404],
      ])('el rechazo %s de p1 tampoco reemplaza el detalle de p2', async (code, status) => {
        const pending = deferred<typeof answer>();
        message.mockReturnValue(pending.promise);
        const sending = sendPrivacyMessage('p1', 'Aclaración');

        detail.mockResolvedValue(privacyCase('p2'));
        await openPrivacyRequest('p2');
        detail.mockClear();
        pending.reject(new EconomyError(code, status));

        await expect(sending).resolves.toBe(false);
        expect(live().detail).toMatchObject({ requestId: 'p2', status: 'ready' });
        expect(detail).not.toHaveBeenCalled();
      });

      it('si p2 sigue cargando cuando termina el mensaje de p1, su consulta no se invalida', async () => {
        const pending = deferred<typeof answer>();
        message.mockReturnValue(pending.promise);
        const sending = sendPrivacyMessage('p1', 'Aclaración');

        const loading = deferred<PrivacyCase>();
        detail.mockReturnValue(loading.promise);
        const opening = openPrivacyRequest('p2');
        pending.resolve(answer);
        await sending;
        expect(live().detail).toMatchObject({ requestId: 'p2', status: 'loading' });

        loading.resolve(privacyCase('p2'));
        await opening;
        expect(live().detail).toMatchObject({ requestId: 'p2', status: 'ready' });
        expect(live().detail.value?.id).toBe('p2');
      });

      it('sin cambiar de solicitud, el éxito recarga p1 y muestra su mensaje', async () => {
        detail.mockClear();
        detail.mockResolvedValue(
          privacyCase('p1', {
            messages: [{ id: 'm1', createdAt: sentMessage.createdAt, text: 'Aclaración' }],
          } as Partial<PrivacyCase>),
        );
        message.mockResolvedValue(answer);

        await expect(sendPrivacyMessage('p1', 'Aclaración')).resolves.toBe(true);

        expect(detail).toHaveBeenCalledTimes(1);
        expect(live().detail).toMatchObject({ requestId: 'p1', status: 'ready' });
        expect(live().detail.value?.messages).toHaveLength(1);
      });
    });

    it('un expediente cerrado vuelve a leer el detalle', async () => {
      message.mockRejectedValueOnce(new EconomyError('STATE_CONFLICT', 409));
      detail.mockResolvedValueOnce(privacyCase('p1', { state: 'COMPLETADA' }));

      await sendPrivacyMessage('p1', 'Aclaración');

      expect(live().message).toMatchObject({ status: 'failed', problem: 'closed' });
      expect(live().detail.value?.state).toBe('COMPLETADA');
      dismissPrivacyMessage();
      expect(live().message).toEqual({ status: 'idle' });
    });
  });
});
