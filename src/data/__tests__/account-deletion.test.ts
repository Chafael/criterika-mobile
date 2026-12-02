import * as securityApi from '@/data/account-security-api';
import {
  dismissAccountDeletion,
  finishAccountDeletion,
  getAccountDeletion,
  resetAccountDeletionForTests,
  submitAccountDeletion,
} from '@/data/account-deletion';
import * as economyApi from '@/data/economy-api';
import { EconomyError } from '@/data/economy-api';
import {
  cancelIdentityConfirmation,
  getIdentityConfirmation,
  resetIdentityConfirmationForTests,
  submitIdentityConfirmation,
} from '@/data/identity-confirmation';
import * as session from '@/data/session';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const NOW = Date.parse('2026-12-01T18:00:00Z');
const reply = {
  solicitud: {
    id: 'req-1',
    folio: 'FOLIO-0001',
    estado: 'EN_REVISION',
    creadaEn: '2026-12-01T18:00:00Z',
    limiteRespuestaEn: '2026-12-20T18:00:00Z',
    mensaje: 'Solicitud recibida.',
  },
  cuentaRestringida: true,
  sesionesRevocadas: true,
  mensaje: 'La eliminación no es inmediata.',
};
const accepted = (value: unknown = reply) => ({
  value,
  status: 202,
  headers: new Headers({ 'Idempotency-Replayed': 'false' }),
});
const required = () => new EconomyError('REAUTHENTICATION_REQUIRED', 403);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Eliminar mi cuenta', () => {
  let api: jest.SpyInstance;
  let leave: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
    resetAccountDeletionForTests();
    api = jest.spyOn(economyApi, 'apiRequest').mockResolvedValue(accepted());
    leave = jest.spyOn(session, 'leaveEndedSession').mockResolvedValue();
  });
  afterEach(() => jest.restoreAllMocks());

  it('envía la confirmación con su clave y muestra el folio sin cerrar la sesión todavía', async () => {
    await submitAccountDeletion();
    expect(api).toHaveBeenCalledWith('/me/deletion-requests', 'token-ana', {
      method: 'POST',
      idempotencyKey: 'key-1',
      body: { confirmarEliminacion: true },
    });
    const state = getAccountDeletion();
    expect(state).toMatchObject({
      status: 'done',
      receipt: { request: { folio: 'FOLIO-0001' }, message: 'La eliminación no es inmediata.' },
    });
    expect(leave).not.toHaveBeenCalled();
    await finishAccountDeletion();
    expect(leave).toHaveBeenCalledWith('session-ana', 'deletion-requested');
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
  });

  it('una segunda pulsación se une a la petición en curso', async () => {
    await Promise.all([submitAccountDeletion(), submitAccountDeletion()]);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('ante REAUTHENTICATION_REQUIRED pide la contraseña y repite la misma clave', async () => {
    jest.spyOn(securityApi, 'confirmIdentity').mockResolvedValue({
      confirmedAt: '2026-12-01T18:00:00Z',
      validUntil: '2026-12-01T18:05:00Z',
    });
    api.mockRejectedValueOnce(required());
    const running = submitAccountDeletion();
    await flush();
    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking' });
    await submitIdentityConfirmation('Mi contraseña 1!');
    await running;
    expect(api.mock.calls.map((call) => call[2].idempotencyKey)).toEqual(['key-1', 'key-1']);
    expect(getAccountDeletion().status).toBe('done');
  });

  it('si se cierra la confirmación de identidad no se envía nada más', async () => {
    api.mockRejectedValueOnce(required());
    const running = submitAccountDeletion();
    await flush();
    cancelIdentityConfirmation();
    await running;
    expect(getAccountDeletion()).toEqual({ status: 'failed', problem: 'cancelled', retryAt: null });
    expect(api).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
  });

  it('un resultado incierto conserva la clave y el reintento no abre otra solicitud', async () => {
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await submitAccountDeletion();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'uncertain' });
    await submitAccountDeletion();
    expect(api.mock.calls.map((call) => call[2].idempotencyKey)).toEqual(['key-1', 'key-1']);
    expect(getAccountDeletion().status).toBe('done');
  });

  it('un 401 tras un resultado incierto se trata como probablemente hecho y cierra la sesión local', async () => {
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await submitAccountDeletion();
    api.mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401));
    jest.spyOn(session, 'restoreSession').mockResolvedValue();
    await submitAccountDeletion();
    expect(leave).toHaveBeenCalledWith('session-ana', 'deletion-unconfirmed');
  });

  it('un 401 sin envío previo es una sesión terminada, no una eliminación', async () => {
    api.mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401));
    jest.spyOn(session, 'restoreSession').mockResolvedValue();
    await submitAccountDeletion();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'session' });
    expect(leave).not.toHaveBeenCalled();
  });

  it('con una cancelación total ya abierta muestra el conflicto y no cierra nada', async () => {
    api.mockRejectedValueOnce(new EconomyError('PRIVACY_REQUEST_PENDING', 409));
    await submitAccountDeletion();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'pending' });
    expect(leave).not.toHaveBeenCalled();
  });

  it('respeta Retry-After antes de volver a enviar', async () => {
    api.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 20));
    await submitAccountDeletion();
    expect(getAccountDeletion()).toEqual({
      status: 'failed',
      problem: 'rate-limited',
      retryAt: NOW + 20_000,
    });
    await submitAccountDeletion();
    expect(api).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 21_000);
    await submitAccountDeletion();
    expect(api.mock.calls.map((call) => call[2].idempotencyKey)).toEqual(['key-1', 'key-1']);
  });

  it('una respuesta con otra forma no se acepta como hecha', async () => {
    api.mockResolvedValueOnce(accepted({ ...reply, cuentaRestringida: false }));
    await submitAccountDeletion();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'uncertain' });
  });

  it('una respuesta que llega tras cambiar de sesión se descarta', async () => {
    let finish: (value: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const running = submitAccountDeletion();
    resetSessionForTests();
    startSessionForTests(liveSession('beto'));
    finish(accepted());
    await running;
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
  });

  it('descartar un error vuelve al inicio pero conserva la clave si el resultado era incierto', async () => {
    api.mockRejectedValueOnce(new EconomyError('SERVER_UNAVAILABLE', 503));
    await submitAccountDeletion();
    dismissAccountDeletion();
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
    await submitAccountDeletion();
    expect(api.mock.calls.map((call) => call[2].idempotencyKey)).toEqual(['key-1', 'key-1']);
  });
});
