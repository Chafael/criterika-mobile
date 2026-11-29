import { fireEvent, render, renderHook, screen } from '@testing-library/react-native';

import InicioSesion from '@/app/(auth)/inicio-sesion';
import { clearPlayerSession } from '@/data/player-auth';
import { getEconomyState, refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { resetSessionForTests, restoreSession, signOut, useSession } from '@/data/session';
import { sampleEconomy, sampleProgress } from '@/test-utils/economy';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});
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

const backend = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  accessExpiresIn: 900,
  sessionExpiresAt: '2099-01-01T00:00:00.000Z',
  sessionId: 'session-id',
  tokenType: 'Bearer',
  usuario: { id: 'player-id', nombre: 'Ada', correo: 'ada@example.test' },
};
function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}

describe('Inicio de sesión real', () => {
  beforeEach(async () => {
    resetSessionForTests();
    await clearPlayerSession();
    resetEconomyForTests();
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it('inicia directamente, restaura con refresh y cierra la sesión en el servidor', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(200, backend))
      .mockResolvedValueOnce(
        response(200, { ...backend, accessToken: 'access-2', refreshToken: 'refresh-2' }),
      )
      .mockResolvedValueOnce(
        response(200, { ...backend, accessToken: 'access-3', refreshToken: 'refresh-3' }),
      )
      .mockResolvedValueOnce(response(204, null));
    await render(<InicioSesion />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'UnaContraseñaSegura');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));

    const { result } = await renderHook(() => useSession());
    expect(result.current?.email).toBe('ada@example.test');
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/auth/sessions');
    expect(JSON.parse(init!.body as string)).toEqual({
      correo: 'ada@example.test',
      contrasena: 'UnaContraseñaSegura',
    });
    expect((init!.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();

    resetSessionForTests();
    await restoreSession();
    expect(fetcher.mock.calls[1][0]).toBe('https://api.example.test/api/v1/auth/refresh');
    await signOut();
    expect(fetcher.mock.calls[3][0]).toBe('https://api.example.test/api/v1/auth/logout');
    expect((fetcher.mock.calls[3][1]!.headers as Record<string, string>).Authorization).toBe(
      'Bearer access-3',
    );
  });

  it('reutiliza la clave del login cuando la respuesta se pierde', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(response(200, backend));
    await render(<InicioSesion />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'UnaContraseñaSegura');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    expect(screen.getByText('No se pudo iniciar sesión')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    const first = fetcher.mock.calls[0][1]!.headers as Record<string, string>;
    const second = fetcher.mock.calls[1][1]!.headers as Record<string, string>;
    expect(second['Idempotency-Key']).toBe(first['Idempotency-Key']);
  });

  it('conecta la sesión del jugador con los datos de economía y los limpia al salir', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(200, backend))
      .mockResolvedValueOnce(response(200, sampleEconomy))
      .mockResolvedValueOnce(response(200, sampleProgress))
      .mockResolvedValueOnce(
        response(200, { ...backend, accessToken: 'access-2', refreshToken: 'refresh-2' }),
      )
      .mockResolvedValueOnce(response(204, null));
    await render(<InicioSesion />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'UnaContraseñaSegura');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await refreshEconomy();
    expect(getEconomyState()).toMatchObject({
      mode: 'live',
      status: 'ready',
      economy: sampleEconomy,
      progress: sampleProgress,
    });
    for (const [, init] of fetcher.mock.calls.slice(1, 3)) {
      expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer access-1');
    }
    await signOut();
    expect(getEconomyState()).toEqual({ mode: 'demo' });
  });
});
