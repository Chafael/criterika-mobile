import * as ImagePicker from 'expo-image-picker';

import {
  cancelAvatarSelection,
  confirmAvatar,
  dismissAvatarResult,
  getAvatarState,
  pickAvatar,
  removeAvatar,
  resetAvatarForTests,
  selectAvatar,
  type LiveAvatar,
} from '@/data/avatar-store';
import { EconomyError } from '@/data/economy-api';
import * as mediaApi from '@/data/media-api';
import * as profileStore from '@/data/profile-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

const NOW = Date.parse('2026-11-30T18:00:00Z');
const asset = {
  uri: 'file:///cache/picked.jpg',
  width: 1024,
  height: 1024,
  fileSize: 200_000,
  mimeType: 'image/jpeg',
  fileName: 'IMG_1.jpg',
};
const info: mediaApi.MediaInfo = {
  id: '01900000-0000-7000-8000-0000000000aa',
  tipoContenido: 'image/jpeg',
  bytes: 180_000,
  creadoEn: '2026-11-30T18:00:00Z',
  ancho: 1024,
  alto: 1024,
};

function live(): LiveAvatar {
  const state = getAvatarState();
  if (state.mode !== 'live') throw new Error('Se esperaba el estado conectado.');
  return state;
}

describe('Avatar del perfil', () => {
  let upload: jest.SpyInstance;
  let remove: jest.SpyInstance;
  let reload: jest.SpyInstance;
  const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetAvatarForTests();
    upload = jest
      .spyOn(mediaApi, 'replaceMyAvatar')
      .mockResolvedValue({ media: info, replayed: false });
    remove = jest.spyOn(mediaApi, 'deleteMyAvatar').mockResolvedValue();
    reload = jest.spyOn(profileStore, 'loadProfile').mockResolvedValue();
    launch.mockReset();
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin sesión del servidor no hace nada', async () => {
    resetSessionForTests();
    resetAvatarForTests();

    selectAvatar(asset);
    await confirmAvatar();
    await removeAvatar();

    expect(getAvatarState()).toEqual({ mode: 'demo' });
    expect(upload).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  describe('selección', () => {
    it('abre solo la galería de imágenes, con recorte cuadrado y sin EXIF', async () => {
      launch.mockResolvedValue({ canceled: false, assets: [asset] });

      await pickAvatar();

      expect(launch).toHaveBeenCalledWith(
        expect.objectContaining({ mediaTypes: ['images'], allowsEditing: true, exif: false }),
      );
      expect(live().selection).toEqual(asset);
      expect(upload).not.toHaveBeenCalled();
    });

    it('cancelar el selector deja todo como estaba', async () => {
      launch.mockResolvedValue({ canceled: true, assets: null });

      await pickAvatar();

      expect(live()).toMatchObject({ selection: null, action: { status: 'idle' } });
    });

    it('un fallo del selector se informa sin datos del sistema', async () => {
      launch.mockRejectedValue(new Error('E_NO_LIBRARY /private/path'));

      await pickAvatar();

      expect(live().action).toEqual({
        status: 'failed',
        kind: 'upload',
        problem: 'picker',
        retryAt: null,
      });
    });

    it('rechaza localmente lo que excede el contrato sin subirlo', async () => {
      selectAvatar({ ...asset, fileSize: mediaApi.AVATAR_MAX_BYTES + 1 });
      expect(live()).toMatchObject({
        selection: null,
        action: { status: 'failed', problem: 'too-large' },
      });

      selectAvatar({ ...asset, width: 5000 });
      expect(live().action).toMatchObject({ problem: 'dimensions' });

      await confirmAvatar();
      expect(upload).not.toHaveBeenCalled();
    });

    it('cancelar la vista previa descarta la imagen elegida', () => {
      selectAvatar(asset);
      cancelAvatarSelection();
      expect(live().selection).toBeNull();
    });
  });

  describe('carga y reemplazo', () => {
    it('sube con la clave de la intención y vuelve a leer el perfil (ETag nuevo)', async () => {
      selectAvatar(asset);

      await confirmAvatar();

      expect(upload).toHaveBeenCalledWith('token-ana', {
        key: 'key-1',
        file: { uri: asset.uri, name: 'IMG_1.jpg', type: 'image/jpeg' },
      });
      expect(live()).toMatchObject({
        selection: null,
        action: { status: 'done', kind: 'upload' },
      });
      expect(reload).toHaveBeenCalledWith({ force: true });
    });

    it('sin nombre ni tipo usa valores neutros; el servidor decide por firma', async () => {
      selectAvatar({ uri: 'file:///cache/x', width: 10, height: 10 });

      await confirmAvatar();

      expect(upload.mock.calls[0][1].file).toEqual({
        uri: 'file:///cache/x',
        name: 'avatar',
        type: 'application/octet-stream',
      });
    });

    it('un doble toque se une a la carga en curso', async () => {
      const pending = deferred<{ media: mediaApi.MediaInfo; replayed: boolean }>();
      upload.mockReturnValue(pending.promise);
      selectAvatar(asset);

      const first = confirmAvatar();
      const second = confirmAvatar();
      expect(live().action).toEqual({ status: 'busy', kind: 'upload' });
      pending.resolve({ media: info, replayed: false });
      await Promise.all([first, second]);

      expect(upload).toHaveBeenCalledTimes(1);
    });

    it('ante un resultado incierto reintenta con la misma clave y el mismo archivo', async () => {
      upload.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      selectAvatar(asset);

      await confirmAvatar();
      expect(live()).toMatchObject({
        selection: asset,
        action: { status: 'failed', problem: 'uncertain' },
      });

      await confirmAvatar();
      expect(upload.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
      expect(live().action).toMatchObject({ status: 'done' });
    });

    it('una imagen distinta es otra intención con otra clave', async () => {
      upload.mockRejectedValueOnce(new EconomyError('TIMEOUT'));
      selectAvatar(asset);
      await confirmAvatar();

      selectAvatar({ ...asset, uri: 'file:///cache/otra.jpg' });
      await confirmAvatar();

      expect(upload.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-2']);
    });

    it('cancelar tras un resultado incierto concilia con el servidor', async () => {
      upload.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      selectAvatar(asset);
      await confirmAvatar();

      cancelAvatarSelection();

      expect(live()).toMatchObject({ selection: null, action: { status: 'idle' } });
      expect(reload).toHaveBeenCalledWith({ force: true });
    });

    it('respeta Retry-After de 429 y 503 antes de reenviar', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 7));
      selectAvatar(asset);
      await confirmAvatar();
      expect(live().action).toEqual({
        status: 'failed',
        kind: 'upload',
        problem: 'rate-limited',
        retryAt: NOW + 7000,
      });

      await confirmAvatar();
      expect(upload).toHaveBeenCalledTimes(1);

      (Date.now as jest.Mock).mockReturnValue(NOW + 7000);
      upload.mockRejectedValueOnce(new EconomyError('SERVICE_UNAVAILABLE', 503, 5));
      await confirmAvatar();
      expect(live().action).toMatchObject({ problem: 'uncertain', retryAt: NOW + 12000 });
      // 429 refused it before running, so the retry after it is a new attempt of the same file.
      expect(upload.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-2']);
    });

    it('cerrar el aviso del 429 no permite reenviar antes de la espera', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar(asset);
      await confirmAvatar();

      dismissAvatarResult();
      await confirmAvatar();

      expect(upload).toHaveBeenCalledTimes(1);
      expect(live().retryAt.upload).toBe(NOW + 60_000);
    });

    it('cancelar y volver a elegir la misma foto conserva la espera', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar(asset);
      await confirmAvatar();

      cancelAvatarSelection();
      selectAvatar(asset);
      await confirmAvatar();

      expect(upload).toHaveBeenCalledTimes(1);
    });

    it('elegir otra foto no evade la espera del envío', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar(asset);
      await confirmAvatar();

      selectAvatar({ ...asset, uri: 'file:///cache/otra.jpg' });
      expect(live().selection).toMatchObject({ uri: 'file:///cache/otra.jpg' });
      await confirmAvatar();

      expect(upload).toHaveBeenCalledTimes(1);
    });

    it('vencida la espera permite enviar la foto elegida', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar(asset);
      await confirmAvatar();
      dismissAvatarResult();

      (Date.now as jest.Mock).mockReturnValue(NOW + 60_000);
      selectAvatar({ ...asset, uri: 'file:///cache/otra.jpg' });
      await confirmAvatar();

      expect(upload).toHaveBeenCalledTimes(2);
      expect(upload.mock.calls[1][1].file.uri).toBe('file:///cache/otra.jpg');
      expect(live().retryAt.upload).toBeNull();
    });

    it('cerrar el aviso de un 503 incierto conserva la espera y luego la misma clave', async () => {
      upload.mockRejectedValueOnce(new EconomyError('SERVICE_UNAVAILABLE', 503, 30));
      selectAvatar(asset);
      await confirmAvatar();

      dismissAvatarResult();
      await confirmAvatar();
      expect(upload).toHaveBeenCalledTimes(1);

      (Date.now as jest.Mock).mockReturnValue(NOW + 30_000);
      await confirmAvatar();
      expect(upload.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
    });

    it.each([
      [new EconomyError('PAYLOAD_TOO_LARGE', 413), 'too-large'],
      [new EconomyError('UNSUPPORTED_MEDIA_TYPE', 415), 'unsupported'],
      [new EconomyError('VALIDATION_FAILED', 422), 'invalid'],
      [new EconomyError('IDEMPOTENCY_KEY_REUSED', 409), 'conflict'],
      [new EconomyError('AUTHENTICATION_REQUIRED', 401), 'auth'],
    ])('traduce %p a %p y descarta la clave', async (error, problem) => {
      upload.mockRejectedValueOnce(error);
      selectAvatar(asset);

      await confirmAvatar();
      expect(live().action).toMatchObject({ status: 'failed', problem });

      await confirmAvatar();
      expect(upload.mock.calls[1][1].key).toBe('key-2');
    });
  });

  describe('retiro', () => {
    it('retira con su clave y vuelve a leer el perfil', async () => {
      await removeAvatar();

      expect(remove).toHaveBeenCalledWith('token-ana', { key: 'key-1' });
      expect(live().action).toEqual({ status: 'done', kind: 'remove' });
      expect(reload).toHaveBeenCalledWith({ force: true });
    });

    it('un retiro incierto conserva la clave para el reintento', async () => {
      remove.mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500));

      await removeAvatar();
      await removeAvatar();

      expect(remove.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
    });

    it('no retira mientras hay una carga en curso', async () => {
      const pending = deferred<{ media: mediaApi.MediaInfo; replayed: boolean }>();
      upload.mockReturnValue(pending.promise);
      selectAvatar(asset);
      const uploading = confirmAvatar();

      await removeAvatar();
      expect(remove).not.toHaveBeenCalled();

      pending.resolve({ media: info, replayed: false });
      await uploading;
    });

    it('cerrar el aviso del 429 no permite repetir el retiro antes de la espera', async () => {
      remove.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await removeAvatar();

      dismissAvatarResult();
      await removeAvatar();

      expect(remove).toHaveBeenCalledTimes(1);
      expect(live().retryAt.remove).toBe(NOW + 60_000);
    });

    it('la espera del retiro no bloquea la carga ni al revés', async () => {
      remove.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      await removeAvatar();
      dismissAvatarResult();

      selectAvatar(asset);
      await confirmAvatar();
      expect(upload).toHaveBeenCalledTimes(1);

      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar({ ...asset, uri: 'file:///cache/otra.jpg' });
      await confirmAvatar();
      (Date.now as jest.Mock).mockReturnValue(NOW + 60_000);
      await removeAvatar();
      expect(remove).toHaveBeenCalledTimes(2);
    });

    it('cierra el aviso de resultado', async () => {
      await removeAvatar();
      dismissAvatarResult();
      expect(live().action).toEqual({ status: 'idle' });
    });
  });

  describe('cambio de cuenta', () => {
    it('descarta la selección, la clave y una respuesta tardía de otra cuenta (A → B → A)', async () => {
      const pending = deferred<{ media: mediaApi.MediaInfo; replayed: boolean }>();
      upload.mockReturnValueOnce(pending.promise);
      selectAvatar(asset);
      const uploading = confirmAvatar();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      pending.resolve({ media: info, replayed: false });
      await uploading;

      expect(live()).toMatchObject({ selection: null, action: { status: 'idle' } });
      expect(reload).not.toHaveBeenCalled();

      selectAvatar(asset);
      await confirmAvatar();
      expect(upload.mock.calls[1][1].key).toBe('key-2');
    });

    it('la espera de una cuenta no bloquea a la siguiente', async () => {
      upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      selectAvatar(asset);
      await confirmAvatar();

      startSessionForTests(liveSession('beto'));
      expect(live().retryAt).toEqual({ upload: null, remove: null });
      selectAvatar(asset);
      await confirmAvatar();

      expect(upload).toHaveBeenCalledTimes(2);
      expect(upload).toHaveBeenLastCalledWith('token-beto', expect.anything());
    });

    it('una respuesta 429 tardía de la cuenta anterior no fija espera a la nueva', async () => {
      const pending = deferred<{ media: mediaApi.MediaInfo; replayed: boolean }>();
      upload.mockReturnValueOnce(pending.promise);
      selectAvatar(asset);
      const uploading = confirmAvatar();

      startSessionForTests(liveSession('beto'));
      pending.reject(new EconomyError('RATE_LIMITED', 429, 60));
      await uploading;

      expect(live().retryAt).toEqual({ upload: null, remove: null });
    });

    it('al cerrar sesión no queda ninguna imagen elegida', () => {
      selectAvatar(asset);
      resetSessionForTests();
      expect(getAvatarState()).toEqual({ mode: 'demo' });
    });
  });
});
