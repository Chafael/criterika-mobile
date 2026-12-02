import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { launchImageLibraryAsync } from 'expo-image-picker';

import Perfil from '@/app/(tabs)/perfil';
import AvatarRoute from '@/app/avatar';
import { resetAvatarForTests } from '@/data/avatar-store';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { deleteMyAvatar, getProtectedMedia, replaceMyAvatar } from '@/data/media-api';
import * as playerAuth from '@/data/player-auth';
import { getProfile } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';
import { profileRead, sampleProfile } from '@/test-utils/profile';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => ({
  ...jest.requireActual('@/data/registration-api'),
  registrationEnabled: true,
}));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
}));
jest.mock('@/data/media-api', () => ({
  ...jest.requireActual('@/data/media-api'),
  getProtectedMedia: jest.fn(),
  replaceMyAvatar: jest.fn(),
  deleteMyAvatar: jest.fn(),
}));

const NOW = Date.parse('2026-11-30T18:00:00Z');
const AVATAR = '01900000-0000-7000-8000-0000000000aa';
const picked = {
  uri: 'file:///cache/picked.jpg',
  width: 800,
  height: 800,
  fileSize: 100_000,
  mimeType: 'image/jpeg',
  fileName: 'foto.jpg',
};
const media = {
  id: AVATAR,
  tipoContenido: 'image/jpeg' as const,
  bytes: 90_000,
  creadoEn: '2026-11-30T18:00:00Z',
  ancho: 800,
  alto: 800,
};

const get = jest.mocked(getProfile);
const read = jest.mocked(getProtectedMedia);
const upload = jest.mocked(replaceMyAvatar);
const remove = jest.mocked(deleteMyAvatar);
const launch = jest.mocked(launchImageLibraryAsync);

describe('Perfil: avatar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    jest.spyOn(playerAuth, 'clearPlayerSession').mockResolvedValue();
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    get.mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    read.mockResolvedValue({ contentType: 'image/jpeg', uri: 'data:image/jpeg;base64,QQ==' });
    upload.mockResolvedValue({ media, replayed: false });
    remove.mockResolvedValue();
    launch.mockResolvedValue({ canceled: false, assets: [picked] } as never);
    startSessionForTests(liveSession('ana'));
    resetAvatarForTests();
  });
  afterEach(() => jest.restoreAllMocks());

  it('Perfil muestra las iniciales sin avatar y ofrece la entrada', async () => {
    await render(<Perfil />);

    expect(await screen.findByText('AP')).toBeOnTheScreen();
    expect(read).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Foto de perfil' }));
    expect(router.push).toHaveBeenCalledWith('/avatar');
  });

  it('Perfil pide el avatar protegido con el token y lo describe', async () => {
    get.mockResolvedValue(profileRead(sampleProfile('ana', 3, { avatarMediaId: AVATAR })));
    await render(<Perfil />);

    const image = await screen.findByLabelText('Foto de perfil de Ana Pérez');
    expect(image.props.source).toEqual({ uri: 'data:image/jpeg;base64,QQ==' });
    expect(read).toHaveBeenCalledWith('token-ana', AVATAR, expect.any(AbortSignal));
  });

  it('un avatar no autorizado conserva las iniciales', async () => {
    get.mockResolvedValue(profileRead(sampleProfile('ana', 3, { avatarMediaId: AVATAR })));
    read.mockRejectedValue(new EconomyError('RESOURCE_NOT_FOUND', 404));
    await render(<Perfil />);

    expect(await screen.findByText('AP')).toBeOnTheScreen();
  });

  it('sin cuenta del servidor explica que no hay avatar que editar', async () => {
    resetSessionForTests();
    await render(<AvatarRoute />);
    expect(screen.getByText(/se guarda con una cuenta del servidor/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Elegir foto' })).not.toBeOnTheScreen();
  });

  it('elige, previsualiza y guarda; luego relee el perfil', async () => {
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));

    expect(screen.getByLabelText('Vista previa de tu nueva foto')).toBeOnTheScreen();
    expect(upload).not.toHaveBeenCalled();

    get.mockResolvedValue(profileRead(sampleProfile('ana', 4, { avatarMediaId: AVATAR })));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar foto' }));

    expect(upload).toHaveBeenCalledWith('token-ana', {
      key: 'key-1',
      file: { uri: picked.uri, name: 'foto.jpg', type: 'image/jpeg' },
    });
    expect(await screen.findByText('Guardamos tu foto de perfil.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Vista previa de tu nueva foto')).not.toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Quitar foto' })).toBeOnTheScreen();
  });

  it('cancelar la vista previa no sube nada', async () => {
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByLabelText('Vista previa de tu nueva foto')).not.toBeOnTheScreen();
    expect(upload).not.toHaveBeenCalled();
  });

  it('un rechazo explica qué cambiar y permite elegir otra', async () => {
    upload.mockRejectedValueOnce(new EconomyError('UNSUPPORTED_MEDIA_TYPE', 415));
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar foto' }));

    expect(await screen.findByText(/Usa una imagen PNG, JPEG o WebP/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Elegir otra foto' })).toBeOnTheScreen();
  });

  it('un resultado incierto se reintenta con la misma clave', async () => {
    upload.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar foto' }));

    expect(await screen.findByText(/No sabemos si se guardó/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(upload.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
  });

  it('un 429 bloquea el botón hasta Retry-After', async () => {
    upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 9));
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar foto' }));

    expect(await screen.findByText(/Intenta de nuevo en 9 s/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Guardar foto' })).toBeDisabled();
  });

  it('cancelar y elegir de nuevo tras un 429 mantiene el botón bloqueado', async () => {
    upload.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar foto' }));
    expect(await screen.findByText(/Intenta de nuevo en 60 s/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));
    const save = screen.getByRole('button', { name: 'Guardar foto' });
    expect(save).toBeDisabled();
    await fireEvent.press(save);

    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('quita la foto y vuelve a las iniciales', async () => {
    get.mockResolvedValue(profileRead(sampleProfile('ana', 3, { avatarMediaId: AVATAR })));
    await render(<AvatarRoute />);

    get.mockResolvedValue(profileRead(sampleProfile('ana', 4)));
    await fireEvent.press(await screen.findByRole('button', { name: 'Quitar foto' }));

    expect(remove).toHaveBeenCalledWith('token-ana', { key: 'key-1' });
    expect(await screen.findByText('Quitamos tu foto de perfil.')).toBeOnTheScreen();
    expect(await screen.findByText('AP')).toBeOnTheScreen();
  });

  it('al cambiar de cuenta no queda la vista previa de la anterior', async () => {
    await render(<AvatarRoute />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Elegir foto' }));

    get.mockResolvedValue(profileRead(sampleProfile('beto', 1)));
    await act(async () => startSessionForTests(liveSession('beto')));

    expect(screen.queryByLabelText('Vista previa de tu nueva foto')).not.toBeOnTheScreen();
  });
});
