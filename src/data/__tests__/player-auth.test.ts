import * as SecureStore from 'expo-secure-store';

import {
  clearPlayerSession,
  loginPlayer,
  logoutPlayer,
  refreshPlayerSession,
  savePlayerSession,
} from '@/data/player-auth';
import { authRequest, RegistrationError, type RegistrationSession } from '@/data/registration-api';

jest.mock('expo-secure-store', () => {
  let value: string | null = null;
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    getItemAsync: jest.fn(async () => value),
    setItemAsync: jest.fn(async (_key: string, next: string) => {
      value = next;
    }),
    deleteItemAsync: jest.fn(async () => {
      value = null;
    }),
  };
});

jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  const actual = jest.requireActual('@/data/registration-api');
  return { ...actual, authRequest: jest.fn(), createRegistrationKey: jest.fn(() => 'intent-1') };
});

const request = jest.mocked(authRequest);
const original: RegistrationSession = {
  accessToken: 'access-token',
  refreshToken: 'old-refresh-token',
  accessExpiresIn: 900,
  sessionExpiresAt: '2099-12-31T00:00:00.000Z',
  sessionId: 'session-id',
  tokenType: 'Bearer',
  usuario: { id: 'player-id', nombre: 'Ada', correo: 'ada@example.test' },
};
const rotated = { ...original, accessToken: 'new-access-token', refreshToken: 'new-refresh-token' };

describe('Acceso persistido del jugador', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await clearPlayerSession();
  });

  it('envía el login con una clave de intención y conserva la contraseña sin recortar', async () => {
    request.mockResolvedValueOnce(original);
    await expect(loginPlayer(' ADA@example.test ', ' clave sin recortar ', 'key')).resolves.toEqual(
      original,
    );
    expect(request).toHaveBeenCalledWith('/auth/sessions', {
      key: 'key',
      data: { correo: 'ada@example.test', contrasena: ' clave sin recortar ' },
    });
  });

  it('recupera una renovación incierta con el mismo token y la misma clave', async () => {
    await savePlayerSession(original);
    request
      .mockRejectedValueOnce(new RegistrationError('NETWORK_ERROR', true))
      .mockResolvedValueOnce(rotated);
    await expect(refreshPlayerSession()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await expect(refreshPlayerSession()).resolves.toEqual(rotated);
    expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
    expect(request).toHaveBeenLastCalledWith('/auth/refresh', {
      key: 'intent-1',
      data: { refreshToken: original.refreshToken },
    });
    const stored = JSON.parse((await SecureStore.getItemAsync('criterika.player.session.v1'))!);
    expect(stored.backend.refreshToken).toBe(rotated.refreshToken);
    expect(stored.refreshIntent).toBeUndefined();
  });

  it('comparte una sola renovación cuando hay solicitudes concurrentes', async () => {
    await savePlayerSession(original);
    request.mockResolvedValueOnce(rotated);
    const [first, second] = await Promise.all([refreshPlayerSession(), refreshPlayerSession()]);
    expect(first).toEqual(rotated);
    expect(second).toEqual(rotated);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('elimina la sesión tras la revocación confirmada y no la elimina ante una falla de red', async () => {
    await savePlayerSession(original);
    request.mockRejectedValueOnce(new RegistrationError('NETWORK_ERROR', true));
    await expect(logoutPlayer(original)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(await SecureStore.getItemAsync('criterika.player.session.v1')).toBeTruthy();
    request.mockRejectedValueOnce(new RegistrationError('AUTHENTICATION_REQUIRED'));
    await logoutPlayer(original);
    expect(await SecureStore.getItemAsync('criterika.player.session.v1')).toBeNull();
  });

  it('elimina credenciales ante un refresh revocado', async () => {
    await savePlayerSession(original);
    request.mockRejectedValueOnce(new RegistrationError('REFRESH_REUSED'));
    await expect(refreshPlayerSession()).rejects.toMatchObject({ code: 'REFRESH_REUSED' });
    expect(await SecureStore.getItemAsync('criterika.player.session.v1')).toBeNull();
  });

  it('no envía un refresh guardado a un servidor distinto', async () => {
    await savePlayerSession(original);
    process.env.EXPO_PUBLIC_API_URL = 'https://other.example.test';
    try {
      await expect(refreshPlayerSession()).resolves.toBeNull();
      expect(request).not.toHaveBeenCalled();
      expect(await SecureStore.getItemAsync('criterika.player.session.v1')).toBeNull();
    } finally {
      process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    }
  });
});
