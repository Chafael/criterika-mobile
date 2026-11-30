import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import NuevaContrasena from '@/app/(auth)/nueva-contrasena';
import { requestPasswordReset, resetSessionForTests } from '@/data/session';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}));
let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const PASSWORD = 'Contraseña#2026';
function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}
const codeField = () => screen.getByLabelText('Código de recuperación');
const emailField = () => screen.getByLabelText('Correo electrónico');
const passwordField = () => screen.getByPlaceholderText('Crea una clave segura');
const save = () => fireEvent.press(screen.getByRole('button', { name: 'Guardar contraseña' }));

async function fillRest() {
  await fireEvent.changeText(passwordField(), PASSWORD);
  await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), PASSWORD);
}

describe('Nueva contraseña: código de seis dígitos', () => {
  beforeEach(() => {
    resetSessionForTests();
    jest.clearAllMocks();
    mockKeys = 0;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('ofrece una entrada numérica con autocompletado de código y sin enlace ni token', async () => {
    await render(<NuevaContrasena />);

    expect(codeField()).toHaveProp('keyboardType', 'number-pad');
    expect(codeField()).toHaveProp('inputMode', 'numeric');
    expect(codeField()).toHaveProp('textContentType', 'oneTimeCode');
    expect(codeField()).toHaveProp('autoComplete', 'one-time-code');
    expect(codeField()).not.toHaveProp('maxLength');
    expect(screen.queryByLabelText(/enlace/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/enlace/i)).toBeNull();
  });

  it('prellena el correo de la solicitud y permite corregirlo', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(202, { mensaje: 'ok' }));
    await requestPasswordReset(' Ada@Example.test ');
    await render(<NuevaContrasena />);

    expect(emailField()).toHaveDisplayValue('ada@example.test');
    await fireEvent.changeText(emailField(), 'otra@example.test');
    expect(emailField()).toHaveDisplayValue('otra@example.test');
  });

  it.each([
    ['cinco dígitos', '12345'],
    ['siete dígitos, sin truncar', '1234567'],
    ['letras', '12345a'],
    ['otros dígitos Unicode', '١٢٣٤٥٦'],
    ['vacío', ''],
  ])('con %s no envía nada y muestra el error del código', async (_name, value) => {
    const fetcher = jest.spyOn(globalThis, 'fetch');
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');
    await fireEvent.changeText(codeField(), value);
    await fillRest();

    await save();

    expect(screen.getByText('Revisa el código de recuperación')).toBeOnTheScreen();
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockKeys).toBe(0);
    expect(codeField()).toHaveDisplayValue(value);
  });

  it('quita solo los espacios alrededor de un código pegado y conserva los ceros', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');
    await fireEvent.changeText(codeField(), ' 000042\n');
    expect(codeField()).toHaveDisplayValue('000042');
    await fillRest();

    await save();

    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).codigo).toBe('000042');
  });

  it('un correo inválido se señala sin enviar y se corrige al escribirlo bien', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada');
    await fireEvent.changeText(codeField(), '123456');
    await fillRest();
    await save();
    expect(screen.getByText('Revisa tu correo electrónico')).toBeOnTheScreen();

    await fireEvent.changeText(emailField(), 'ada@example.test');

    expect(screen.queryByText('Revisa tu correo electrónico')).toBeNull();
    await save();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('pedir un código nuevo envía solo el correo, avisa de forma genérica y espera 60 segundos', async () => {
    jest.useFakeTimers();
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(response(202, { mensaje: 'Si corresponde...' }));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'Ada@Example.test');
    await fireEvent.changeText(codeField(), '123456');

    await fireEvent.press(screen.getByRole('button', { name: 'Pedir un código nuevo' }));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.example.test/api/v1/auth/password-reset-requests',
    );
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      correo: 'ada@example.test',
    });
    expect(
      screen.getByText('Si corresponde, recibirás un código nuevo en el correo indicado.'),
    ).toBeOnTheScreen();
    expect(codeField()).toHaveDisplayValue('');
    const again = screen.getByRole('button', { name: /^Pedir un código nuevo/ });
    expect(again).toBeDisabled();

    await fireEvent.press(again);
    expect(fetcher).toHaveBeenCalledTimes(1);

    for (let second = 0; second < 60; second++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(screen.getByRole('button', { name: 'Pedir un código nuevo' })).toBeEnabled();
  });

  it('un error de red al pedir otro código reutiliza la clave y no se ve como éxito', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(response(202, { mensaje: 'ok' }));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');

    await fireEvent.press(screen.getByRole('button', { name: 'Pedir un código nuevo' }));
    expect(screen.getByText('No se pudo enviar la solicitud')).toBeOnTheScreen();
    expect(screen.queryByText(/recibirás un código nuevo/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Pedir un código nuevo' }));

    const keys = fetcher.mock.calls.map(
      ([, init]) => (init!.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(keys[0]).toBe(keys[1]);
    expect(mockKeys).toBe(1);
  });

  it('el éxito vuelve al inicio de sesión y olvida el correo recordado', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(202, { mensaje: 'ok' }))
      .mockResolvedValueOnce(response(204, null));
    await requestPasswordReset('ada@example.test');
    await render(<NuevaContrasena />);
    await fireEvent.changeText(codeField(), '123456');
    await fillRest();

    await save();

    expect(router.dismissTo).toHaveBeenCalledWith('/inicio-sesion');
    await render(<NuevaContrasena />);
    expect(screen.getAllByLabelText('Correo electrónico').at(-1)).toHaveDisplayValue('');
  });
});
