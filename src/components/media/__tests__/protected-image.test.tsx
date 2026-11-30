import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ProtectedImage } from '@/components/media/protected-image';
import { EconomyError } from '@/data/economy-api';
import * as mediaApi from '@/data/media-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

const A = '01900000-0000-7000-8000-0000000000aa';
const B = '01900000-0000-7000-8000-0000000000bb';
const NOW = Date.parse('2026-11-30T18:00:00Z');

const png = (tag: string): mediaApi.ProtectedMedia => ({
  contentType: 'image/png',
  uri: `data:image/png;base64,${tag}`,
});

function view(mediaId: string | null) {
  return (
    <ProtectedImage
      mediaId={mediaId}
      accessibilityLabel="Tu foto de perfil"
      style={{ width: 10, height: 10 }}
      fallback={<Text>Iniciales</Text>}
    />
  );
}

const imageUri = () => screen.getByLabelText('Tu foto de perfil').props.source?.uri;

describe('ProtectedImage', () => {
  let get: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    get = jest.spyOn(mediaApi, 'getProtectedMedia').mockResolvedValue(png('QQ=='));
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin medio muestra la alternativa y no pide nada', async () => {
    await render(view(null));
    expect(screen.getByText('Iniciales')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it('sin sesión del servidor no pide nada', async () => {
    resetSessionForTests();
    await render(view(A));
    expect(screen.getByText('Iniciales')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });

  it('pide los bytes con el token de la sesión y los muestra desde memoria', async () => {
    const pending = deferred<mediaApi.ProtectedMedia>();
    get.mockReturnValueOnce(pending.promise);
    await render(view(A));
    expect(screen.getByText('Iniciales')).toBeTruthy();

    await act(async () => pending.resolve(png('QQ==')));

    expect(get).toHaveBeenCalledWith('token-ana', A, expect.any(AbortSignal));
    expect(imageUri()).toBe('data:image/png;base64,QQ==');
    expect(screen.queryByText('Iniciales')).toBeNull();
  });

  it('un 404 deja la alternativa sin reintentos', async () => {
    get.mockRejectedValue(new EconomyError('RESOURCE_NOT_FOUND', 404));
    await render(view(A));
    await act(async () => {});

    expect(screen.getByText('Iniciales')).toBeTruthy();
    expect(screen.queryByLabelText('Reintentar imagen')).toBeNull();
  });

  it('un error de red ofrece reintentar y el reintento vuelve a pedir', async () => {
    get.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(view(A));
    await act(async () => {});

    await fireEvent.press(screen.getByLabelText('Reintentar imagen'));
    await act(async () => {});

    expect(get).toHaveBeenCalledTimes(2);
    expect(imageUri()).toBe('data:image/png;base64,QQ==');
  });

  it('tras un 429 no reintenta antes de Retry-After', async () => {
    get.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 5));
    await render(view(A));
    await act(async () => {});

    await fireEvent.press(screen.getByLabelText('Reintentar imagen'));
    await act(async () => {});
    expect(get).toHaveBeenCalledTimes(1);

    (Date.now as jest.Mock).mockReturnValue(NOW + 5000);
    await fireEvent.press(screen.getByLabelText('Reintentar imagen'));
    await act(async () => {});
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('descarta la respuesta tardía de un medio anterior', async () => {
    const slow = deferred<mediaApi.ProtectedMedia>();
    get.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(png('Qg=='));
    const { rerender } = await render(view(A));

    await rerender(view(B));
    await act(async () => {});
    await act(async () => slow.resolve(png('QQ==')));

    expect(imageUri()).toBe('data:image/png;base64,Qg==');
    expect((get.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
  });

  it('al cambiar de cuenta olvida la imagen y descarta la respuesta tardía (A → B)', async () => {
    await render(view(A));
    await act(async () => {});
    expect(imageUri()).toBe('data:image/png;base64,QQ==');

    const slow = deferred<mediaApi.ProtectedMedia>();
    get.mockReturnValueOnce(slow.promise);
    await act(async () => startSessionForTests(liveSession('beto')));

    // B's request is in flight: A's image is no longer shown.
    expect(screen.getByText('Iniciales')).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith('token-beto', A, expect.any(AbortSignal));

    await act(async () => resetSessionForTests());
    await act(async () => slow.resolve(png('Qg==')));
    expect(screen.getByText('Iniciales')).toBeTruthy();
  });

  describe('con el cliente real y el cuerpo todavía en descarga', () => {
    const original = process.env.EXPO_PUBLIC_API_URL;
    let fetcher: jest.SpyInstance;

    /** Headers already received; the bytes arrive when `body` settles. */
    const image = (body: Promise<ArrayBuffer>) =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        json: async () => null,
        arrayBuffer: () => body,
      }) as unknown as Response;
    const signalOf = (call: number) => (fetcher.mock.calls[call][1] as RequestInit).signal;

    beforeEach(() => {
      get.mockRestore();
      process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
      fetcher = jest.spyOn(globalThis, 'fetch');
    });
    afterEach(() => {
      process.env.EXPO_PUBLIC_API_URL = original;
    });

    it('un cambio de medio no muestra la imagen anterior y cancela su lectura', async () => {
      const bodyA = deferred<ArrayBuffer>();
      fetcher.mockImplementation(async (url: string) =>
        image(url.endsWith(A) ? bodyA.promise : Promise.resolve(new Uint8Array([66]).buffer)),
      );
      const { rerender } = await render(view(A));
      await act(async () => {});

      await rerender(view(B));
      await act(async () => {});
      await act(async () => bodyA.resolve(new Uint8Array([65]).buffer));

      expect(signalOf(0)?.aborted).toBe(true);
      expect(imageUri()).toBe('data:image/png;base64,Qg==');
    });

    it('un cambio de cuenta no muestra la imagen de la cuenta anterior', async () => {
      const bodies = [deferred<ArrayBuffer>(), deferred<ArrayBuffer>()];
      fetcher.mockImplementation(async () => image(bodies[fetcher.mock.calls.length - 1].promise));
      await render(view(A));
      await act(async () => {});

      await act(async () => startSessionForTests(liveSession('beto')));
      await act(async () => bodies[0].resolve(new Uint8Array([65]).buffer));

      expect(signalOf(0)?.aborted).toBe(true);
      expect(screen.getByText('Iniciales')).toBeTruthy();

      await act(async () => bodies[1].resolve(new Uint8Array([66]).buffer));
      expect((fetcher.mock.calls[1][1] as RequestInit).headers).toMatchObject({
        Authorization: 'Bearer token-beto',
      });
      expect(imageUri()).toBe('data:image/png;base64,Qg==');
    });
  });
});
