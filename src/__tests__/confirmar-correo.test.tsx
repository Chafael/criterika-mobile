import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { EmailConfirmationScreen } from '@/components/profile/email-confirmation-screen';
import {
  confirmationOriginSession,
  discardEmailConfirmation,
  receiveConfirmationToken,
  resetEmailConfirmationForTests,
  submitEmailConfirmation,
} from '@/data/email-confirmation';
import * as playerAuth from '@/data/player-auth';
import * as registrationApi from '@/data/registration-api';
import * as session from '@/data/session';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('expo-router', () => ({
  router: { setParams: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));

const TOKEN = 'b'.repeat(48);
const params = jest.mocked(useLocalSearchParams);

describe('Pantalla de confirmación del correo rectificado', () => {
  let request: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.mocked(router.setParams).mockClear();
    jest.mocked(router.replace).mockClear();
    params.mockReturnValue({});
    resetSessionForTests();
    resetEmailConfirmationForTests();
    request = jest.spyOn(registrationApi, 'authRequest').mockResolvedValue(null);
  });
  afterEach(() => jest.restoreAllMocks());

  it('lee el token del enlace, lo quita de la ruta y confirma sin sesión', async () => {
    params.mockReturnValue({ token: TOKEN });
    await render(<EmailConfirmationScreen />);

    expect(router.setParams).toHaveBeenCalledWith({ token: undefined });
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar correo' }));

    expect(request).toHaveBeenCalledWith('/privacy/email-confirmations', {
      key: 'key-1',
      data: { token: TOKEN },
    });
    expect(await screen.findByText('Correo confirmado')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await act(async () => undefined);
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('acepta el código pegado y explica un código vencido sin reenviarlo solo', async () => {
    request.mockRejectedValueOnce(new registrationApi.RegistrationError('CODE_EXPIRED'));
    await render(<EmailConfirmationScreen />);

    await fireEvent.changeText(screen.getByLabelText('Código del correo'), TOKEN);
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar correo' }));

    expect(await screen.findByText(/El código venció/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Confirmar correo' })).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('un valor que no es un token no se envía', async () => {
    await render(<EmailConfirmationScreen />);
    await fireEvent.changeText(screen.getByLabelText('Código del correo'), 'abc');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar correo' }));
    expect(request).not.toHaveBeenCalled();
    expect(await screen.findByText(/No encontramos un código válido/)).toBeOnTheScreen();
  });

  async function confirmWithSession(name: string) {
    startSessionForTests(liveSession(name));
    params.mockReturnValue({ token: TOKEN });
    await render(<EmailConfirmationScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar correo' }));
    await screen.findByText('Correo confirmado');
  }

  it('con una sesión abierta y sin red, termina localmente y va a iniciar sesión', async () => {
    await confirmWithSession('ana');
    const logout = jest
      .spyOn(playerAuth, 'refreshPlayerSession')
      .mockRejectedValue(new registrationApi.RegistrationError('NETWORK_ERROR', true));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await act(async () => undefined);
    process.off('unhandledRejection', unhandled);

    expect(logout).not.toHaveBeenCalled();
    expect(unhandled).not.toHaveBeenCalled();
    expect(session.currentSession()).toBeNull();
    expect(session.peekSignInNotice()).toBe('session-revoked');
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('una sesión nueva iniciada durante la limpieza no se cierra', async () => {
    await confirmWithSession('ana');
    jest.spyOn(playerAuth, 'clearPlayerSession').mockImplementation(async () => {
      startSessionForTests(liveSession('beto'));
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await act(async () => undefined);

    expect(session.currentSession()?.backend?.accessToken).toBe(
      liveSession('beto').backend?.accessToken,
    );
    expect(session.peekSignInNotice()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
  });

  function pendingConfirmation() {
    let resolve: (value: null) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    request.mockReturnValueOnce(
      new Promise((done, fail) => {
        resolve = done;
        reject = fail;
      }),
    );
    return { resolve, reject };
  }
  const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
  const beto = () => liveSession('beto');
  const stillBeto = () =>
    expect(session.currentSession()?.backend?.sessionId).toBe(beto().backend?.sessionId);

  it('una sesión que entra mientras se espera la respuesta no se cierra al finalizar', async () => {
    startSessionForTests(liveSession('ana'));
    params.mockReturnValue({ token: TOKEN });
    const pending = pendingConfirmation();
    await render(<EmailConfirmationScreen />);
    await press('Confirmar correo');
    startSessionForTests(beto());
    await act(async () => pending.resolve(null));
    await screen.findByText('Correo confirmado');
    await press('Iniciar sesión');
    await act(async () => undefined);

    stillBeto();
    expect(session.peekSignInNotice()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('una confirmación iniciada sin sesión no cierra la que entra antes de finalizar', async () => {
    params.mockReturnValue({ token: TOKEN });
    await render(<EmailConfirmationScreen />);
    await press('Confirmar correo');
    await screen.findByText('Correo confirmado');
    startSessionForTests(beto());
    await press('Iniciar sesión');
    await act(async () => undefined);

    stillBeto();
    expect(session.peekSignInNotice()).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('el reintento tras un cambio de sesión conserva clave, token y origen', async () => {
    startSessionForTests(liveSession('ana'));
    params.mockReturnValue({ token: TOKEN });
    request.mockRejectedValueOnce(new registrationApi.RegistrationError('NETWORK_ERROR', true));
    await render(<EmailConfirmationScreen />);
    await press('Confirmar correo');
    await screen.findByText(/No sabemos si el cambio se aplicó/);
    expect(confirmationOriginSession()).toBe('session-ana');

    startSessionForTests(beto());
    await submitEmailConfirmation();
    await screen.findByText('Correo confirmado');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
    expect(confirmationOriginSession()).toBe('session-ana');

    await press('Iniciar sesión');
    await act(async () => undefined);
    stillBeto();
  });

  it('descartar la intención olvida el origen y la siguiente toma el suyo', async () => {
    startSessionForTests(liveSession('ana'));
    receiveConfirmationToken(TOKEN);
    const first = pendingConfirmation();
    const sending = submitEmailConfirmation();
    expect(confirmationOriginSession()).toBe('session-ana');
    discardEmailConfirmation();
    expect(confirmationOriginSession()).toBeNull();
    first.resolve(null);
    await sending;

    startSessionForTests(beto());
    receiveConfirmationToken('c'.repeat(48));
    await submitEmailConfirmation();
    expect(confirmationOriginSession()).toBe('session-beto');
  });

  describe('tras un 429', () => {
    const limited = (seconds = 1) =>
      new registrationApi.RegistrationError('RATE_LIMITED', false, seconds);
    let now = Date.parse('2026-12-01T18:00:00Z');
    const advance = (seconds: number) => {
      now += seconds * 1000;
    };
    const sent = () => request.mock.calls.map((call) => call[1]);

    beforeEach(() => {
      now = Date.parse('2026-12-01T18:00:00Z');
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    it('A recibe 429 y B entra durante la espera: el reintento conserva clave, token y origen A', async () => {
      startSessionForTests(liveSession('ana'));
      receiveConfirmationToken(TOKEN);
      request.mockRejectedValueOnce(limited()).mockResolvedValueOnce(null);
      await submitEmailConfirmation();
      startSessionForTests(beto());
      advance(2);
      await submitEmailConfirmation();

      expect(sent()).toEqual([
        { key: 'key-1', data: { token: TOKEN } },
        { key: 'key-1', data: { token: TOKEN } },
      ]);
      expect(confirmationOriginSession()).toBe('session-ana');
      await render(<EmailConfirmationScreen />);
      await press('Iniciar sesión');
      await act(async () => undefined);
      stillBeto();
      expect(session.peekSignInNotice()).toBeNull();
    });

    it('sin sesión al empezar, el origen sigue nulo aunque entre B durante la espera', async () => {
      receiveConfirmationToken(TOKEN);
      request.mockRejectedValueOnce(limited()).mockResolvedValueOnce(null);
      await submitEmailConfirmation();
      startSessionForTests(beto());
      advance(2);
      await submitEmailConfirmation();

      expect(confirmationOriginSession()).toBeNull();
      await render(<EmailConfirmationScreen />);
      await press('Iniciar sesión');
      await act(async () => undefined);
      stillBeto();
    });

    it('otro 429 mantiene clave, token y origen, y no se reenvía antes de Retry-After', async () => {
      startSessionForTests(liveSession('ana'));
      receiveConfirmationToken(TOKEN);
      request
        .mockRejectedValueOnce(limited(30))
        .mockRejectedValueOnce(limited(30))
        .mockResolvedValueOnce(null);
      await submitEmailConfirmation();
      startSessionForTests(beto());
      advance(10);
      await submitEmailConfirmation();
      expect(request).toHaveBeenCalledTimes(1);
      advance(25);
      await submitEmailConfirmation();
      expect(request).toHaveBeenCalledTimes(2);
      advance(31);
      await submitEmailConfirmation();

      expect(request).toHaveBeenCalledTimes(3);
      expect(new Set(sent().map((body) => JSON.stringify(body))).size).toBe(1);
      expect(confirmationOriginSession()).toBe('session-ana');
    });

    it('descartar tras un 429 y empezar otra intención toma el contexto propio', async () => {
      startSessionForTests(liveSession('ana'));
      receiveConfirmationToken(TOKEN);
      request.mockRejectedValueOnce(limited()).mockResolvedValueOnce(null);
      await submitEmailConfirmation();
      discardEmailConfirmation();
      expect(confirmationOriginSession()).toBeNull();

      startSessionForTests(beto());
      receiveConfirmationToken('d'.repeat(48));
      advance(2);
      await submitEmailConfirmation();
      expect(confirmationOriginSession()).toBe('session-beto');
      expect(sent()[1]).toEqual({ key: 'key-2', data: { token: 'd'.repeat(48) } });
    });
  });
});
