import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { EmailConfirmationScreen } from '@/components/profile/email-confirmation-screen';
import { resetEmailConfirmationForTests } from '@/data/email-confirmation';
import * as registrationApi from '@/data/registration-api';
import * as session from '@/data/session';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => 'key-1' }));
jest.mock('expo-router', () => ({
  router: { setParams: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));

const TOKEN = 'b'.repeat(48);
const params = jest.mocked(useLocalSearchParams);

describe('Pantalla de confirmación del correo rectificado', () => {
  let request: jest.SpyInstance;

  beforeEach(() => {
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

  it('con una sesión abierta, al terminar la cierra antes de ir a iniciar sesión', async () => {
    startSessionForTests(liveSession('ana'));
    const signOut = jest.spyOn(session, 'signOut').mockResolvedValue();
    params.mockReturnValue({ token: TOKEN });
    await render(<EmailConfirmationScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar correo' }));
    await screen.findByText('Correo confirmado');
    await fireEvent.press(screen.getByRole('button', { name: 'Iniciar sesión' }));
    await act(async () => undefined);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/inicio-sesion');
  });
});
