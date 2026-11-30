import { act, fireEvent, render, screen } from '@testing-library/react-native';

import NuevaContrasena from '@/app/(auth)/nueva-contrasena';
import RecuperarContrasena from '@/app/(auth)/recuperar-contrasena';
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

const PASSWORD = 'Contraseña#2026';
function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status < 400,
    status,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}
const limited = (seconds = 30) =>
  response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': `${seconds}` });
const accepted = () => response(202, { mensaje: 'ok' });
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const resendButton = () => screen.getByRole('button', { name: /^Pedir un código nuevo/ });
const saveButton = () => screen.getByRole('button', { name: /^(Guardar contraseña|Reintentar)/ });
const emailField = () => screen.getByLabelText('Correo electrónico');

async function fillForm() {
  await fireEvent.changeText(emailField(), 'ada@example.test');
  await fireEvent.changeText(screen.getByLabelText('Código de recuperación'), '123456');
  await fireEvent.changeText(screen.getByPlaceholderText('Crea una clave segura'), PASSWORD);
  await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), PASSWORD);
}

beforeEach(() => {
  jest.useFakeTimers();
  resetSessionForTests();
  jest.clearAllMocks();
  mockKeys = 0;
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('Pedir un código nuevo ante un límite del servidor', () => {
  it('con 429 y Retry-After no vuelve a enviar antes del plazo y lo permite al llegar', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(limited(30))
      .mockResolvedValueOnce(accepted());
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');

    await fireEvent.press(resendButton());
    expect(screen.getByText('Demasiados intentos')).toBeOnTheScreen();
    expect(screen.queryByText('No se pudo enviar la solicitud')).toBeNull();
    expect(resendButton()).toBeDisabled();
    await fireEvent.press(resendButton());
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(29_999);
    await fireEvent.press(resendButton());
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(resendButton()).toBeEnabled();
    await fireEvent.press(resendButton());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('editar el correo no borra el límite vigente', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(limited(30));
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');
    await fireEvent.press(resendButton());

    await fireEvent.changeText(emailField(), 'otra@example.test');
    await fireEvent.press(resendButton());

    expect(resendButton()).toBeDisabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('un 429 sin Retry-After aplica una espera mínima de 60 segundos', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(429, { code: 'RATE_LIMITED' }))
      .mockResolvedValue(accepted());
    await render(<NuevaContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');
    await fireEvent.press(resendButton());

    await advance(59_000);
    await fireEvent.press(resendButton());
    expect(fetcher).toHaveBeenCalledTimes(1);
    await advance(1000);
    await fireEvent.press(resendButton());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('Guardar la contraseña ante un límite del servidor', () => {
  it('un 429 bloquea el botón y el envío con Enter hasta el plazo', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(limited(30))
      .mockResolvedValueOnce(response(204, null));
    await render(<NuevaContrasena />);
    await fillForm();

    await fireEvent.press(saveButton());
    expect(screen.getByText('Demasiados intentos')).toBeOnTheScreen();
    expect(saveButton()).toBeDisabled();
    expect(saveButton()).toHaveProp('accessibilityLabel', 'Guardar contraseña (30 s)');

    await fireEvent.press(saveButton());
    await fireEvent(screen.getByLabelText('Confirmar contraseña'), 'submitEditing');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(29_999);
    await fireEvent.press(saveButton());
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(1);
    await fireEvent.press(saveButton());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('un resultado incierto con Retry-After conserva la clave y el cuerpo al reintentar', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(503, { code: 'SERVER_UNAVAILABLE' }, { 'Retry-After': '20' }))
      .mockResolvedValueOnce(response(204, null));
    await render(<NuevaContrasena />);
    await fillForm();

    await fireEvent.press(saveButton());
    expect(screen.getByRole('button', { name: /^Reintentar \(20 s\)/ })).toBeDisabled();
    await fireEvent.press(saveButton());
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(20_000);
    await fireEvent.press(saveButton());

    expect(fetcher).toHaveBeenCalledTimes(2);
    const [first, second] = fetcher.mock.calls.map(([, init]) => init!);
    expect(second.body).toBe(first.body);
    expect((second.headers as Record<string, string>)['Idempotency-Key']).toBe(
      (first.headers as Record<string, string>)['Idempotency-Key'],
    );
    expect(mockKeys).toBe(1);
  });

  it('un error local sigue sin llamar al servidor y al corregirlo se guarda una vez', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(204, null));
    await render(<NuevaContrasena />);
    await fillForm();
    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), 'Otra#2026-clave');

    await fireEvent.press(saveButton());
    expect(screen.getByText('Las contraseñas no coinciden')).toBeOnTheScreen();
    expect(fetcher).not.toHaveBeenCalled();
    expect(mockKeys).toBe(0);

    await fireEvent.changeText(screen.getByLabelText('Confirmar contraseña'), PASSWORD);
    await fireEvent.press(saveButton());
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('Solicitud inicial del código ante un límite del servidor', () => {
  it('un 429 deshabilita el envío con su espera y lo reabre al llegar al plazo', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(limited(30))
      .mockResolvedValueOnce(accepted());
    await render(<RecuperarContrasena />);
    await fireEvent.changeText(emailField(), 'ada@example.test');

    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    expect(screen.getByText('Demasiados intentos')).toBeOnTheScreen();
    const wait = screen.getByRole('button', { name: /^Enviar código \(30 s\)/ });
    expect(wait).toBeDisabled();
    await fireEvent.press(wait);
    await fireEvent.changeText(emailField(), 'otra@example.test');
    await fireEvent(emailField(), 'submitEditing');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await advance(30_000);
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('Desmontaje durante una espera', () => {
  it.each([
    ['nueva contraseña', () => <NuevaContrasena />],
    ['recuperar contraseña', () => <RecuperarContrasena />],
  ])('%s no deja temporizadores ni actualizaciones al salir', async (_name, screenFor) => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(limited(30));
    const started = jest.spyOn(globalThis, 'setInterval');
    const stopped = jest.spyOn(globalThis, 'clearInterval');
    const view = await render(screenFor());
    await fireEvent.changeText(emailField(), 'ada@example.test');
    const trigger = screen.queryByRole('button', { name: /^Enviar código/ }) ?? resendButton();
    await fireEvent.press(trigger);
    const ids = started.mock.results.map((result) => result.value);
    expect(ids.length).toBeGreaterThan(0);

    await view.unmount();

    for (const id of ids) expect(stopped).toHaveBeenCalledWith(id);
    await advance(60_000);
  });
});
