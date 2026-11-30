import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import InicioSesion from '@/app/(auth)/inicio-sesion';
import Perfil from '@/app/(tabs)/perfil';
import CambiarContrasena from '@/app/cambiar-contrasena';
import { changePassword } from '@/data/account-security-api';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import * as playerAuth from '@/data/player-auth';
import { getProfile } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import * as session from '@/data/session';
import {
  currentSession,
  peekSignInNotice,
  resetSessionForTests,
  startSessionForTests,
} from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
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
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
}));
jest.mock('@/data/account-security-api', () => ({
  ...jest.requireActual('@/data/account-security-api'),
  changePassword: jest.fn(),
}));

const put = jest.mocked(changePassword);
const NOW = Date.parse('2026-11-29T18:00:00Z');
const CURRENT = 'Actual segura 2025!';
const NEXT = 'Nueva Clave 2026!';

async function type(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}

async function fill(current = CURRENT, next = NEXT, confirmation = next) {
  await type('Contraseña actual', current);
  await type('Nueva contraseña', next);
  await type('Confirmar nueva contraseña', confirmation);
}

async function submit() {
  await fireEvent.press(screen.getByRole('button', { name: /Cambiar contraseña|Cambiando/ }));
}

describe('Perfil: cambiar contraseña', () => {
  let clear: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    put.mockReset();
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getProfile).mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    clear = jest.spyOn(playerAuth, 'clearPlayerSession').mockResolvedValue();
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => jest.restoreAllMocks());

  it('Perfil ofrece la entrada y navega a la pantalla', async () => {
    await render(<Perfil />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cambiar contraseña' }));
    expect(router.push).toHaveBeenCalledWith('/cambiar-contrasena');
  });

  it('las contraseñas que no coinciden se corrigen sin salir ni reiniciar el formulario', async () => {
    await render(<CambiarContrasena />);
    await fill(CURRENT, NEXT, 'Nueva Clave 2027!');
    await submit();

    expect(screen.getByText('Las contraseñas no coinciden.')).toBeOnTheScreen();
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Contraseña actual').props.value).toBe(CURRENT);
    expect(screen.getByLabelText('Nueva contraseña').props.value).toBe(NEXT);

    put.mockResolvedValue();
    await type('Confirmar nueva contraseña', NEXT);
    expect(screen.queryByText('Las contraseñas no coinciden.')).not.toBeOnTheScreen();
    await submit();
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('aplica las mismas reglas que registro y recuperación, y no repite la actual', async () => {
    await render(<CambiarContrasena />);
    await fill(CURRENT, 'corta1!');
    await submit();
    expect(screen.getByText('La nueva contraseña debe cumplir los 4 requisitos.')).toBeOnTheScreen();
    expect(screen.getByLabelText('2 de 4 requisitos cumplidos')).toBeOnTheScreen();

    await fill(CURRENT, CURRENT);
    expect(screen.getByText('La nueva contraseña debe ser distinta de la actual.')).toBeOnTheScreen();

    await fill('', NEXT);
    expect(screen.getByText('Escribe tu contraseña actual.')).toBeOnTheScreen();
    expect(put).not.toHaveBeenCalled();
  });

  it('éxito: un solo envío, se limpia la sesión local y se pide iniciar sesión', async () => {
    const request = deferred<void>();
    put.mockReturnValue(request.promise);
    await render(<CambiarContrasena />);
    await fill();

    await submit();
    await submit();
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith('token-ana', {
      key: 'key-1',
      currentPassword: CURRENT,
      newPassword: NEXT,
    });

    await act(async () => request.resolve());
    expect(currentSession()).toBeNull();
    expect(clear).toHaveBeenCalled();
    expect(peekSignInNotice()).toBe('password-changed');

    await screen.unmount();
    await render(<InicioSesion />);
    expect(screen.getByText('Contraseña actualizada')).toBeOnTheScreen();
    expect(screen.getByText(/Inicia sesión con tu nueva contraseña/)).toBeOnTheScreen();
  });

  it('contraseña actual incorrecta: se corrige en la misma pantalla, sin renovar la sesión', async () => {
    const restore = jest.spyOn(session, 'restoreSession');
    put.mockRejectedValueOnce(new EconomyError('INVALID_CREDENTIALS', 401));
    await render(<CambiarContrasena />);
    await fill('Otra anterior 2024!');
    await submit();

    expect(screen.getByText('La contraseña actual no es correcta.')).toBeOnTheScreen();
    expect(restore).not.toHaveBeenCalled();
    expect(currentSession()?.backend?.sessionId).toBe('session-ana');
    expect(screen.getByLabelText('Nueva contraseña').props.value).toBe(NEXT);

    put.mockResolvedValueOnce();
    await type('Contraseña actual', CURRENT);
    expect(screen.queryByText('La contraseña actual no es correcta.')).not.toBeOnTheScreen();
    await submit();
    expect(put.mock.calls.map(([, change]) => change.key)).toEqual(['key-1', 'key-2']);
    expect(currentSession()).toBeNull();
  });

  it('resultado incierto: no afirma que falló, no crea otra intención y lleva a iniciar sesión', async () => {
    jest.spyOn(playerAuth, 'refreshPlayerSession').mockResolvedValue(liveSession('ana').backend!);
    const logout = jest.spyOn(playerAuth, 'logoutPlayer').mockResolvedValue();
    put.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<CambiarContrasena />);
    await fill();
    await submit();

    expect(screen.getByText('No pudimos confirmar el cambio')).toBeOnTheScreen();
    expect(screen.queryByText(/No se pudo cambiar/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Cambiar contraseña/ })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Nueva contraseña').props.editable).toBe(false);

    await fireEvent.press(screen.getByRole('button', { name: 'Ir a iniciar sesión' }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(currentSession()).toBeNull();
    expect(peekSignInNotice()).toBe('password-unconfirmed');
  });

  it('sin conexión para cerrar sesión, igual limpia la sesión local', async () => {
    jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockRejectedValue(new (jest.requireActual('@/data/registration-api').RegistrationError)('NETWORK_ERROR', true));
    put.mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500));
    await render(<CambiarContrasena />);
    await fill();
    await submit();
    await fireEvent.press(screen.getByRole('button', { name: 'Ir a iniciar sesión' }));

    expect(currentSession()).toBeNull();
    expect(clear).toHaveBeenCalled();
  });

  it('429: espera el Retry-After sin enviar y conserva los campos', async () => {
    put.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
    await render(<CambiarContrasena />);
    await fill();
    await submit();

    expect(screen.getByText(/Espera 30 segundos/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Cambiar contraseña \(30 s\)/ })).toBeDisabled();
    await submit();
    expect(put).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Contraseña actual').props.value).toBe(CURRENT);
  });

  it('una respuesta tardía no cierra la sesión de otra cuenta', async () => {
    const request = deferred<void>();
    put.mockReturnValue(request.promise);
    await render(<CambiarContrasena />);
    await fill();
    await submit();

    await act(async () => startSessionForTests(liveSession('beto')));
    await act(async () => request.resolve());

    expect(currentSession()?.backend?.sessionId).toBe('session-beto');
    expect(clear).not.toHaveBeenCalled();
  });

  it('volver no envía nada', async () => {
    await render(<CambiarContrasena />);
    await fill();
    await fireEvent.press(screen.getByRole('button', { name: 'Volver al perfil' }));
    expect(router.back).toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});
