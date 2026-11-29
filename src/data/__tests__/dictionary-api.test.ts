import {
  DICTIONARY_PAGE_SIZE,
  DictionaryError,
  dictionaryErrorMessage,
  getDictionaryTerm,
  listDictionaryTerms,
  safeSourceUrl,
  validateFilter,
} from '@/data/dictionary-api';
import { sampleTerm } from '@/test-utils/dictionary';

const token = 'access-test';
const termId = 'd0000000-0000-4000-8000-000000000001';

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
    return error as DictionaryError;
  }
  throw new Error('La solicitud no falló.');
}

function calledUrl(fetcher: jest.SpyInstance) {
  return new URL(fetcher.mock.calls[0][0] as string);
}

describe('Cliente del diccionario', () => {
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

  describe('URL, Authorization y codificación', () => {
    it('lista con Bearer, página de 20 y sin cuerpo, cuenta ni Idempotency-Key', async () => {
      fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

      await listDictionaryTerms(token, {});

      const url = calledUrl(fetcher);
      expect(`${url.origin}${url.pathname}`).toBe('https://api.example.test/api/v1/dictionary/terms');
      expect([...url.searchParams.entries()]).toEqual([['limit', String(DICTIONARY_PAGE_SIZE)]]);
      const init = fetcher.mock.calls[0][1] as RequestInit;
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer access-test');
      expect(headers['Idempotency-Key']).toBeUndefined();
      expect(url.search).not.toMatch(/player|account|session|cuenta|jugador/i);
    });

    it('codifica q, categoría exacta y cursor opaco sin alterarlos', async () => {
      fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));
      const cursor = 'eyJ2IjoxfQ.a-b_c+/=';

      await listDictionaryTerms(token, {
        q: '50% & _datos_',
        categoria: 'Ética Ñ',
        cursor,
        limit: 5,
      });

      const url = calledUrl(fetcher);
      expect(url.searchParams.get('q')).toBe('50% & _datos_');
      expect(url.searchParams.get('categoria')).toBe('Ética Ñ');
      expect(url.searchParams.get('cursor')).toBe(cursor);
      expect(url.searchParams.get('limit')).toBe('5');
    });

    it('omite q y categoría vacías', async () => {
      fetcher.mockResolvedValue(response(200, { items: [], nextCursor: null }));

      await listDictionaryTerms(token, { q: '', categoria: '' });

      expect(calledUrl(fetcher).searchParams.has('q')).toBe(false);
      expect(calledUrl(fetcher).searchParams.has('categoria')).toBe(false);
    });

    it('pide el detalle por su UUID codificado en la ruta', async () => {
      fetcher.mockResolvedValue(response(200, sampleTerm(1)));

      await getDictionaryTerm(token, termId);

      expect(fetcher.mock.calls[0][0]).toBe(
        `https://api.example.test/api/v1/dictionary/terms/${termId}`,
      );
    });

    it('rechaza un ID que no es UUID sin llamar al servidor', async () => {
      const error = await failure(getDictionaryTerm(token, '../me/economy'));

      expect(error.code).toBe('INVALID_TERM_ID');
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('rechaza una API configurada sin HTTPS fuera de desarrollo local', async () => {
      process.env.EXPO_PUBLIC_API_URL = 'http://api.example.test';

      const error = await failure(listDictionaryTerms(token, {}));

      expect(error.code).toBe('API_CONFIGURATION_INVALID');
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe('Límites de entrada', () => {
    it('acepta de 1 a 120 puntos de código, contando emojis como uno', () => {
      expect(validateFilter('a')).toBeNull();
      expect(validateFilter('😀'.repeat(120))).toBeNull();
      expect(validateFilter('a'.repeat(120))).toBeNull();
    });

    it('rechaza más de 120 puntos de código y el carácter NUL', () => {
      expect(validateFilter('a'.repeat(121))).toBe('TOO_LONG');
      expect(validateFilter('😀'.repeat(121))).toBe('TOO_LONG');
      expect(validateFilter('ab\u0000c')).toBe('NUL');
    });

    it('no envía filtros ni límites fuera de rango', async () => {
      for (const filters of [
        { q: 'a'.repeat(121) },
        { categoria: 'x\u0000' },
        { limit: 0 },
        { limit: 101 },
        { limit: 2.5 },
        { cursor: 'c'.repeat(513) },
      ]) {
        const error = await failure(listDictionaryTerms(token, filters));
        expect(error.code).toBe('VALIDATION_FAILED');
      }
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  describe('Estructura de respuesta', () => {
    it('devuelve términos con fuente nullable y el cursor siguiente', async () => {
      const withSource = sampleTerm(2, { fuenteUrl: 'https://fuente.example.test/a' });
      fetcher.mockResolvedValue(
        response(200, { items: [sampleTerm(1), withSource], nextCursor: 'next.sig' }),
      );

      await expect(listDictionaryTerms(token, {})).resolves.toEqual({
        items: [sampleTerm(1), withSource],
        nextCursor: 'next.sig',
      });
    });

    it('devuelve el detalle con fuente null', async () => {
      fetcher.mockResolvedValue(response(200, sampleTerm(1)));

      await expect(getDictionaryTerm(token, termId)).resolves.toEqual(sampleTerm(1));
    });

    it.each([
      ['sin items', { nextCursor: null }],
      ['items no es lista', { items: {}, nextCursor: null }],
      ['sin nextCursor', { items: [] }],
      ['cursor numérico', { items: [], nextCursor: 3 }],
      ['término sin ejemplo', { items: [{ ...sampleTerm(1), ejemplo: undefined }], nextCursor: null }],
      ['nombre vacío', { items: [sampleTerm(1, { nombre: '' })], nextCursor: null }],
      ['ID no UUID', { items: [sampleTerm(1, { id: 'abc' })], nextCursor: null }],
      ['fuente numérica', { items: [{ ...sampleTerm(1), fuenteUrl: 4 }], nextCursor: null }],
      ['más de 100 términos', { items: Array.from({ length: 101 }, (_, i) => sampleTerm(i)), nextCursor: null }],
      ['cuerpo nulo', null],
    ])('una respuesta malformada (%s) es un error, no una lista vacía', async (_case, body) => {
      fetcher.mockResolvedValue(response(200, body));

      const error = await failure(listDictionaryTerms(token, {}));

      expect(error.code).toBe('UNEXPECTED_RESPONSE');
    });

    it('un detalle malformado es un error', async () => {
      fetcher.mockResolvedValue(response(200, { ...sampleTerm(1), definicion: null }));

      expect((await failure(getDictionaryTerm(token, termId))).code).toBe('UNEXPECTED_RESPONSE');
    });
  });

  describe('Errores', () => {
    it.each([
      [400, 'INVALID_CURSOR', 'INVALID_CURSOR'],
      [400, undefined, 'INVALID_REQUEST'],
      [401, 'AUTHENTICATION_REQUIRED', 'AUTHENTICATION_REQUIRED'],
      [401, undefined, 'AUTHENTICATION_REQUIRED'],
      [403, undefined, 'FORBIDDEN'],
      [404, 'RESOURCE_NOT_FOUND', 'RESOURCE_NOT_FOUND'],
      [404, undefined, 'RESOURCE_NOT_FOUND'],
      [422, 'VALIDATION_FAILED', 'VALIDATION_FAILED'],
      [500, 'INTERNAL_ERROR', 'INTERNAL_ERROR'],
      [503, undefined, 'SERVER_UNAVAILABLE'],
    ])('HTTP %i con código %s se convierte en %s', async (status, code, expected) => {
      fetcher.mockResolvedValue(response(status, code ? { status, code } : 'html'));

      const error = await failure(listDictionaryTerms(token, {}));

      expect(error).toBeInstanceOf(DictionaryError);
      expect(error.code).toBe(expected);
      expect(error.status).toBe(status);
    });

    it('un 429 conserva los segundos de Retry-After', async () => {
      fetcher.mockResolvedValue(
        response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '17' }),
      );

      const error = await failure(listDictionaryTerms(token, {}));

      expect(error.code).toBe('RATE_LIMITED');
      expect(error.retryAfterSeconds).toBe(17);
    });

    it('un 429 sin Retry-After válido no inventa una espera', async () => {
      fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': 'x' }));

      expect((await failure(getDictionaryTerm(token, termId))).retryAfterSeconds).toBeUndefined();
    });

    it('sin red es NETWORK_ERROR', async () => {
      fetcher.mockRejectedValue(new TypeError('Network request failed'));

      expect((await failure(listDictionaryTerms(token, {}))).code).toBe('NETWORK_ERROR');
    });

    it('cancela la solicitud lenta y la reporta como TIMEOUT', async () => {
      jest.useFakeTimers();
      fetcher.mockImplementation(
        (_url, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener('abort', () =>
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
            ),
          ),
      );

      const pending = failure(listDictionaryTerms(token, {}));
      jest.advanceTimersByTime(15000);

      expect((await pending).code).toBe('TIMEOUT');
    });
  });

  describe('Mensajes', () => {
    it.each([
      ['AUTHENTICATION_REQUIRED', /sesión/],
      ['RESOURCE_NOT_FOUND', /ya no está disponible/],
      ['INVALID_CURSOR', /desde el inicio/],
      ['NETWORK_ERROR', /conexión/],
      ['TIMEOUT', /tardó demasiado/],
      ['VALIDATION_FAILED', /120 caracteres/],
      ['INTERNAL_ERROR', /No pudimos cargar/],
    ])('%s tiene un mensaje sin detalles del servidor', (code, message) => {
      expect(dictionaryErrorMessage(new DictionaryError(code))).toMatch(message);
    });

    it('el 429 dice cuántos segundos esperar', () => {
      expect(dictionaryErrorMessage(new DictionaryError('RATE_LIMITED', 429, 9))).toMatch(/9 s/);
    });
  });

  describe('Fuente segura', () => {
    it.each([
      'https://fuente.example.test/ley?x=1#art-2',
      'http://fuente.example.test/a',
    ])('admite %s', (url) => {
      expect(safeSourceUrl(url)).toBe(url);
    });

    it('devuelve la URL normalizada, no el texto con espacios', () => {
      expect(safeSourceUrl('  https://fuente.example.test/a ')).toBe('https://fuente.example.test/a');
    });

    it.each([
      null,
      '',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'file:///etc/passwd',
      'criterika://perfil',
      '/perfil',
      'data:text/html,hola',
      'https://usuario:clave@fuente.example.test',
      'https://usuario@fuente.example.test',
      'ftp://fuente.example.test',
      'https://',
      'no es url',
    ])('rechaza %p', (url) => {
      expect(safeSourceUrl(url)).toBeNull();
    });
  });
});
