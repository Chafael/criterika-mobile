import {
  attachAccountDeletion,
  dismissAccountDeletion,
  getAccountDeletion,
  resetAccountDeletionForTests,
  submitAccountDeletion,
} from '@/data/account-deletion';
import * as economyApi from '@/data/economy-api';
import { EconomyError } from '@/data/economy-api';
import { resetIdentityConfirmationForTests } from '@/data/identity-confirmation';
import * as playerAuth from '@/data/player-auth';
import { RegistrationError } from '@/data/registration-api';
import {
  currentSession,
  peekSignInNotice,
  resetSessionForTests,
  startSessionForTests,
} from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const accepted = {
  value: {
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
  },
  status: 202,
  headers: new Headers({ 'Idempotency-Replayed': 'false' }),
};
const revoked = () => new EconomyError('AUTHENTICATION_REQUIRED', 401);

describe('Eliminar mi cuenta con sesiones reales', () => {
  let api: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
    resetAccountDeletionForTests();
    api = jest.spyOn(economyApi, 'apiRequest');
    jest.spyOn(playerAuth, 'clearPlayerSession').mockResolvedValue();
  });
  afterEach(() => jest.restoreAllMocks());

  it('si la renovación descubre la revocación tras un envío incierto, conserva el aviso de no confirmado', async () => {
    jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockRejectedValue(new RegistrationError('AUTHENTICATION_REQUIRED'));
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR')).mockRejectedValueOnce(revoked());

    await submitAccountDeletion();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'uncertain' });
    await submitAccountDeletion();

    expect(currentSession()).toBeNull();
    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'probably-done' });
    expect(peekSignInNotice()).toBe('deletion-unconfirmed');
    expect(api.mock.calls.map((call) => call[2].idempotencyKey)).toEqual(['key-1', 'key-1']);
  });

  it('sin un resultado incierto previo, perder la sesión no anuncia una eliminación', async () => {
    jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockRejectedValue(new RegistrationError('AUTHENTICATION_REQUIRED'));
    api.mockRejectedValueOnce(revoked());
    await submitAccountDeletion();
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
    expect(peekSignInNotice()).toBeNull();
  });

  it('una cuenta nueva no recibe el aviso ni el estado de la anterior', async () => {
    let lose: (error: EconomyError) => void = () => undefined;
    jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockRejectedValue(new RegistrationError('AUTHENTICATION_REQUIRED'));
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR')).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        lose = reject;
      }),
    );
    await submitAccountDeletion();
    const retry = submitAccountDeletion();
    startSessionForTests(liveSession('beto'));
    lose(revoked());
    await retry;

    expect(currentSession()?.backend?.sessionId).toBe('session-beto');
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
    expect(peekSignInNotice()).toBeNull();
  });

  it('salir durante el envío y recibir éxito cierra la sesión de origen sin dejar comprobante', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    jest.spyOn(playerAuth, 'refreshPlayerSession').mockRejectedValue(new Error('no se usa'));
    const sending = submitAccountDeletion();
    dismissAccountDeletion();
    expect(getAccountDeletion()).toEqual({ status: 'submitting' });
    answer(accepted);
    await sending;

    expect(getAccountDeletion()).toEqual({ status: 'idle' });
    expect(currentSession()).toBeNull();
    expect(peekSignInNotice()).toBe('deletion-requested');
    startSessionForTests(liveSession('beto'));
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
  });

  it('salir, cambiar de cuenta y recibir el éxito tardío no cierra la sesión nueva ni muestra el folio', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const sending = submitAccountDeletion();
    dismissAccountDeletion();
    startSessionForTests(liveSession('beto'));
    answer(accepted);
    await sending;

    expect(currentSession()?.backend?.sessionId).toBe('session-beto');
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
    expect(peekSignInNotice()).toBeNull();
  });

  it('un comprobante mostrado no sobrevive al cambio de cuenta', async () => {
    api.mockResolvedValueOnce(accepted);
    await submitAccountDeletion();
    expect(getAccountDeletion().status).toBe('done');
    startSessionForTests(liveSession('beto'));
    expect(getAccountDeletion()).toEqual({ status: 'idle' });
  });

  it('volver a la pantalla durante el envío la deja seguir su resultado', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const sending = submitAccountDeletion();
    dismissAccountDeletion();
    attachAccountDeletion();
    answer(accepted);
    await sending;
    expect(getAccountDeletion()).toMatchObject({ status: 'done' });
  });

  it('salir durante una respuesta incierta no la convierte en éxito ni reenvía solo', async () => {
    let fail: (error: EconomyError) => void = () => undefined;
    api.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const sending = submitAccountDeletion();
    dismissAccountDeletion();
    fail(new EconomyError('NETWORK_ERROR'));
    await sending;

    expect(getAccountDeletion()).toMatchObject({ status: 'failed', problem: 'uncertain' });
    expect(api).toHaveBeenCalledTimes(1);
    expect(currentSession()).not.toBeNull();
  });
});
