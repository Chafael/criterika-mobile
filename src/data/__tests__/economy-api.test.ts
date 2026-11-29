import {
  EconomyError,
  economyErrorMessage,
  getEconomy,
  getGemMovements,
  getProgress,
} from '@/data/economy-api';

const token = 'access-test';
const economy = {
  gemas: 150,
  xp: 100,
  vidas: {
    totales: 5,
    disponibles: 4,
    reservadas: 1,
    maximo: 5,
    proximaRegeneracionEn: null,
  },
  racha: { dias: 1, ultimaFechaLocalAprobada: '2026-11-15', zonaHoraria: 'America/Mexico_City' },
  calculadaEn: '2026-11-15T19:00:00Z',
};
const progress = {
  unidadesCompletadas: 0,
  nivelesCompletados: 1,
  siguienteNivelId: null,
  cartasObtenidas: 0,
  evolucionesObtenidas: 0,
  terminosDesbloqueados: 0,
};
const movement = {
  id: 'b0000000-0000-4000-8000-000000000001',
  tipo: 'RECOMPENSA_NIVEL',
  cantidad: 150,
  saldoPosterior: 450,
  creadoEn: '2026-11-15T19:00:00Z',
  referenciaId: null,
  descripcion: 'Recompensa de nivel',
};

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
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

describe('Cliente de economía', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  let fetcher: jest.SpyInstance;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    fetcher = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    process.env.EXPO_PUBLIC_API_URL = original;
    jest.restoreAllMocks();
  });

  it('consulta la economía con el token de la sesión y sin caché', async () => {
    fetcher.mockResolvedValue(response(200, economy));

    await expect(getEconomy(token)).resolves.toEqual(economy);

    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/v1/me/economy');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer access-test',
      'Cache-Control': 'no-store',
    });
  });

  it('consulta el resumen de progreso', async () => {
    fetcher.mockResolvedValue(response(200, progress));

    await expect(getProgress(token)).resolves.toEqual(progress);
    expect(fetcher.mock.calls[0][0]).toBe('https://api.example.test/api/v1/me/progress');
  });

  it('pide movimientos con cursor y límite codificados', async () => {
    fetcher.mockResolvedValue(response(200, { items: [movement], nextCursor: 'c2' }));

    await expect(getGemMovements(token, { cursor: 'a+b/c', limit: 20 })).resolves.toEqual({
      items: [movement],
      nextCursor: 'c2',
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.example.test/api/v1/me/gem-movements?limit=20&cursor=a%2Bb%2Fc',
    );
  });

  it('la primera página no envía cursor', async () => {
    fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

    await getGemMovements(token, { limit: 20 });
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.example.test/api/v1/me/gem-movements?limit=20',
    );
  });

  it.each([
    [401, 'AUTHENTICATION_REQUIRED'],
    [400, 'INVALID_CURSOR'],
    [422, 'VALIDATION_FAILED'],
    [500, 'INTERNAL_ERROR'],
  ])('traduce el %s del contrato a %s', async (status, code) => {
    fetcher.mockResolvedValue(
      response(
        status,
        { status, code, requestId: 'r1' },
        { 'Content-Type': 'application/problem+json' },
      ),
    );

    const error = await failure(getEconomy(token));
    expect(error).toBeInstanceOf(EconomyError);
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.retryAfterSeconds).toBeUndefined();
  });

  it('conserva el Retry-After del 429', async () => {
    fetcher.mockResolvedValue(
      response(429, { status: 429, code: 'RATE_LIMITED' }, { 'Retry-After': '42' }),
    );

    const error = await failure(getProgress(token));
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryAfterSeconds).toBe(42);
  });

  it('un error sin cuerpo usa un código según el estado', async () => {
    fetcher.mockResolvedValue(response(503, null));

    const error = await failure(getEconomy(token));
    expect(error.code).toBe('SERVER_UNAVAILABLE');
  });

  it('un fallo de red no inventa datos', async () => {
    fetcher.mockRejectedValue(new TypeError('Network request failed'));

    expect((await failure(getEconomy(token))).code).toBe('NETWORK_ERROR');
  });

  it('rechaza una respuesta que no cumple el contrato', async () => {
    fetcher.mockResolvedValue(response(200, { ...economy, gemas: '150' }));

    expect((await failure(getEconomy(token))).code).toBe('UNEXPECTED_RESPONSE');
  });

  it('rechaza un movimiento mal formado', async () => {
    fetcher.mockResolvedValue(
      response(200, { items: [{ ...movement, tipo: 'OTRO' }], nextCursor: null }),
    );

    expect((await failure(getGemMovements(token, { limit: 20 }))).code).toBe('UNEXPECTED_RESPONSE');
  });

  it('no hace solicitudes con una URL insegura', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://api.example.test';

    expect((await failure(getEconomy(token))).code).toBe('API_CONFIGURATION_INVALID');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('tiene un mensaje para cada error, con la espera del 429', () => {
    expect(economyErrorMessage(new EconomyError('RATE_LIMITED', 429, 42))).toBe(
      'Hiciste muchas consultas seguidas. Intenta de nuevo en 42 s.',
    );
    expect(economyErrorMessage(new EconomyError('AUTHENTICATION_REQUIRED', 401))).toBe(
      'Tu sesión ya no es válida. Cierra sesión y vuelve a entrar.',
    );
    expect(economyErrorMessage(new Error('x'))).toBe(
      'No pudimos cargar tus datos. Intenta de nuevo.',
    );
  });
});
