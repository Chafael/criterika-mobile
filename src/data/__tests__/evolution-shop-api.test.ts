import { EconomyError } from '@/data/economy-api';
import { getEvolutionPurchase, purchaseEvolution } from '@/data/evolution-shop-api';
import { evolutionRejectedCopy } from '@/data/evolution-shop-messages';
import { sampleEvolutionReceipt } from '@/test-utils/evolution-shop';

const token = 'access-test';
const key = '01900000-0000-7000-8000-000000000001';
const cardId = sampleEvolutionReceipt.cartaId;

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

describe('Cliente de compra de evoluciones', () => {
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

  it('envía la etapa con la clave y devuelve el comprobante', async () => {
    fetcher.mockResolvedValue(response(201, sampleEvolutionReceipt));

    const result = await purchaseEvolution(token, cardId, 1, key);

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(`https://api.example.test/api/v1/collection/cards/${cardId}/evolutions`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ etapa: 1 });
    expect(init.headers['Idempotency-Key']).toBe(key);
    expect(result).toEqual({ receipt: sampleEvolutionReceipt, replayed: false });
  });

  it('marca el replay del servidor', async () => {
    fetcher.mockResolvedValue(
      response(201, sampleEvolutionReceipt, { 'Idempotency-Replayed': 'true' }),
    );

    await expect(purchaseEvolution(token, cardId, 1, key)).resolves.toMatchObject({
      replayed: true,
    });
  });

  it('un comprobante de otra carta u otra etapa no se acepta como confirmación', async () => {
    fetcher.mockResolvedValue(response(201, { ...sampleEvolutionReceipt, etapa: 2 }));
    expect((await failure(purchaseEvolution(token, cardId, 1, key))).code).toBe(
      'UNEXPECTED_RESPONSE',
    );
  });

  it('una carta mal formada en el comprobante es una respuesta inesperada', async () => {
    fetcher.mockResolvedValue(
      response(201, { ...sampleEvolutionReceipt, carta: { id: 'no-es-uuid' } }),
    );
    const error = await failure(purchaseEvolution(token, cardId, 1, key));
    expect(error).toBeInstanceOf(EconomyError);
    expect(error.code).toBe('UNEXPECTED_RESPONSE');
  });

  it('conserva el código del problema y el Retry-After', async () => {
    fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }));
    const error = await failure(purchaseEvolution(token, cardId, 1, key));
    expect(error).toMatchObject({ code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 7 });
  });

  it('lee el comprobante propio por su id', async () => {
    fetcher.mockResolvedValue(response(200, sampleEvolutionReceipt));

    await expect(getEvolutionPurchase(token, sampleEvolutionReceipt.id)).resolves.toEqual(
      sampleEvolutionReceipt,
    );
    expect(fetcher.mock.calls[0][0]).toBe(
      `https://api.example.test/api/v1/me/evolution-purchases/${sampleEvolutionReceipt.id}`,
    );
  });

  it('un comprobante ajeno responde 404 y no se muestra', async () => {
    fetcher.mockResolvedValue(response(404, { code: 'RESOURCE_NOT_FOUND' }));
    expect((await failure(getEvolutionPurchase(token, sampleEvolutionReceipt.id))).code).toBe(
      'RESOURCE_NOT_FOUND',
    );
  });

  it.each([
    'INSUFFICIENT_GEMS',
    'EVOLUTION_ALREADY_OWNED',
    'EVOLUTION_ORDER_REQUIRED',
    'STATE_CONFLICT',
    'ACCOUNT_RESTRICTED',
    'ACCEPTANCE_REQUIRED',
  ])('%s tiene un mensaje propio', (code) => {
    const copy = evolutionRejectedCopy(new EconomyError(code, 409));
    expect(copy.title).not.toBe(evolutionRejectedCopy(new EconomyError('OTRO', 400)).title);
  });
});
