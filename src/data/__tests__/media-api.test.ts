import { EconomyError } from '@/data/economy-api';
import {
  AVATAR_MAX_BYTES,
  bytesToBase64,
  checkAvatarAsset,
  deleteMyAvatar,
  getProtectedMedia,
  replaceMyAvatar,
} from '@/data/media-api';
import { deferred } from '@/test-utils/dictionary';

const key = '01900000-0000-7000-8000-000000000001';
const mediaId = '01900000-0000-7000-8000-0000000000aa';

function bytes(values: number[]) {
  return new Uint8Array(values).buffer;
}

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  raw?: ArrayBuffer,
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => {
      if (body === undefined) throw new SyntaxError('empty');
      return body;
    },
    arrayBuffer: async () => raw ?? new ArrayBuffer(0),
  } as unknown as Response;
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as EconomyError;
  }
  throw new Error('La solicitud no falló.');
}

const mediaInfo = {
  id: mediaId,
  tipoContenido: 'image/png',
  bytes: 4,
  creadoEn: '2026-11-30T18:00:00Z',
  ancho: 1,
  alto: 1,
};

describe('Cliente de medios protegidos y avatar', () => {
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

  describe('bytesToBase64', () => {
    it('codifica con relleno igual que el estándar', () => {
      expect(bytesToBase64(new Uint8Array([]))).toBe('');
      expect(bytesToBase64(new Uint8Array([102]))).toBe('Zg==');
      expect(bytesToBase64(new Uint8Array([102, 111]))).toBe('Zm8=');
      expect(bytesToBase64(new Uint8Array([102, 111, 111]))).toBe('Zm9v');
      expect(bytesToBase64(new Uint8Array([0xff, 0xfe, 0x00, 0x10]))).toBe('//4AEA==');
    });
  });

  describe('GET /media/{mediaId}', () => {
    it('pide los bytes con Bearer y no-store, sin token en la URL', async () => {
      fetcher.mockResolvedValue(
        response(200, undefined, { 'Content-Type': 'image/png' }, bytes([137, 80, 78, 71])),
      );

      const media = await getProtectedMedia('token-a', mediaId);

      const [url, init] = fetcher.mock.calls[0];
      expect(url).toBe(`https://api.example.test/api/v1/media/${mediaId}`);
      expect(String(url)).not.toContain('token');
      expect(init.method).toBe('GET');
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer token-a',
        'Cache-Control': 'no-store',
      });
      expect(media).toEqual({ contentType: 'image/png', uri: 'data:image/png;base64,iVBORw==' });
    });

    it('acepta el tipo con parámetros y rechaza lo que no es imagen', async () => {
      fetcher.mockResolvedValueOnce(
        response(200, undefined, { 'Content-Type': 'image/webp; q=1' }, bytes([1])),
      );
      expect((await getProtectedMedia('t', mediaId)).contentType).toBe('image/webp');

      fetcher.mockResolvedValueOnce(
        response(200, undefined, { 'Content-Type': 'application/pdf' }, bytes([1])),
      );
      expect((await failure(getProtectedMedia('t', mediaId))).code).toBe('UNEXPECTED_RESPONSE');

      fetcher.mockResolvedValueOnce(
        response(200, undefined, { 'Content-Type': 'image/png' }, new ArrayBuffer(0)),
      );
      expect((await failure(getProtectedMedia('t', mediaId))).code).toBe('UNEXPECTED_RESPONSE');
    });

    it('no envía nada si el identificador no es un UUID', async () => {
      const error = await failure(getProtectedMedia('t', '../me'));
      expect(error.code).toBe('INVALID_REQUEST');
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('traduce 404, 401 y 429 con Retry-After', async () => {
      fetcher.mockResolvedValueOnce(response(404, { code: 'RESOURCE_NOT_FOUND' }));
      expect(await failure(getProtectedMedia('t', mediaId))).toMatchObject({
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
      });

      fetcher.mockResolvedValueOnce(response(401, undefined));
      expect((await failure(getProtectedMedia('t', mediaId))).code).toBe('AUTHENTICATION_REQUIRED');

      fetcher.mockResolvedValueOnce(
        response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }),
      );
      expect(await failure(getProtectedMedia('t', mediaId))).toMatchObject({
        code: 'RATE_LIMITED',
        retryAfterSeconds: 7,
      });
    });

    it('una caída de red es NETWORK_ERROR', async () => {
      fetcher.mockRejectedValue(new TypeError('Network request failed'));
      expect((await failure(getProtectedMedia('t', mediaId))).code).toBe('NETWORK_ERROR');
    });

    it('respeta la cancelación del llamador', async () => {
      const controller = new AbortController();
      fetcher.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const pending = getProtectedMedia('t', mediaId, controller.signal);
      controller.abort();
      expect((await failure(pending)).code).toBe('ABORTED');
    });
  });

  describe('timeout y cancelación hasta consumir el cuerpo', () => {
    const file = { uri: 'file:///cache/a.png', name: 'avatar.png', type: 'image/png' };

    /** Headers arrive at once; the body read starts and never ends. */
    function stalledBody(kind: 'arrayBuffer' | 'json', headers: Record<string, string>) {
      const reading = deferred<void>();
      fetcher.mockImplementation(async () => ({
        ...response(200, undefined, headers),
        [kind]: () => {
          reading.resolve();
          return new Promise(() => undefined);
        },
      }));
      return reading.promise;
    }

    function trackedSignal(controller = new AbortController()) {
      const add = jest.spyOn(controller.signal, 'addEventListener');
      const remove = jest.spyOn(controller.signal, 'removeEventListener');
      return { controller, add, remove };
    }

    afterEach(() => jest.useRealTimers());

    it('cabeceras recibidas y cuerpo que no termina: vence el timeout', async () => {
      jest.useFakeTimers();
      const reading = stalledBody('arrayBuffer', { 'Content-Type': 'image/png' });
      const result = failure(getProtectedMedia('t', mediaId));

      await reading;
      jest.advanceTimersByTime(15000);

      expect((await result).code).toBe('NETWORK_ERROR');
      expect((fetcher.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
    });

    it('cancelar mientras arrayBuffer está pendiente aborta la lectura y no entrega imagen', async () => {
      const { controller, add, remove } = trackedSignal();
      const reading = stalledBody('arrayBuffer', { 'Content-Type': 'image/png' });
      const result = getProtectedMedia('t', mediaId, controller.signal);

      await reading;
      controller.abort();

      expect((await failure(result)).code).toBe('ABORTED');
      expect((fetcher.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
      expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
    });

    it('carga con cabeceras recibidas y JSON detenido: vence el timeout', async () => {
      jest.useFakeTimers();
      const reading = stalledBody('json', { 'Idempotency-Replayed': 'false' });
      const result = failure(replaceMyAvatar('t', { key, file }));

      await reading;
      jest.advanceTimersByTime(15000);

      expect((await result).code).toBe('NETWORK_ERROR');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('una señal ya cancelada no inicia la descarga', async () => {
      const controller = new AbortController();
      controller.abort();
      expect((await failure(getProtectedMedia('t', mediaId, controller.signal))).code).toBe('ABORTED');
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('quita el listener y el temporizador al terminar bien o con error', async () => {
      jest.useFakeTimers();
      const ok = trackedSignal();
      fetcher.mockResolvedValueOnce(
        response(200, undefined, { 'Content-Type': 'image/png' }, bytes([1])),
      );
      await getProtectedMedia('t', mediaId, ok.controller.signal);
      expect(ok.remove).toHaveBeenCalledWith('abort', ok.add.mock.calls[0][1]);
      expect(jest.getTimerCount()).toBe(0);

      const failed = trackedSignal();
      fetcher.mockResolvedValueOnce(response(404, { code: 'RESOURCE_NOT_FOUND' }));
      await failure(getProtectedMedia('t', mediaId, failed.controller.signal));
      expect(failed.remove).toHaveBeenCalledWith('abort', failed.add.mock.calls[0][1]);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('PUT /me/avatar', () => {
    const file = { uri: 'file:///cache/a.png', name: 'avatar.png', type: 'image/png' };

    it('envía un multipart con el único campo archivo y la clave de la intención', async () => {
      fetcher.mockResolvedValue(response(200, mediaInfo, { 'Idempotency-Replayed': 'true' }));

      const result = await replaceMyAvatar('token-a', { key, file });

      const [url, init] = fetcher.mock.calls[0];
      expect(url).toBe('https://api.example.test/api/v1/me/avatar');
      expect(init.method).toBe('PUT');
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer token-a',
        'Idempotency-Key': key,
        'Cache-Control': 'no-store',
      });
      // The boundary is set by fetch: a manual Content-Type would break it.
      expect(init.headers['Content-Type']).toBeUndefined();
      expect(init.body).toBeInstanceOf(FormData);
      expect(result).toEqual({ media: mediaInfo, replayed: true });
    });

    it('rechaza una respuesta que no cumple MediaInfo', async () => {
      fetcher.mockResolvedValue(response(200, { ...mediaInfo, id: 'x' }));
      expect((await failure(replaceMyAvatar('t', { key, file }))).code).toBe('UNEXPECTED_RESPONSE');
    });

    it('conserva el código y el estado de 413, 415 y 503', async () => {
      fetcher.mockResolvedValueOnce(response(413, { code: 'PAYLOAD_TOO_LARGE' }));
      expect(await failure(replaceMyAvatar('t', { key, file }))).toMatchObject({ status: 413 });

      fetcher.mockResolvedValueOnce(response(415, { code: 'UNSUPPORTED_MEDIA_TYPE' }));
      expect((await failure(replaceMyAvatar('t', { key, file }))).code).toBe(
        'UNSUPPORTED_MEDIA_TYPE',
      );

      fetcher.mockResolvedValueOnce(
        response(503, { code: 'SERVICE_UNAVAILABLE' }, { 'Retry-After': '5' }),
      );
      expect(await failure(replaceMyAvatar('t', { key, file }))).toMatchObject({
        status: 503,
        retryAfterSeconds: 5,
      });
    });
  });

  describe('DELETE /me/avatar', () => {
    it('retira con la clave de la intención', async () => {
      fetcher.mockResolvedValue(response(204, undefined));

      await deleteMyAvatar('token-a', { key });

      const [url, init] = fetcher.mock.calls[0];
      expect(url).toBe('https://api.example.test/api/v1/me/avatar');
      expect(init.method).toBe('DELETE');
      expect(init.headers).toMatchObject({ 'Idempotency-Key': key });
    });
  });

  describe('checkAvatarAsset', () => {
    const asset = { uri: 'file:///a.jpg', width: 800, height: 800, fileSize: 1000 };

    it('acepta una imagen dentro de los límites del contrato', () => {
      expect(checkAvatarAsset({ ...asset, mimeType: 'image/jpeg' })).toBeNull();
      expect(checkAvatarAsset({ ...asset, fileSize: AVATAR_MAX_BYTES })).toBeNull();
    });

    it('detecta tamaño y dimensiones antes de subir; el tipo lo decide el servidor por firma', () => {
      expect(checkAvatarAsset({ ...asset, fileSize: AVATAR_MAX_BYTES + 1 })).toBe('too-large');
      expect(checkAvatarAsset({ ...asset, width: 4097 })).toBe('dimensions');
      expect(checkAvatarAsset({ ...asset, height: 4097 })).toBe('dimensions');
      // The picker may report HEIC for a file it already converted to JPEG.
      expect(checkAvatarAsset({ ...asset, mimeType: 'image/heic' })).toBeNull();
      // Unknown size or dimensions (0) are left to the server.
      expect(checkAvatarAsset({ uri: 'file:///b.png', width: 0, height: 0 })).toBeNull();
    });
  });
});
