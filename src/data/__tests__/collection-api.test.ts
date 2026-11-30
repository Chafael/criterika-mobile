import {
  COLLECTION_PAGE_SIZE,
  CollectionError,
  collectionErrorMessage,
  getCollectionCard,
  listCollectionCards,
} from '@/data/collection-api';
import { sampleCard } from '@/test-utils/collection';

const token = 'access-test';
const cardId = 'c0000000-0000-4000-8000-000000000001';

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
    return error as CollectionError;
  }
  throw new Error('La solicitud no falló.');
}

function calledUrl(fetcher: jest.SpyInstance) {
  return new URL(fetcher.mock.calls[0][0] as string);
}

describe('Cliente de la colección', () => {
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

  describe('solicitudes', () => {
    it('lista con Bearer, página de 20, sin cuerpo ni Idempotency-Key', async () => {
      fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

      await listCollectionCards(token, {});

      const url = calledUrl(fetcher);
      expect(`${url.origin}${url.pathname}`).toBe('https://api.example.test/api/v1/collection/cards');
      expect([...url.searchParams.entries()]).toEqual([['limit', String(COLLECTION_PAGE_SIZE)]]);
      const init = fetcher.mock.calls[0][1] as RequestInit;
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${token}`);
      expect(headers).not.toHaveProperty('Idempotency-Key');
    });

    it('envía el cursor opaco tal como llegó', async () => {
      fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

      await listCollectionCards(token, { cursor: 'eyJ2IjoxfQ.firma-_' });

      expect(calledUrl(fetcher).searchParams.get('cursor')).toBe('eyJ2IjoxfQ.firma-_');
    });

    it('no envía un límite fuera de 1 a 100 ni un cursor de más de 512 caracteres', async () => {
      expect((await failure(listCollectionCards(token, { limit: 101 }))).code).toBe('VALIDATION_FAILED');
      expect((await failure(listCollectionCards(token, { cursor: 'x'.repeat(513) }))).code).toBe(
        'VALIDATION_FAILED',
      );
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('pide el detalle por identificador codificado', async () => {
      fetcher.mockResolvedValue(response(200, sampleCard(1)));

      await getCollectionCard(token, cardId);

      expect(calledUrl(fetcher).pathname).toBe(`/api/v1/collection/cards/${cardId}`);
    });

    it('rechaza localmente un identificador que no es UUID', async () => {
      expect((await failure(getCollectionCard(token, '../perfil'))).code).toBe('INVALID_CARD_ID');
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe('respuestas', () => {
    it('devuelve la página con carta sin adquirir y carta con etapas', async () => {
      const locked = sampleCard(1);
      const owned = sampleCard(2, { obtenida: true, etapaActual: 1 });
      fetcher.mockResolvedValue(response(200, { items: [locked, owned], nextCursor: 'siguiente' }));

      const page = await listCollectionCards(token, {});

      expect(page).toEqual({ items: [locked, owned], nextCursor: 'siguiente' });
    });

    it.each([
      ['una carta sin adquirir con imagen base', { ...sampleCard(1), imagenBaseMediaId: 'b0000000-0000-4000-8000-000000000001' }],
      [
        'una etapa sin adquirir con imagen',
        (() => {
          const card = sampleCard(1, { obtenida: true });
          card.evoluciones[0] = { ...card.evoluciones[0], imagenMediaId: 'e1000000-0000-4000-8000-000000000001' };
          return card;
        })(),
      ],
      ['dos etapas en lugar de tres', { ...sampleCard(1), evoluciones: sampleCard(1).evoluciones.slice(0, 2) }],
      ['etapas fuera de orden', { ...sampleCard(1), evoluciones: [...sampleCard(1).evoluciones].reverse() }],
      ['etapa actual fuera de rango', { ...sampleCard(1, { obtenida: true }), etapaActual: 4 }],
      ['nombre vacío', { ...sampleCard(1), nombre: '' }],
      ['identificador inválido', { ...sampleCard(1), id: 'no-uuid' }],
    ])('trata como respuesta inesperada %s', async (_name, card) => {
      fetcher.mockResolvedValue(response(200, card));

      expect((await failure(getCollectionCard(token, cardId))).code).toBe('UNEXPECTED_RESPONSE');
    });

    it('trata como inesperado un cursor siguiente vacío o demasiado largo', async () => {
      fetcher.mockResolvedValueOnce(response(200, { items: [], nextCursor: '' }));
      expect((await failure(listCollectionCards(token, {}))).code).toBe('UNEXPECTED_RESPONSE');
      fetcher.mockResolvedValueOnce(response(200, { items: [], nextCursor: 'x'.repeat(513) }));
      expect((await failure(listCollectionCards(token, {}))).code).toBe('UNEXPECTED_RESPONSE');
    });
  });

  describe('errores', () => {
    it.each([
      [400, 'INVALID_CURSOR'],
      [401, 'AUTHENTICATION_REQUIRED'],
      [404, 'RESOURCE_NOT_FOUND'],
      [422, 'VALIDATION_FAILED'],
      [500, 'INTERNAL_ERROR'],
    ])('%i usa el código del problema %s', async (status, code) => {
      fetcher.mockResolvedValue(response(status, { code }));

      const error = await failure(listCollectionCards(token, {}));

      expect(error).toBeInstanceOf(CollectionError);
      expect([error.code, error.status]).toEqual([code, status]);
    });

    it('429 conserva Retry-After en segundos', async () => {
      fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '12' }));

      const error = await failure(getCollectionCard(token, cardId));

      expect([error.code, error.retryAfterSeconds]).toEqual(['RATE_LIMITED', 12]);
    });

    it('sin red o sin respuesta a tiempo informa NETWORK_ERROR o TIMEOUT', async () => {
      fetcher.mockRejectedValueOnce(new TypeError('Network request failed'));
      expect((await failure(listCollectionCards(token, {}))).code).toBe('NETWORK_ERROR');

      jest.useFakeTimers();
      fetcher.mockImplementationOnce(
        (_url, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
          ),
      );
      const pending = failure(listCollectionCards(token, {}));
      jest.advanceTimersByTime(15000);
      expect((await pending).code).toBe('TIMEOUT');
    });

    it('cancela la solicitud con la señal del llamador', async () => {
      const controller = new AbortController();
      fetcher.mockImplementation(
        (_url, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
          ),
      );
      const pending = failure(listCollectionCards(token, {}, controller.signal));
      controller.abort();

      expect((await pending).code).toBe('ABORTED');
    });
  });

  it('los mensajes no exponen detalles del servidor', () => {
    expect(collectionErrorMessage(new CollectionError('RESOURCE_NOT_FOUND', 404))).toBe(
      'Esta carta ya no está disponible para tu cuenta.',
    );
    expect(collectionErrorMessage(new CollectionError('RATE_LIMITED', 429, 8))).toMatch(/8 s/);
    expect(collectionErrorMessage(new CollectionError('AUTHENTICATION_REQUIRED', 401))).toMatch(
      /Vuelve a iniciar sesión/,
    );
    expect(collectionErrorMessage(new Error('stack interno'))).toBe(
      'No pudimos cargar tu colección. Intenta de nuevo.',
    );
  });
});
