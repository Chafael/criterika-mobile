import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import Perfil from '@/app/(tabs)/perfil';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: { push: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));

const economyOf = getEconomy as jest.MockedFunction<typeof getEconomy>;
const progressOf = getProgress as jest.MockedFunction<typeof getProgress>;
const NOW = Date.parse('2026-11-15T19:00:00Z');

describe('Perfil: economía y progreso', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetEconomyForTests();
    economyOf.mockResolvedValue(sampleEconomy);
    progressOf.mockResolvedValue(sampleProgress);
  });
  afterEach(() => jest.restoreAllMocks());

  it('muestra los datos del servidor de la cuenta activa', async () => {
    startSessionForTests(liveSession('ana'));
    await render(<Perfil />);

    expect(await screen.findByLabelText('350 de XP general')).toBeOnTheScreen();
    expect(screen.getByLabelText('450 gemas')).toBeOnTheScreen();
    expect(screen.getByLabelText('Racha de 3 días')).toBeOnTheScreen();
    expect(screen.getByText('4 de 5 · 1 reservada · próxima en 42:10')).toBeOnTheScreen();
    expect(screen.getByText('7 niveles completados · 1 unidad completada')).toBeOnTheScreen();
    expect(screen.getByText('Colección: 2 cartas')).toBeOnTheScreen();
    expect(screen.getByText('1 evolución · 5 términos desbloqueados')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Progreso actual' })).toBeOnTheScreen();
    expect(screen.queryByText(/demostración/i)).toBeNull();
    expect(economyOf).toHaveBeenCalledWith('token-ana');
  });

  it('muestra la carga mientras el servidor responde', async () => {
    startSessionForTests(liveSession('ana'));
    economyOf.mockReturnValue(new Promise(() => undefined));
    await render(<Perfil />);

    expect(screen.getByLabelText('Cargando tu progreso')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/gemas$/)).toBeNull();
  });

  it('un error muestra el reintento y nunca datos de demostración', async () => {
    startSessionForTests(liveSession('ana'));
    economyOf.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<Perfil />);

    expect(
      await screen.findByText('No hay conexión con el servidor. Revisa tu red e intenta de nuevo.'),
    ).toBeOnTheScreen();
    expect(screen.queryByLabelText('450 gemas')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    });

    expect(await screen.findByLabelText('450 gemas')).toBeOnTheScreen();
    expect(economyOf).toHaveBeenCalledTimes(2);
  });

  it('con 429 el reintento queda deshabilitado durante la espera', async () => {
    startSessionForTests(liveSession('ana'));
    economyOf.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
    await render(<Perfil />);

    expect(
      await screen.findByText('Hiciste muchas consultas seguidas. Intenta de nuevo en 30 s.'),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeDisabled();
  });

  it('la regeneración solo se muestra; al llegar a cero vuelve a consultar al servidor', async () => {
    jest.restoreAllMocks();
    jest.useFakeTimers({ now: NOW });
    startSessionForTests(liveSession('ana'));
    await render(<Perfil />);
    expect(await screen.findByText('4 de 5 · 1 reservada · próxima en 42:10')).toBeOnTheScreen();

    economyOf.mockReturnValue(new Promise(() => undefined));
    await act(async () => {
      jest.advanceTimersByTime((42 * 60 + 10) * 1000);
    });

    expect(economyOf).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^5 de 5/)).toBeNull();
    jest.useRealTimers();
  });

  it('abre los movimientos de gemas', async () => {
    startSessionForTests(liveSession('ana'));
    await render(<Perfil />);

    fireEvent.press(await screen.findByRole('button', { name: 'Movimientos de gemas' }));
    expect(router.push).toHaveBeenCalledWith('/movimientos');
  });

  it('en modo demo lo avisa y no consulta al servidor', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await render(<Perfil />);

    expect(screen.getByText('Modo demostración')).toBeOnTheScreen();
    expect(screen.getByText(/no vienen del servidor/)).toBeOnTheScreen();
    expect(economyOf).not.toHaveBeenCalled();
  });
});
