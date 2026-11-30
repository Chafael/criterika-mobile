import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import Perfil from '@/app/(tabs)/perfil';
import Sesiones from '@/app/sesiones';
import { listMySessions, revokeMySession, type OwnSession } from '@/data/account-security-api';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { resetIdentityConfirmationForTests } from '@/data/identity-confirmation';
import { resetOwnSessionsForTests } from '@/data/own-sessions-store';
import * as playerAuth from '@/data/player-auth';
import { getProfile } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import { currentSession, resetSessionForTests, startSessionForTests } from '@/data/session';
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
  listMySessions: jest.fn(),
  revokeMySession: jest.fn(),
}));

const list = jest.mocked(listMySessions);
const revoke = jest.mocked(revokeMySession);
const NOW = Date.parse('2026-11-29T18:00:00Z');

function own(id: string, current = false): OwnSession {
  return {
    id,
    role: 'JUGADOR',
    createdAt: '2026-11-20T10:00:00Z',
    expiresAt: '2026-12-20T10:00:00Z',
    current,
  };
}

const mine = own('session-ana', true);
const phone = own('session-phone');

describe('Perfil: sesiones', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    list.mockReset();
    revoke.mockReset();
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    jest.spyOn(playerAuth, 'clearPlayerSession').mockResolvedValue();
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    resetIdentityConfirmationForTests();
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getProfile).mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    startSessionForTests(liveSession('ana'));
    resetOwnSessionsForTests();
  });
  afterEach(() => jest.restoreAllMocks());

  it('Perfil ofrece la entrada y navega a la pantalla', async () => {
    await render(<Perfil />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Sesiones activas' }));
    expect(router.push).toHaveBeenCalledWith('/sesiones');
  });

  it('muestra solo los campos del contrato y marca la sesión actual', async () => {
    list.mockResolvedValue({ items: [mine, phone], nextCursor: null });
    await render(<Sesiones />);

    expect(await screen.findByText('Este dispositivo')).toBeOnTheScreen();
    expect(screen.getAllByText(/Iniciada el 20 nov 2026/)).toHaveLength(2);
    expect(screen.getAllByText(/Vence el 20 dic 2026/)).toHaveLength(2);
    expect(screen.queryByText(/IP|ubicación|Android|iPhone/i)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Cerrar todas/ })).not.toBeOnTheScreen();
  });

  it('sin más sesiones lo dice; un error se reintenta', async () => {
    list.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<Sesiones />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));

    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('No encontramos sesiones activas.')).toBeOnTheScreen();
  });

  it('carga más con el cursor', async () => {
    list.mockResolvedValueOnce({ items: [mine], nextCursor: 'c2' });
    await render(<Sesiones />);
    list.mockResolvedValueOnce({ items: [phone], nextCursor: null });

    await fireEvent.press(await screen.findByRole('button', { name: 'Cargar más sesiones' }));

    expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20, cursor: 'c2' });
    expect(await screen.findAllByRole('button', { name: /Cerrar sesión iniciada/ })).toHaveLength(2);
  });

  it('cerrar otra sesión pide confirmación y la quita al confirmarse', async () => {
    list.mockResolvedValueOnce({ items: [mine, phone], nextCursor: null });
    await render(<Sesiones />);
    const buttons = await screen.findAllByRole('button', { name: /Cerrar sesión iniciada/ });
    await fireEvent.press(buttons[1]);

    expect(screen.getByText('¿Cerrar esta sesión?')).toBeOnTheScreen();
    expect(revoke).not.toHaveBeenCalled();

    revoke.mockResolvedValue({ replayed: false });
    list.mockResolvedValueOnce({ items: [mine], nextCursor: null });
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect(revoke).toHaveBeenCalledWith('token-ana', { sessionId: phone.id, key: 'key-1' });
    expect(await screen.findByText('Sesión cerrada')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /Cerrar sesión iniciada/ })).toHaveLength(1);
  });

  it('si no se confirma el resultado lo dice y el reintento repite la misma clave', async () => {
    list.mockResolvedValue({ items: [mine, phone], nextCursor: null });
    await render(<Sesiones />);
    const buttons = await screen.findAllByRole('button', { name: /Cerrar sesión iniciada/ });
    await fireEvent.press(buttons[1]);
    revoke.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect(await screen.findByText('No pudimos confirmar el cierre')).toBeOnTheScreen();

    revoke.mockResolvedValueOnce({ replayed: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(revoke.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
  });

  it('cerrar la sesión actual avisa que saldrá y termina la sesión local', async () => {
    list.mockResolvedValue({ items: [mine, phone], nextCursor: null });
    await render(<Sesiones />);
    const buttons = await screen.findAllByRole('button', { name: /Cerrar sesión iniciada/ });
    await fireEvent.press(buttons[0]);

    expect(screen.getByText(/Saldrás de la app en este dispositivo/)).toBeOnTheScreen();
    revoke.mockResolvedValue({ replayed: false });
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));

    expect(currentSession()).toBeNull();
  });
});
