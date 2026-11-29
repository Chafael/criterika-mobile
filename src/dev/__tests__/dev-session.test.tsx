import { render, screen, userEvent } from '@testing-library/react-native';

import {
  currentSession,
  resetSessionForTests,
  signOut,
  startSessionForTests,
} from '@/data/session';
import * as playerAuth from '@/data/player-auth';
import { devTools } from '@/dev';
import { devSessionFromAccessToken } from '@/dev/dev-session';
import { liveSession } from '@/test-utils/economy';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}));

const encode = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const EXP = Date.parse('2026-11-28T12:15:00Z') / 1000;
const TOKEN = `${encode({ alg: 'EdDSA' })}.${encode({
  sub: 'a1',
  sid: 'session-a1',
  rol: 'JUGADOR',
  exp: EXP,
})}.signature`;

describe('Sesión de desarrollo con access token', () => {
  beforeEach(() => resetSessionForTests());

  it('existe en desarrollo', () => {
    expect(devTools?.DevSessionOpener).toBeDefined();
    expect(devTools?.DevSessionCloser).toBeDefined();
  });

  it('arma la sesión con los claims del token sin verificarlos', () => {
    const session = devSessionFromAccessToken(
      `Bearer ${TOKEN}\n`,
      Date.parse('2026-11-28T12:00:00Z'),
    );

    expect(session).toEqual({
      accessToken: TOKEN,
      refreshToken: '',
      accessExpiresIn: 900,
      sessionExpiresAt: '2026-11-28T12:15:00.000Z',
      sessionId: 'session-a1',
      tokenType: 'Bearer',
      usuario: { id: 'a1', nombre: 'Sesión de desarrollo', correo: 'a1@dev-session.invalid' },
    });
  });

  it.each([
    ['vacío', ''],
    ['sin tres partes', 'abc.def'],
    ['con payload ilegible', 'a.%%%.c'],
    ['sin sub', `${encode({})}.${encode({ sid: 's', exp: EXP })}.x`],
  ])('rechaza un token %s', (_, token) => {
    expect(devSessionFromAccessToken(token)).toBeNull();
  });

  it('abre la sesión pegando el token, lo borra del campo y no lo registra', async () => {
    const logs = [
      jest.spyOn(console, 'log'),
      jest.spyOn(console, 'info'),
      jest.spyOn(console, 'warn'),
      jest.spyOn(console, 'error'),
    ];
    const { DevSessionOpener } = devTools!;
    const user = userEvent.setup();
    await render(<DevSessionOpener />);

    await user.type(screen.getByLabelText('Access token de desarrollo'), TOKEN);
    await user.press(screen.getByRole('button', { name: 'Abrir sesión de desarrollo' }));

    expect(currentSession()?.backend?.accessToken).toBe(TOKEN);
    expect(currentSession()?.backend?.usuario.id).toBe('a1');
    expect(screen.getByLabelText('Access token de desarrollo')).toHaveDisplayValue('');
    for (const log of logs) {
      expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
      log.mockRestore();
    }
  });

  it('avisa si el token no tiene el formato esperado y no abre sesión', async () => {
    const { DevSessionOpener } = devTools!;
    const user = userEvent.setup();
    await render(<DevSessionOpener />);

    await user.type(screen.getByLabelText('Access token de desarrollo'), 'no-es-un-jwt');
    await user.press(screen.getByRole('button', { name: 'Abrir sesión de desarrollo' }));

    expect(screen.getByRole('alert')).toHaveTextContent('El token no tiene el formato esperado.');
    expect(currentSession()).toBeNull();
  });

  it('cierra una sesión temporal sin renovar ni revocar credenciales guardadas', async () => {
    const refresh = jest.spyOn(playerAuth, 'refreshPlayerSession');
    const logout = jest.spyOn(playerAuth, 'logoutPlayer');
    try {
      const { DevSessionOpener } = devTools!;
      const user = userEvent.setup();
      await render(<DevSessionOpener />);
      await user.type(screen.getByLabelText('Access token de desarrollo'), TOKEN);
      await user.press(screen.getByRole('button', { name: 'Abrir sesión de desarrollo' }));
      await signOut();
      expect(currentSession()).toBeNull();
      expect(refresh).not.toHaveBeenCalled();
      expect(logout).not.toHaveBeenCalled();
    } finally {
      refresh.mockRestore();
      logout.mockRestore();
    }
  });

  it('cierra la sesión activa', async () => {
    startSessionForTests({ ...liveSession('ana'), development: true });
    const { DevSessionCloser } = devTools!;
    const user = userEvent.setup();
    await render(<DevSessionCloser />);

    expect(screen.getByText('Solo desarrollo · sesión real')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Cerrar sesión de desarrollo' }));

    expect(currentSession()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cerrar sesión de desarrollo' })).toBeNull();
  });
});
