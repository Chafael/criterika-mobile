import * as SecureStore from 'expo-secure-store';

import { clearPlayerSession, savePlayerSession } from '@/data/player-auth';
import {
  currentSession,
  leaveAfterPasswordChange,
  peekSignInNotice,
  resetSessionForTests,
  signIn,
  signOut,
  startSessionForTests,
} from '@/data/session';

let mockStored: string | null = null;
let mockGate: Promise<void> | null = null;

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async () => mockStored),
  setItemAsync: jest.fn(async (_key: string, next: string) => {
    mockStored = next;
  }),
  deleteItemAsync: jest.fn(async () => {
    if (mockGate) await mockGate;
    mockStored = null;
  }),
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

function backendOf(sessionId: string, email: string, refresh: string) {
  return {
    accessToken: `access-${sessionId}`,
    refreshToken: refresh,
    accessExpiresIn: 900,
    sessionExpiresAt: '2099-01-01T00:00:00.000Z',
    sessionId,
    tokenType: 'Bearer' as const,
    usuario: { id: `player-${email}`, nombre: 'Jugador', correo: email },
  };
}

function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function storedSessionId() {
  return mockStored ? JSON.parse(mockStored).backend.sessionId : null;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Cierre local tardío frente a una sesión nueva', () => {
  const sessionA = backendOf('session-a', 'ada@example.test', 'refresh-a');

  beforeEach(async () => {
    mockGate = null;
    mockStored = null;
    jest.clearAllMocks();
    resetSessionForTests();
    await clearPlayerSession();
    await savePlayerSession(sessionA);
    startSessionForTests({
      email: sessionA.usuario.correo,
      firstName: sessionA.usuario.nombre,
      backend: sessionA,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['otra cuenta', backendOf('session-b', 'bruno@example.test', 'refresh-b')],
    [
      'la misma cuenta con una sesión nueva',
      backendOf('session-a2', 'ada@example.test', 'refresh-a2'),
    ],
  ])(
    'conserva a %s en memoria y en almacenamiento cuando entra durante el borrado',
    async (_name, next) => {
      const gate = deferred();
      mockGate = gate.promise;
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(200, next));

      const leaving = leaveAfterPasswordChange('session-a', 'password-changed');
      await flush();
      const entering = signIn(next.usuario.correo, 'UnaContraseñaSegura');
      await flush();
      gate.release();
      await Promise.all([leaving, entering]);

      expect(currentSession()?.backend?.sessionId).toBe(next.sessionId);
      expect(storedSessionId()).toBe(next.sessionId);
      expect(peekSignInNotice()).toBeNull();
    },
  );

  it('termina la sesión propia cuando nadie más entra', async () => {
    await leaveAfterPasswordChange('session-a', 'password-changed');
    expect(currentSession()).toBeNull();
    expect(mockStored).toBeNull();
    expect(peekSignInNotice()).toBe('password-changed');
  });

  it('no borra una sesión distinta aunque el cierre tardío llegue al almacenamiento', async () => {
    const gate = deferred();
    mockGate = gate.promise;
    const leaving = leaveAfterPasswordChange('session-a', 'password-changed');
    await flush();
    mockGate = null;
    gate.release();
    await leaving;
    const next = backendOf('session-b', 'bruno@example.test', 'refresh-b');
    await savePlayerSession(next);
    await clearPlayerSession('session-a');
    expect(storedSessionId()).toBe('session-b');
  });

  it('limpia la memoria aunque el almacenamiento falle', async () => {
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('storage'));
    await leaveAfterPasswordChange('session-a', 'password-conflict');
    expect(currentSession()).toBeNull();
    expect(peekSignInNotice()).toBe('password-conflict');
  });

  it('con resultado incierto cierra con signOut sin borrar la sesión que entra durante la espera', async () => {
    const logout = deferred();
    const next = backendOf('session-b', 'bruno@example.test', 'refresh-b');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        return response(200, { ...sessionA, refreshToken: 'refresh-a2' });
      }
      if (url.endsWith('/auth/logout')) {
        await logout.promise;
        return response(204, null);
      }
      return response(200, next);
    });

    const leaving = leaveAfterPasswordChange('session-a', 'password-unconfirmed');
    await flush();
    await flush();
    const entering = signIn(next.usuario.correo, 'UnaContraseñaSegura');
    await flush();
    logout.release();
    await Promise.all([leaving, entering]);

    expect(currentSession()?.backend?.sessionId).toBe('session-b');
    expect(storedSessionId()).toBe('session-b');
    expect(peekSignInNotice()).toBeNull();
  });

  it('signOut terminado tarde no cierra la sesión que entró mientras esperaba', async () => {
    const logout = deferred();
    const next = backendOf('session-b', 'bruno@example.test', 'refresh-b');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return response(200, sessionA);
      if (url.endsWith('/auth/logout')) {
        await logout.promise;
        return response(204, null);
      }
      return response(200, next);
    });

    const closing = signOut();
    await flush();
    await flush();
    const entering = signIn(next.usuario.correo, 'UnaContraseñaSegura');
    await flush();
    logout.release();
    await Promise.all([closing, entering]);

    expect(currentSession()?.backend?.sessionId).toBe('session-b');
    expect(storedSessionId()).toBe('session-b');
  });
});
