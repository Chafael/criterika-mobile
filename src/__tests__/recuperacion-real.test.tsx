import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import NuevaContrasena from '@/app/(auth)/nueva-contrasena';
import RecuperarContrasena from '@/app/(auth)/recuperar-contrasena';
import { resetSessionForTests } from '@/data/session';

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

function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}

describe('Recuperación mediante API', () => {
  beforeEach(() => {
    resetSessionForTests();
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it('presenta el mismo acuse genérico y recupera una respuesta perdida con la misma clave', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(
        response(202, { mensaje: 'Si corresponde, recibirás instrucciones.' }),
      );
    await render(<RecuperarContrasena />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'Ada@example.test');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    expect(screen.getByText(/Si corresponde, recibirás instrucciones/)).toBeOnTheScreen();
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.example.test/api/v1/auth/password-reset-requests',
    );
    const first = fetcher.mock.calls[0][1]!;
    const second = fetcher.mock.calls[1][1]!;
    expect(JSON.parse(second.body as string)).toEqual({ correo: 'ada@example.test' });
    expect((first.headers as Record<string, string>)['Idempotency-Key']).toBe(
      (second.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(router.push).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Ya tengo un código' }));
    expect(router.push).toHaveBeenCalledWith('/nueva-contrasena');
  });

  it('recuerda el correo, acepta el código con ceros y conserva la intención ante una falla de red', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(202, { mensaje: 'Si corresponde, recibirás instrucciones.' }))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(response(204, null));
    const request = await render(<RecuperarContrasena />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), ' Ada@Example.test ');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    await request.unmount();

    await render(<NuevaContrasena />);
    expect(screen.getByLabelText('Correo electrónico')).toHaveDisplayValue('ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Código de recuperación'), '004217');
    await fireEvent.changeText(
      screen.getByPlaceholderText('Crea una clave segura'),
      'Contraseña#2026',
    );
    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), 'Contraseña#2026');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar contraseña' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

    const [url, init] = fetcher.mock.calls[2];
    expect(url).toBe('https://api.example.test/api/v1/auth/password-resets');
    expect(JSON.parse(init!.body as string)).toEqual({
      correo: 'ada@example.test',
      codigo: '004217',
      nuevaContrasena: 'Contraseña#2026',
    });
    expect((fetcher.mock.calls[1][1]!.headers as Record<string, string>)['Idempotency-Key']).toBe(
      (init!.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(router.dismissTo).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('rechaza un código mal formado y una contraseña que no cumple, sin enviar nada', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch');
    await render(<NuevaContrasena />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Código de recuperación'), '12345');
    await fireEvent.changeText(screen.getByPlaceholderText('Crea una clave segura'), 'Corta#123');
    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), 'Corta#123');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(screen.getByText('Revisa el código de recuperación')).toBeOnTheScreen();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('informa que el código expiró o no es válido', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(401, { code: 'CODE_INVALID' }));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ada@example.test');
    await fireEvent.changeText(screen.getByLabelText('Código de recuperación'), '123456');
    await fireEvent.changeText(
      screen.getByPlaceholderText('Crea una clave segura'),
      'Contraseña#2026',
    );
    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), 'Contraseña#2026');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(screen.getByText('El código no es válido o venció')).toBeOnTheScreen();
    expect(router.dismissTo).not.toHaveBeenCalled();
  });
});
