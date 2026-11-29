import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import NuevaContrasena from '@/app/(auth)/nueva-contrasena';
import RecuperarContrasena from '@/app/(auth)/recuperar-contrasena';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

function response(status: number, code?: string, retryAfter?: string) {
  return {
    ok: status < 400,
    status,
    headers: new Headers(retryAfter ? { 'Retry-After': retryAfter } : {}),
    json: async () => (code ? { code } : { mensaje: 'Si corresponde, recibirás instrucciones.' }),
  } as Response;
}

async function form(operation: 'request' | 'reset') {
  const view = await render(
    operation === 'request' ? <RecuperarContrasena /> : <NuevaContrasena />,
  );
  if (operation === 'request') {
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ana@example.test');
  } else {
    await fireEvent.changeText(
      screen.getByLabelText('Código o enlace de recuperación'),
      'A'.repeat(65),
    );
    await fireEvent.changeText(
      screen.getByPlaceholderText('Crea una clave segura'),
      'Contraseña#2026',
    );
    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), 'Contraseña#2026');
  }
  return {
    view,
    button: () =>
      screen.getByRole('button', {
        name: operation === 'request' ? 'Enviar enlace' : 'Guardar contraseña',
      }),
    input: () =>
      screen.getByLabelText(
        operation === 'request' ? 'Correo electrónico' : 'Confirmar contraseña',
      ),
  };
}

describe('Reintentos de recuperación indicados por el servidor', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each([
    ['request', 'RATE_LIMITED', 429, false],
    ['reset', 'RATE_LIMITED', 429, false],
    ['request', 'REQUEST_IN_PROGRESS', 409, true],
    ['reset', 'REQUEST_IN_PROGRESS', 409, true],
  ] as const)(
    '%s: respeta Retry-After en %s y conserva la intención solo cuando es incierta',
    async (operation, code, status, retainKey) => {
      const fetcher = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(response(status, code, '2'))
        .mockResolvedValueOnce(response(operation === 'request' ? 202 : 204));
      const f = await form(operation);
      await fireEvent.press(f.button());
      expect(
        screen.getByText(code === 'RATE_LIMITED' ? 'Espera un momento' : 'Solicitud en proceso'),
      ).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Reintentar en 2 s' })).toBeDisabled();
      // Submitting from the keyboard must not bypass the disabled button.
      await fireEvent(f.input(), 'submitEditing');
      expect(fetcher).toHaveBeenCalledTimes(1);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('button', { name: 'Reintentar en 1 s' })).toBeDisabled();
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(f.button()).toBeEnabled();
      expect(fetcher).toHaveBeenCalledTimes(1); // No automatic resend or password change.
      await fireEvent.press(f.button());
      expect(fetcher).toHaveBeenCalledTimes(2);
      const key = (index: number) =>
        (fetcher.mock.calls[index][1]!.headers as Record<string, string>)['Idempotency-Key'];
      if (retainKey) expect(key(1)).toBe(key(0));
      else expect(key(1)).not.toBe(key(0));
      if (operation === 'request') {
        expect(screen.getByText(/Si corresponde, recibirás instrucciones/)).toBeOnTheScreen();
        expect(router.push).not.toHaveBeenCalled();
      } else expect(router.dismissTo).toHaveBeenCalledWith('/inicio-sesion');
    },
  );

  it.each(['request', 'reset'] as const)(
    '%s: cambiar los datos no elimina el límite por dirección',
    async (operation) => {
      const fetcher = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(response(429, 'RATE_LIMITED', '5'));
      const f = await form(operation);
      await fireEvent.press(f.button());
      const field = screen.getByLabelText(
        operation === 'request' ? 'Correo electrónico' : 'Código o enlace de recuperación',
      );
      await fireEvent.changeText(
        field,
        operation === 'request' ? 'otro@example.test' : 'B'.repeat(65),
      );
      await fireEvent(f.input(), 'submitEditing');
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Reintentar en 5 s' })).toBeDisabled();
    },
  );

  it.each(['request', 'reset'] as const)(
    '%s: un error del servidor permite recuperar la misma intención',
    async (operation) => {
      const fetcher = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(response(503, 'SERVER_UNAVAILABLE'))
        .mockResolvedValueOnce(response(operation === 'request' ? 202 : 204));
      const f = await form(operation);
      await fireEvent.press(f.button());
      expect(router.dismissTo).not.toHaveBeenCalled();
      await fireEvent.press(f.button());
      expect(fetcher.mock.calls[1][1]!.headers).toEqual(fetcher.mock.calls[0][1]!.headers);
      expect(fetcher.mock.calls[1][1]!.body).toBe(fetcher.mock.calls[0][1]!.body);
    },
  );

  it('no muestra el mensaje interno ni el token cuando la API rechaza los datos', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(422, 'VALIDATION_FAILED'));
    const f = await form('reset');
    await fireEvent.press(f.button());
    expect(screen.getByText('Revisa los datos')).toBeOnTheScreen();
    expect(
      screen.getByText('Comprueba el código y los requisitos de la nueva contraseña.'),
    ).toBeOnTheScreen();
    expect(router.dismissTo).not.toHaveBeenCalled();
  });
});
