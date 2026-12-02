import { fireEvent, render, screen } from '@testing-library/react-native';

import { AccountDeletionScreen } from '@/components/profile/account-deletion-screen';
import { resetAccountDeletionForTests } from '@/data/account-deletion';
import * as economyApi from '@/data/economy-api';
import { EconomyError } from '@/data/economy-api';
import * as session from '@/data/session';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => 'key-1' }));
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));

const reply = {
  solicitud: {
    id: 'req-1',
    folio: 'FOLIO-0001',
    estado: 'EN_REVISION',
    creadaEn: '2026-12-01T18:00:00Z',
    limiteRespuestaEn: '2026-12-20T18:00:00Z',
    mensaje: 'Solicitud recibida.',
  },
  cuentaRestringida: true,
  sesionesRevocadas: true,
  mensaje: 'La eliminación no es inmediata.',
};

describe('Pantalla Eliminar mi cuenta', () => {
  let api: jest.SpyInstance;
  let leave: jest.SpyInstance;

  beforeEach(() => {
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetAccountDeletionForTests();
    api = jest.spyOn(economyApi, 'apiRequest').mockResolvedValue({
      value: reply,
      status: 202,
      headers: new Headers(),
    });
    leave = jest.spyOn(session, 'leaveEndedSession').mockResolvedValue();
  });
  afterEach(() => jest.restoreAllMocks());

  it('explica las consecuencias y no envía nada sin la confirmación explícita', async () => {
    await render(<AccountDeletionScreen />);
    expect(screen.getByText(/No se borra nada en este momento/)).toBeOnTheScreen();
    expect(screen.getByText(/desinstalarla no elimina tu cuenta/)).toBeOnTheScreen();
    const button = screen.getByRole('button', { name: 'Eliminar mi cuenta' });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(api).not.toHaveBeenCalled();
  });

  it('confirma, muestra el folio sin prometer borrado inmediato y cierra la sesión al continuar', async () => {
    await render(<AccountDeletionScreen />);
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));

    expect(await screen.findByText('Folio FOLIO-0001')).toBeOnTheScreen();
    expect(screen.getByText('La eliminación no es inmediata.')).toBeOnTheScreen();
    expect(leave).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    expect(leave).toHaveBeenCalledWith('session-ana', 'deletion-requested');
  });

  it('al salir de la pantalla con la solicitud hecha cierra la sesión local', async () => {
    const view = await render(<AccountDeletionScreen />);
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));
    await screen.findByText('Folio FOLIO-0001');
    await view.unmount();
    expect(leave).toHaveBeenCalledWith('session-ana', 'deletion-requested');
  });

  it('una conexión caída deja claro que el resultado es incierto y permite reintentar', async () => {
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<AccountDeletionScreen />);
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));
    expect(await screen.findByText(/No sabemos si la solicitud se registró/)).toBeOnTheScreen();
    expect(leave).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));
    expect(await screen.findByText('Folio FOLIO-0001')).toBeOnTheScreen();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('una cancelación total ya abierta se explica sin cerrar la sesión', async () => {
    api.mockRejectedValueOnce(new EconomyError('PRIVACY_REQUEST_PENDING', 409));
    await render(<AccountDeletionScreen />);
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));
    expect(
      await screen.findByText(/Ya tienes una solicitud de cancelación total abierta/),
    ).toBeOnTheScreen();
    expect(leave).not.toHaveBeenCalled();
  });
});
