import {
  classifySaveFailure,
  getProfile,
  profileChanges,
  ProfileError,
  profileErrorMessage,
  updateProfile,
  validateName,
} from '@/data/profile-api';
import { sampleProfile } from '@/test-utils/profile';

const token = 'access-test';
const accountId = 'a0000000-0000-4000-8000-000000000001';
const key = 'f0000000-0000-4000-8000-000000000001';

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}

const ok = (version = 3, change = {}) =>
  response(200, sampleProfile(accountId, version, change), { ETag: `"v${version}"` });
const saved = (version: number, replayed: 'true' | 'false', change = {}) =>
  response(200, sampleProfile(accountId, version, change), {
    ETag: `"v${version}"`,
    'Idempotency-Replayed': replayed,
  });

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as ProfileError;
  }
  throw new Error('La solicitud no falló.');
}

describe('Cliente del perfil', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  let fetcher: jest.SpyInstance;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    fetcher = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    process.env.EXPO_PUBLIC_API_URL = original;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('GET /me', () => {
    it('pide /api/v1/me con Bearer, sin cuerpo, consulta, clave ni precondición', async () => {
      fetcher.mockResolvedValue(ok());

      const read = await getProfile(token);

      expect(fetcher).toHaveBeenCalledTimes(1);
      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.example.test/api/v1/me');
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer access-test');
      expect(headers['Cache-Control']).toBe('no-store');
      expect(headers['Idempotency-Key']).toBeUndefined();
      expect(headers['If-Match']).toBeUndefined();
      expect(headers['If-None-Match']).toBeUndefined();
      expect(read).toEqual({ profile: sampleProfile(accountId, 3), etag: '"v3"' });
    });

    it('acepta suspensión, avatar y restricciones del contrato', async () => {
      fetcher.mockResolvedValue(
        ok(9, {
          estado: 'SUSPENDIDA',
          suspensionHasta: '2026-12-01T00:00:00Z',
          avatarMediaId: 'b0000000-0000-4000-8000-000000000009',
          restricciones: ['PRIVACIDAD'],
        }),
      );

      const { profile } = await getProfile(token);

      expect(profile.estado).toBe('SUSPENDIDA');
      expect(profile.suspensionHasta).toBe('2026-12-01T00:00:00Z');
      expect(profile.avatarMediaId).toBe('b0000000-0000-4000-8000-000000000009');
      expect(profile.restricciones).toEqual(['PRIVACIDAD']);
    });

    it('conserva nombres Unicode tal como llegan', async () => {
      fetcher.mockResolvedValue(ok(3, { nombre: 'Zoë 😀', apellidos: "O'Brien Núñez" }));

      const { profile } = await getProfile(token);

      expect(profile.nombre).toBe('Zoë 😀');
      expect(profile.apellidos).toBe("O'Brien Núñez");
    });

    it.each([
      ['sin ETag', response(200, sampleProfile(accountId, 3))],
      ['ETag débil', response(200, sampleProfile(accountId, 3), { ETag: 'W/"v3"' })],
      ['ETag de otra versión', response(200, sampleProfile(accountId, 3), { ETag: '"v4"' })],
      [
        'ETag con ceros a la izquierda',
        response(200, sampleProfile(accountId, 3), { ETag: '"v03"' }),
      ],
      [
        'versión no segura',
        response(200, sampleProfile(accountId, 2 ** 53), { ETag: `"v${2 ** 53}"` }),
      ],
      ['versión cero', response(200, sampleProfile(accountId, 0), { ETag: '"v0"' })],
      ['versión decimal', response(200, sampleProfile(accountId, 1.5), { ETag: '"v1.5"' })],
      ['cuerpo nulo', response(200, null, { ETag: '"v3"' })],
      ['arreglo', response(200, [], { ETag: '"v3"' })],
      ['id que no es UUID', ok(3, { id: 'ana' })],
      ['nombre vacío', ok(3, { nombre: '' })],
      ['nombre de 121 puntos de código', ok(3, { nombre: 'a'.repeat(121) })],
      ['fecha inválida', ok(3, { fechaNacimiento: '15/04/2000' })],
      ['estado desconocido', ok(3, { estado: 'EDAD_NO_ADMITIDA' })],
      ['creadaEn inválida', ok(3, { creadaEn: 'ayer' })],
      ['avatar que es una URL', ok(3, { avatarMediaId: 'https://s3.example/x.png' })],
      ['estado HTTP 204', response(204, null, { ETag: '"v3"' })],
    ])('rechaza una respuesta malformada: %s', async (_case, answer) => {
      fetcher.mockResolvedValue(answer);

      const error = await failure(getProfile(token));

      expect(error).toBeInstanceOf(ProfileError);
      expect(error.code).toBe('UNEXPECTED_RESPONSE');
    });

    it.each([
      [401, { code: 'AUTHENTICATION_REQUIRED' }, 'AUTHENTICATION_REQUIRED'],
      [403, { code: 'FORBIDDEN' }, 'FORBIDDEN'],
      [400, {}, 'INVALID_REQUEST'],
      [500, null, 'INTERNAL_ERROR'],
      [502, null, 'SERVER_UNAVAILABLE'],
      [503, { code: 'SERVICE_UNAVAILABLE' }, 'SERVICE_UNAVAILABLE'],
    ])('traduce HTTP %i a %s', async (status, body, code) => {
      fetcher.mockResolvedValue(response(status, body));

      const error = await failure(getProfile(token));

      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
    });

    it('guarda Retry-After de 429 en segundos enteros', async () => {
      fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }));

      const error = await failure(getProfile(token));

      expect(error.code).toBe('RATE_LIMITED');
      expect(error.retryAfterSeconds).toBe(7);
    });

    it('distingue red caída y tiempo agotado', async () => {
      fetcher.mockRejectedValueOnce(new TypeError('Network request failed'));
      expect((await failure(getProfile(token))).code).toBe('NETWORK_ERROR');

      jest.useFakeTimers();
      fetcher.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const pending = failure(getProfile(token));
      jest.advanceTimersByTime(15000);
      expect((await pending).code).toBe('TIMEOUT');
    });

    it('sin URL válida no llama a la red', async () => {
      process.env.EXPO_PUBLIC_API_URL = 'ftp://nope';

      const error = await failure(getProfile(token));

      expect(error.code).toBe('API_CONFIGURATION_INVALID');
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /me', () => {
    it('envía solo los campos cambiados con JSON, Idempotency-Key e If-Match', async () => {
      fetcher.mockResolvedValue(saved(4, 'false', { nombre: 'Anaí' }));

      const result = await updateProfile(token, {
        key,
        ifMatch: '"v3"',
        changes: { nombre: 'Anaí' },
      });

      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.example.test/api/v1/me');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe('{"nombre":"Anaí"}');
      const headers = init.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['Idempotency-Key']).toBe(key);
      expect(headers['If-Match']).toBe('"v3"');
      expect(headers.Authorization).toBe('Bearer access-test');
      expect(result).toEqual({
        profile: sampleProfile(accountId, 4, { nombre: 'Anaí' }),
        etag: '"v4"',
        replayed: false,
      });
    });

    it('envía nombre y apellidos Unicode sin escapar ni alterar', async () => {
      fetcher.mockResolvedValue(saved(4, 'false'));

      await updateProfile(token, {
        key,
        ifMatch: '"v3"',
        changes: { nombre: 'Zoë 😀', apellidos: "O'Brien Núñez" },
      });

      const init = fetcher.mock.calls[0][1] as RequestInit;
      expect(JSON.parse(init.body as string)).toEqual({
        nombre: 'Zoë 😀',
        apellidos: "O'Brien Núñez",
      });
    });

    it('nunca envía correo, nacimiento, versión ni otros campos', async () => {
      fetcher.mockResolvedValue(saved(4, 'false'));

      await updateProfile(token, {
        key,
        ifMatch: '"v3"',
        changes: {
          apellidos: 'Gómez',
          correo: 'otro@example.test',
          version: 9,
        } as unknown as { apellidos: string },
      });

      const init = fetcher.mock.calls[0][1] as RequestInit;
      expect(JSON.parse(init.body as string)).toEqual({ apellidos: 'Gómez' });
    });

    it('lee Idempotency-Replayed', async () => {
      fetcher.mockResolvedValue(saved(4, 'true'));

      const result = await updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } });

      expect(result.replayed).toBe(true);
    });

    it('sin Idempotency-Replayed (el contrato no lo exige) es un guardado nuevo', async () => {
      fetcher.mockResolvedValue(response(200, sampleProfile(accountId, 4), { ETag: '"v4"' }));

      const result = await updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } });

      expect(result).toMatchObject({ etag: '"v4"', replayed: false });
    });

    it.each([
      [
        'Idempotency-Replayed fuera del contrato',
        response(200, sampleProfile(accountId, 4), { ETag: '"v4"', 'Idempotency-Replayed': 'yes' }),
      ],
      [
        '201 en lugar de 200',
        response(201, sampleProfile(accountId, 4), {
          ETag: '"v4"',
          'Idempotency-Replayed': 'false',
        }),
      ],
      [
        'ETag incoherente',
        response(200, sampleProfile(accountId, 4), {
          ETag: '"v5"',
          'Idempotency-Replayed': 'false',
        }),
      ],
      ['cuerpo ilegible', response(200, null, { ETag: '"v4"', 'Idempotency-Replayed': 'false' })],
    ])('un 2xx ilegible es UNEXPECTED_RESPONSE: %s', async (_case, answer) => {
      fetcher.mockResolvedValue(answer);

      const error = await failure(
        updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } }),
      );

      expect(error.code).toBe('UNEXPECTED_RESPONSE');
      expect(classifySaveFailure(error)).toBe('uncertain');
    });

    it.each([
      [412, 'VERSION_CONFLICT', 'conflict'],
      [409, 'REQUEST_IN_PROGRESS', 'uncertain'],
      [409, 'IDEMPOTENCY_KEY_REUSED', 'reconcile'],
      [409, 'STATE_CONFLICT', 'reconcile'],
      [400, 'INVALID_REQUEST', 'invalid'],
      [422, 'VALIDATION_FAILED', 'invalid'],
      [428, 'IF_MATCH_REQUIRED', 'invalid'],
      [401, 'AUTHENTICATION_REQUIRED', 'auth'],
      [429, 'RATE_LIMITED', 'waiting'],
      [500, 'INTERNAL_ERROR', 'uncertain'],
      [503, 'SERVICE_UNAVAILABLE', 'uncertain'],
      [403, 'FORBIDDEN', 'rejected'],
    ])('HTTP %i %s se clasifica como %s', async (status, code, kind) => {
      fetcher.mockResolvedValue(response(status, { code }, { 'Retry-After': '3' }));

      const error = await failure(
        updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } }),
      );

      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      expect(classifySaveFailure(error)).toBe(kind);
    });

    it('Retry-After de 409 en curso y 503 se conserva; el de otros estados se ignora', async () => {
      fetcher.mockResolvedValueOnce(
        response(409, { code: 'REQUEST_IN_PROGRESS' }, { 'Retry-After': '2' }),
      );
      expect(
        (await failure(updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } })))
          .retryAfterSeconds,
      ).toBe(2);
      fetcher.mockResolvedValueOnce(response(503, null, { 'Retry-After': '4' }));
      expect(
        (await failure(updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } })))
          .retryAfterSeconds,
      ).toBe(4);
      fetcher.mockResolvedValueOnce(
        response(412, { code: 'VERSION_CONFLICT' }, { 'Retry-After': '9' }),
      );
      expect(
        (await failure(updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } })))
          .retryAfterSeconds,
      ).toBeUndefined();
    });

    it('red caída y tiempo agotado son resultados inciertos', async () => {
      fetcher.mockRejectedValue(new TypeError('Network request failed'));

      const error = await failure(
        updateProfile(token, { key, ifMatch: '"v3"', changes: { nombre: 'A' } }),
      );

      expect(error.code).toBe('NETWORK_ERROR');
      expect(classifySaveFailure(error)).toBe('uncertain');
      expect(classifySaveFailure(new ProfileError('TIMEOUT'))).toBe('uncertain');
    });
  });

  describe('validación de nombres', () => {
    it('recorta extremos y acepta de 1 a 120 puntos de código, acentos, apóstrofos y emojis', () => {
      expect(validateName('  Ana  ')).toBeNull();
      expect(validateName('😀'.repeat(120))).toBeNull();
      expect(validateName(` ${'a'.repeat(120)} `)).toBeNull();
      expect(validateName("D'Artagnan Ñúñez")).toBeNull();
      expect(validateName('李小龍')).toBeNull();
    });

    it('rechaza vacío, solo espacios, más de 120 puntos de código y NUL', () => {
      expect(validateName('')).toBe('EMPTY');
      expect(validateName('   ')).toBe('EMPTY');
      expect(validateName('😀'.repeat(121))).toBe('TOO_LONG');
      expect(validateName('A\u0000na')).toBe('NUL');
    });

    it('calcula solo los cambios reales, recortados', () => {
      const confirmed = sampleProfile(accountId);
      expect(profileChanges(confirmed, { nombre: ' Ana ', apellidos: 'Pérez' })).toBeNull();
      expect(profileChanges(confirmed, { nombre: 'Anaí ', apellidos: 'Pérez' })).toEqual({
        nombre: 'Anaí',
      });
      expect(profileChanges(confirmed, { nombre: 'Ana', apellidos: ' Gómez' })).toEqual({
        apellidos: 'Gómez',
      });
      expect(profileChanges(confirmed, { nombre: 'B', apellidos: 'C' })).toEqual({
        nombre: 'B',
        apellidos: 'C',
      });
    });
  });

  describe('mensajes', () => {
    it('no expone detalles del servidor ni datos personales', () => {
      const message = profileErrorMessage(new ProfileError('INTERNAL_ERROR', 500));
      expect(message).not.toMatch(/500|INTERNAL|token|@/);
      expect(profileErrorMessage(new ProfileError('RATE_LIMITED', 429, 12))).toMatch(/12 s/);
    });
  });
});
