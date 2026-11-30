import {
  changePassword,
  confirmIdentity,
  isUncertainOutcome,
  sessionBoundRequest,
} from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import * as session from '@/data/session';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

const key = '01900000-0000-7000-8000-000000000001';

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => {
      if (body === undefined) throw new SyntaxError('empty');
      return body;
    },
  } as Response;
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as EconomyError;
  }
  throw new Error('La solicitud no falló.');
}

describe('Cliente de seguridad de la cuenta', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  let fetcher: jest.SpyInstance;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    fetcher = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    fetcher.mockRestore();
    process.env.EXPO_PUBLIC_API_URL = original;
  });

  it('cambia la contraseña con PUT, la clave de la intención y el cuerpo del contrato', async () => {
    fetcher.mockResolvedValue(response(204, undefined));

    await changePassword('token-a', {
      key,
      currentPassword: 'Actual con espacios 1!',
      newPassword: 'Nueva Clave 2026!',
    });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/me/password');
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer token-a',
      'Idempotency-Key': key,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    });
    // Nothing is trimmed or normalized.
    expect(JSON.parse(init.body)).toEqual({
      contrasenaActual: 'Actual con espacios 1!',
      nuevaContrasena: 'Nueva Clave 2026!',
    });
    expect(String(url)).not.toContain('Clave');
  });

  it('distingue la contraseña actual incorrecta de la sesión vencida', async () => {
    fetcher.mockResolvedValueOnce(response(401, { code: 'INVALID_CREDENTIALS' }));
    const wrong = await failure(
      changePassword('t', { key, currentPassword: 'x'.repeat(12), newPassword: 'y' }),
    );
    expect(wrong).toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });

    fetcher.mockResolvedValueOnce(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '30' }));
    const limited = await failure(
      changePassword('t', { key, currentPassword: 'x'.repeat(12), newPassword: 'y' }),
    );
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 30 });
  });

  it('confirma la identidad y devuelve la vigencia que decide el servidor', async () => {
    fetcher.mockResolvedValue(
      response(200, {
        confirmadaEn: '2026-11-29T18:00:00Z',
        validaHasta: '2026-11-29T18:05:00Z',
      }),
    );

    const result = await confirmIdentity('token-a', { key, password: 'Mi contraseña 1!' });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/auth/reauthentications');
    expect(init.method).toBe('POST');
    expect(init.headers['Idempotency-Key']).toBe(key);
    expect(JSON.parse(init.body)).toEqual({ contrasena: 'Mi contraseña 1!' });
    expect(result).toEqual({
      confirmedAt: '2026-11-29T18:00:00Z',
      validUntil: '2026-11-29T18:05:00Z',
    });
  });

  it('una confirmación ilegible es un resultado incierto, no un éxito', async () => {
    fetcher.mockResolvedValue(response(200, { confirmadaEn: 1 }));
    const error = await failure(confirmIdentity('t', { key, password: 'x' }));
    expect(error.code).toBe('UNEXPECTED_RESPONSE');
    expect(isUncertainOutcome(error)).toBe(true);
  });

  it('clasifica como inciertos la red, 5xx y REQUEST_IN_PROGRESS', () => {
    expect(isUncertainOutcome(new EconomyError('NETWORK_ERROR'))).toBe(true);
    expect(isUncertainOutcome(new EconomyError('INTERNAL_ERROR', 500))).toBe(true);
    expect(isUncertainOutcome(new EconomyError('REQUEST_IN_PROGRESS', 409))).toBe(true);
    expect(isUncertainOutcome(new EconomyError('INVALID_CREDENTIALS', 401))).toBe(false);
    expect(isUncertainOutcome(new EconomyError('VALIDATION_FAILED', 422))).toBe(false);
  });
});

describe('Solicitud ligada a la sesión', () => {
  beforeEach(() => {
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => jest.restoreAllMocks());

  it('INVALID_CREDENTIALS no renueva la sesión ni repite el envío', async () => {
    const restore = jest.spyOn(session, 'restoreSession');
    const run = jest.fn().mockRejectedValue(new EconomyError('INVALID_CREDENTIALS', 401));

    const error = await failure(sessionBoundRequest('session-ana', run));

    expect(error.code).toBe('INVALID_CREDENTIALS');
    expect(run).toHaveBeenCalledTimes(1);
    expect(restore).not.toHaveBeenCalled();
  });

  it('ante AUTHENTICATION_REQUIRED renueva una vez y repite con el token nuevo', async () => {
    jest.spyOn(session, 'restoreSession').mockImplementation(async () => {
      const renewed = liveSession('ana');
      renewed.backend!.accessToken = 'token-renovado';
      startSessionForTests(renewed);
    });
    const run = jest
      .fn()
      .mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401))
      .mockResolvedValueOnce('hecho');

    await expect(sessionBoundRequest('session-ana', run)).resolves.toBe('hecho');
    expect(run.mock.calls).toEqual([['token-ana'], ['token-renovado']]);
  });

  it('no envía nada si la sesión ya no es la de la intención', async () => {
    const run = jest.fn();
    const error = await failure(sessionBoundRequest('session-beto', run));
    expect(error.code).toBe('AUTHENTICATION_REQUIRED');
    expect(run).not.toHaveBeenCalled();
  });

  it('descarta una respuesta que llega bajo otra sesión', async () => {
    const run = jest.fn(async () => {
      startSessionForTests(liveSession('beto'));
      return 'tarde';
    });
    const error = await failure(sessionBoundRequest('session-ana', run));
    expect(error.code).toBe('AUTHENTICATION_REQUIRED');
  });
});
