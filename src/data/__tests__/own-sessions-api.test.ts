import { listMySessions, revokeMySession } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';

const sessionA = '01900000-0000-7000-8000-00000000000a';
const key = '01900000-0000-7000-8000-000000000001';
const item = {
  id: sessionA,
  rol: 'JUGADOR',
  creadaEn: '2026-11-20T10:00:00Z',
  expiraEn: '2026-12-20T10:00:00Z',
  esActual: true,
};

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

describe('Cliente de sesiones propias', () => {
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

  it('lista con GET, límite y cursor opaco codificado, sin caché', async () => {
    fetcher.mockResolvedValue(response(200, { items: [item], nextCursor: 'c/2' }));

    const page = await listMySessions('token-a', { limit: 20, cursor: 'a+b/c' });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/me/sessions?limit=20&cursor=a%2Bb%2Fc');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a', 'Cache-Control': 'no-store' });
    expect(page).toEqual({
      items: [
        {
          id: sessionA,
          role: 'JUGADOR',
          createdAt: '2026-11-20T10:00:00Z',
          expiresAt: '2026-12-20T10:00:00Z',
          current: true,
        },
      ],
      nextCursor: 'c/2',
    });
  });

  it('la primera página no manda cursor', async () => {
    fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

    await expect(listMySessions('token-a', { limit: 20 })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(fetcher.mock.calls[0][0]).toBe('https://api.example.test/api/v1/me/sessions?limit=20');
  });

  it.each([
    ['sin items', { nextCursor: null }],
    ['sin nextCursor', { items: [] }],
    ['sesión sin esActual', { items: [{ ...item, esActual: undefined }], nextCursor: null }],
    ['rol desconocido', { items: [{ ...item, rol: 'OTRO' }], nextCursor: null }],
    ['fecha no textual', { items: [{ ...item, creadaEn: 5 }], nextCursor: null }],
  ])('rechaza una respuesta fuera de contrato (%s)', async (_, body) => {
    fetcher.mockResolvedValue(response(200, body));

    expect((await failure(listMySessions('token-a', { limit: 20 }))).code).toBe(
      'UNEXPECTED_RESPONSE',
    );
  });

  it('un 429 conserva el Retry-After', async () => {
    fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }));

    const error = await failure(listMySessions('token-a', { limit: 20 }));
    expect(error).toMatchObject({ code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 7 });
  });

  it('revoca con DELETE, el id codificado y la clave de la intención, sin cuerpo', async () => {
    fetcher.mockResolvedValue(response(204, undefined, { 'Idempotency-Replayed': 'false' }));

    await expect(revokeMySession('token-a', { sessionId: sessionA, key })).resolves.toEqual({
      replayed: false,
    });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(`https://api.example.test/api/v1/me/sessions/${sessionA}`);
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(init.headers).toMatchObject({ 'Idempotency-Key': key, Authorization: 'Bearer token-a' });
  });

  it('informa cuando el servidor repitió un resultado ya guardado', async () => {
    fetcher.mockResolvedValue(response(204, undefined, { 'Idempotency-Replayed': 'true' }));

    await expect(revokeMySession('token-a', { sessionId: sessionA, key })).resolves.toEqual({
      replayed: true,
    });
  });

  it('entrega el código contractual de un rechazo', async () => {
    fetcher.mockResolvedValue(response(403, { code: 'REAUTHENTICATION_REQUIRED' }));

    expect((await failure(revokeMySession('token-a', { sessionId: sessionA, key }))).code).toBe(
      'REAUTHENTICATION_REQUIRED',
    );
  });
});
