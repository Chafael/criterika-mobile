import * as registrationApi from '@/data/registration-api';
import {
  discardEmailConfirmation,
  getEmailConfirmation,
  readConfirmationToken,
  receiveConfirmationToken,
  resetEmailConfirmationForTests,
  submitEmailConfirmation,
} from '@/data/email-confirmation';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const TOKEN = 'a'.repeat(40);

describe('Confirmación del correo rectificado', () => {
  let request: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    resetEmailConfirmationForTests();
    request = jest.spyOn(registrationApi, 'authRequest').mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('lectura del token', () => {
    it('acepta el token solo o dentro de un enlace, en consulta o fragmento', () => {
      expect(readConfirmationToken(` ${TOKEN} `)).toBe(TOKEN);
      expect(readConfirmationToken(`criterikamobile://confirmar-correo?token=${TOKEN}`)).toBe(
        TOKEN,
      );
      expect(readConfirmationToken(`https://example.invalid/c#token=${TOKEN}`)).toBe(TOKEN);
      expect(readConfirmationToken(`criterikamobile://confirmar-correo?token=${TOKEN}&x=1`)).toBe(
        TOKEN,
      );
    });

    it('rechaza lo que no cumple el contrato: corto, largo, con espacios o sin token', () => {
      expect(readConfirmationToken('')).toBeNull();
      expect(readConfirmationToken(null)).toBeNull();
      expect(readConfirmationToken('a'.repeat(31))).toBeNull();
      expect(readConfirmationToken('a'.repeat(4097))).toBeNull();
      expect(readConfirmationToken(`${'a'.repeat(20)} ${'b'.repeat(20)}`)).toBeNull();
      expect(readConfirmationToken('criterikamobile://confirmar-correo')).toBeNull();
      expect(readConfirmationToken('criterikamobile://confirmar-correo?token=%E0%A4%A')).toBeNull();
    });
  });

  it('un enlace sin token válido deja el error sin enviar nada', () => {
    expect(receiveConfirmationToken('corto')).toBe(false);
    expect(getEmailConfirmation()).toEqual({
      status: 'failed',
      problem: 'malformed',
      retryAt: null,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('envía el token una vez con su clave, sin Authorization, y muestra el éxito', async () => {
    receiveConfirmationToken(TOKEN);
    expect(getEmailConfirmation()).toEqual({ status: 'ready' });
    const first = submitEmailConfirmation();
    const second = submitEmailConfirmation();
    await Promise.all([first, second]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/privacy/email-confirmations', {
      key: 'key-1',
      data: { token: TOKEN },
    });
    expect(getEmailConfirmation()).toEqual({ status: 'confirmed' });
    await submitEmailConfirmation();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['CODE_INVALID', 'invalid'],
    ['CODE_EXPIRED', 'expired'],
    ['STATE_CONFLICT', 'conflict'],
    ['VALIDATION_FAILED', 'malformed'],
  ])('%s es definitivo: muestra %s y olvida el token', async (code, problem) => {
    request.mockRejectedValueOnce(new registrationApi.RegistrationError(code));
    receiveConfirmationToken(TOKEN);
    await submitEmailConfirmation();
    expect(getEmailConfirmation()).toEqual({ status: 'failed', problem, retryAt: null });
    await submitEmailConfirmation();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('un resultado incierto reenvía la misma clave y el mismo token', async () => {
    request
      .mockRejectedValueOnce(new registrationApi.RegistrationError('NETWORK_ERROR', true))
      .mockResolvedValueOnce(null);
    receiveConfirmationToken(TOKEN);
    await submitEmailConfirmation();
    expect(getEmailConfirmation()).toMatchObject({ status: 'failed', problem: 'uncertain' });
    await submitEmailConfirmation();
    expect(request.mock.calls.map((call) => call[1])).toEqual([
      { key: 'key-1', data: { token: TOKEN } },
      { key: 'key-1', data: { token: TOKEN } },
    ]);
    expect(getEmailConfirmation()).toEqual({ status: 'confirmed' });
  });

  it('respeta Retry-After: no reenvía antes y conserva el token para después', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    request.mockRejectedValueOnce(new registrationApi.RegistrationError('RATE_LIMITED', false, 30));
    receiveConfirmationToken(TOKEN);
    await submitEmailConfirmation();
    expect(getEmailConfirmation()).toEqual({
      status: 'failed',
      problem: 'rate-limited',
      retryAt: 1_030_000,
    });
    await submitEmailConfirmation();
    expect(request).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(1_031_000);
    await submitEmailConfirmation();
    expect(request).toHaveBeenCalledTimes(2);
    expect(getEmailConfirmation()).toEqual({ status: 'confirmed' });
  });

  it('descartar ignora una respuesta tardía y no deja el token', async () => {
    let finish: () => void = () => undefined;
    request.mockReturnValueOnce(new Promise<null>((resolve) => (finish = () => resolve(null))));
    receiveConfirmationToken(TOKEN);
    const sending = submitEmailConfirmation();
    discardEmailConfirmation();
    finish();
    await sending;
    expect(getEmailConfirmation()).toEqual({ status: 'idle' });
    await submitEmailConfirmation();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
