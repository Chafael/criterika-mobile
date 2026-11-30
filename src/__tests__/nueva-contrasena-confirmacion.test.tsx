import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import NuevaContrasena from '@/app/(auth)/nueva-contrasena';
import { resetSessionForTests } from '@/data/session';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
}));
let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const EMAIL = 'ada@example.test';
const CODE = '004217';
const PASSWORD = 'Contraseña#2026';
const MISMATCH = 'Las contraseñas no coinciden';

function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}
const field = (name: string) => screen.getByLabelText(name);
const typeInto = (name: string, value: string) => fireEvent.changeText(field(name), value);
const save = () =>
  fireEvent.press(screen.getByRole('button', { name: /^(Guardar contraseña|Reintentar)$/ }));
const passwordField = () => screen.getByPlaceholderText('Crea una clave segura');
const bannerShown = (title: string) => screen.queryByText(title) !== null;

async function fill(password = PASSWORD, confirmation = PASSWORD) {
  await typeInto('Correo electrónico', EMAIL);
  await typeInto('Código de recuperación', CODE);
  await fireEvent.changeText(screen.getByPlaceholderText('Crea una clave segura'), password);
  await typeInto('Confirmar contraseña', confirmation);
}

describe('Nueva contraseña: confirmación y reintentos', () => {
  beforeEach(() => {
    resetSessionForTests();
    jest.clearAllMocks();
    mockKeys = 0;
  });
  afterEach(() => jest.restoreAllMocks());

  it('tras un desajuste, igualar los campos limpia el error y guarda sin salir de la pantalla', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fill(PASSWORD, 'Contraseña#2027');

    await save();
    expect(bannerShown(MISMATCH)).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockKeys).toBe(0);

    await typeInto('Confirmar contraseña', PASSWORD);
    expect(bannerShown(MISMATCH)).toBe(false);
    expect(screen.getByRole('button', { name: 'Guardar contraseña' })).toBeEnabled();
    expect(fetcher).not.toHaveBeenCalled();

    await save();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      correo: EMAIL,
      codigo: CODE,
      nuevaContrasena: PASSWORD,
    });
    expect(router.dismissTo).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('corregir la contraseña en lugar de la confirmación también limpia el desajuste', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fill(PASSWORD, 'Otra#Contraseña2027');
    await save();
    expect(bannerShown(MISMATCH)).toBe(true);

    await fireEvent.changeText(
      screen.getByPlaceholderText('Crea una clave segura'),
      'Otra#Contraseña2027',
    );

    expect(bannerShown(MISMATCH)).toBe(false);
    await save();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('una contraseña débil corregida deja de mostrar el error y se guarda', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fill('Corta#123', 'Corta#123');
    await save();
    expect(bannerShown('Tu contraseña aún no es segura')).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByPlaceholderText('Crea una clave segura'), PASSWORD);
    await typeInto('Confirmar contraseña', PASSWORD);

    expect(bannerShown('Tu contraseña aún no es segura')).toBe(false);
    await save();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('un error local reiterado no reclama claves ni envía nada', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch');
    await render(<NuevaContrasena />);
    await fill(PASSWORD, 'Contraseña#2027');
    await save();
    await save();
    await save();
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockKeys).toBe(0);
  });

  it('un doble toque envía una sola mutación', async () => {
    let finish!: (value: Response) => void;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    await render(<NuevaContrasena />);
    await fill();

    // The handler stays pending on purpose, so the presses are not awaited.
    const button = screen.getByRole('button', { name: 'Guardar contraseña' });
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();

    await act(async () => finish(response(204, null)));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
  });

  it('un error de red conserva intención y clave, bloquea la edición y reintenta idéntico', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(response(204, null));
    await render(<NuevaContrasena />);
    await fill();

    await save();
    expect(screen.getByText('No se pudo guardar la contraseña')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
    expect(passwordField()).toHaveProp('editable', false);
    expect(router.dismissTo).not.toHaveBeenCalled();

    await save();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [first, second] = fetcher.mock.calls.map(([, init]) => init!);
    expect(second.body).toBe(first.body);
    expect((second.headers as Record<string, string>)['Idempotency-Key']).toBe(
      (first.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(mockKeys).toBe(1);
    expect(router.dismissTo).toHaveBeenCalledWith('/inicio-sesion');
  });

  it('cambiar los datos tras un error incierto descarta la intención y usa una clave nueva solo al guardar', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(response(204, null));
    await render(<NuevaContrasena />);
    await fill();
    await save();
    expect(mockKeys).toBe(1);

    await fireEvent.press(screen.getByRole('button', { name: 'Cambiar los datos' }));
    expect(passwordField()).toHaveProp('editable', true);
    expect(mockKeys).toBe(1);
    await fireEvent.changeText(
      screen.getByPlaceholderText('Crea una clave segura'),
      'Otra#Clave2027x',
    );
    await typeInto('Confirmar contraseña', 'Otra#Clave2027x');
    await save();

    expect(mockKeys).toBe(2);
    const [first, second] = fetcher.mock.calls.map(([, init]) => init!);
    expect((second.headers as Record<string, string>)['Idempotency-Key']).not.toBe(
      (first.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(JSON.parse(String(second.body)).nuevaContrasena).toBe('Otra#Clave2027x');
  });

  it('un rechazo definitivo libera la pantalla y permite corregir con otra clave', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(401, { code: 'CODE_INVALID' }))
      .mockResolvedValueOnce(response(204, null));
    await render(<NuevaContrasena />);
    await fill();
    await save();
    expect(screen.getByText('El código no es válido o venció')).toBeOnTheScreen();
    expect(passwordField()).toHaveProp('editable', true);
    expect(screen.getByRole('button', { name: 'Guardar contraseña' })).toBeEnabled();

    await typeInto('Código de recuperación', '004218');
    expect(screen.queryByText('El código no es válido o venció')).toBeNull();
    await save();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(mockKeys).toBe(2);
  });
});
