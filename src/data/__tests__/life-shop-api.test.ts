import { EconomyError } from '@/data/economy-api';
import {
  classifyPurchaseFailure,
  getLifePackages,
  getLifePurchase,
  purchaseLives,
} from '@/data/life-shop-api';
import { rejectedCopy, waitingCopy } from '@/data/life-shop-messages';
import { samplePackages, sampleReceipt } from '@/test-utils/life-shop';

const token = 'access-test';
const key = 'a0000000-0000-4000-8000-000000000001';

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

describe('Cliente de la tienda de vidas', () => {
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

  it('consulta los paquetes con disponibilidad, motivos y economía', async () => {
    fetcher.mockResolvedValue(response(200, samplePackages));

    await expect(getLifePackages(token)).resolves.toEqual(samplePackages);

    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/v1/shop/life-packages');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${token}` });
  });

  it('rechaza un paquete o un motivo fuera del contrato', async () => {
    fetcher.mockResolvedValue(
      response(200, {
        ...samplePackages,
        paquetes: [{ ...samplePackages.paquetes[0], motivosBloqueo: ['OTRO'] }],
      }),
    );
    expect((await failure(getLifePackages(token))).code).toBe('UNEXPECTED_RESPONSE');
  });

  it('compra con POST, el paquete y la Idempotency-Key de la intención', async () => {
    fetcher.mockResolvedValue(response(201, sampleReceipt, { 'Idempotency-Replayed': 'false' }));

    await expect(purchaseLives(token, 'VIDA_1', key)).resolves.toEqual({
      receipt: sampleReceipt,
      replayed: false,
    });

    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.test/api/v1/me/life-purchases');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ paqueteId: 'VIDA_1' }));
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    });
  });

  it('reconoce un replay por Idempotency-Replayed', async () => {
    fetcher.mockResolvedValue(response(201, sampleReceipt, { 'Idempotency-Replayed': 'true' }));
    expect((await purchaseLives(token, 'VIDA_1', key)).replayed).toBe(true);
  });

  it('consulta un recibo propio', async () => {
    fetcher.mockResolvedValue(response(200, sampleReceipt));

    await expect(getLifePurchase(token, sampleReceipt.id)).resolves.toEqual(sampleReceipt);
    expect(fetcher.mock.calls[0][0]).toBe(
      `https://api.example.test/api/v1/me/life-purchases/${sampleReceipt.id}`,
    );
  });

  it('un recibo ajeno o inexistente es 404 RESOURCE_NOT_FOUND', async () => {
    fetcher.mockResolvedValue(response(404, { code: 'RESOURCE_NOT_FOUND' }));

    const error = await failure(getLifePurchase(token, sampleReceipt.id));

    expect(error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    expect(rejectedCopy(error).title).toBe('No encontramos ese recibo');
  });

  it.each([
    [409, 'INSUFFICIENT_GEMS', 'rejected', 'Te faltan gemas'],
    [409, 'LIFE_CAP_EXCEEDED', 'rejected', 'Superarías el máximo de 5 vidas'],
    [403, 'ACCOUNT_RESTRICTED', 'rejected', 'Tu cuenta no puede comprar'],
    [403, 'ACCEPTANCE_REQUIRED', 'rejected', 'Acepta los documentos vigentes'],
    [409, 'IDEMPOTENCY_KEY_REUSED', 'rejected', 'No pudimos procesar la compra'],
    [409, 'STATE_CONFLICT', 'rejected', 'No pudimos confirmar la compra'],
    [422, 'VALIDATION_FAILED', 'rejected', 'No pudimos procesar la compra'],
    [401, 'AUTHENTICATION_REQUIRED', 'waiting', 'Tu sesión ya no es válida'],
    [500, 'INTERNAL_ERROR', 'uncertain', null],
    [503, 'SERVICE_UNAVAILABLE', 'uncertain', null],
  ])('%i %s es un resultado %s con su mensaje', async (status, code, kind, title) => {
    fetcher.mockResolvedValue(response(status, { code }));

    const error = await failure(purchaseLives(token, 'VIDA_1', key));

    expect(error).toMatchObject({ code, status });
    expect(classifyPurchaseFailure(error)).toBe(kind);
    if (kind === 'rejected') expect(rejectedCopy(error).title).toBe(title);
    if (kind === 'waiting') expect(waitingCopy(error).title).toBe(title);
  });

  it('409 REQUEST_IN_PROGRESS conserva Retry-After y es incierto', async () => {
    fetcher.mockResolvedValue(
      response(409, { code: 'REQUEST_IN_PROGRESS' }, { 'Retry-After': '1' }),
    );

    const error = await failure(purchaseLives(token, 'VIDA_1', key));

    expect(error).toMatchObject({ code: 'REQUEST_IN_PROGRESS', retryAfterSeconds: 1 });
    expect(classifyPurchaseFailure(error)).toBe('uncertain');
  });

  it('429 conserva Retry-After y deja la intención en espera', async () => {
    fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '30' }));

    const error = await failure(purchaseLives(token, 'VIDA_1', key));

    expect(error).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 30 });
    expect(classifyPurchaseFailure(error)).toBe('waiting');
    expect(waitingCopy(error).message).toMatch(/30 s/);
    expect(waitingCopy(error, 12).message).toMatch(/^Intenta de nuevo en 12 s\./);
    expect(waitingCopy(error, 0).message).toMatch(/^Ya puedes intentar de nuevo\./);
  });

  it('un timeout es NETWORK_ERROR y el resultado queda incierto', async () => {
    jest.useFakeTimers();
    fetcher.mockImplementation(
      (_url, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    );

    const pending = failure(purchaseLives(token, 'VIDA_1', key));
    jest.advanceTimersByTime(15000);
    const error = await pending;

    expect(error.code).toBe('NETWORK_ERROR');
    expect(classifyPurchaseFailure(error)).toBe('uncertain');
  });

  it('un 2xx ilegible no se toma como fallo: es incierto', async () => {
    fetcher.mockResolvedValue(response(201, { id: 'x' }));

    const error = await failure(purchaseLives(token, 'VIDA_1', key));

    expect(error.code).toBe('UNEXPECTED_RESPONSE');
    expect(classifyPurchaseFailure(error)).toBe('uncertain');
  });
});
