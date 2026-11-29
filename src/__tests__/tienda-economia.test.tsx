import { render, screen } from '@testing-library/react-native';

import Tienda from '@/app/(tabs)/tienda';
import { getEconomy, getProgress } from '@/data/economy-api';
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
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));

describe('Tienda y economía', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSessionForTests();
    resetEconomyForTests();
    jest.mocked(getEconomy).mockResolvedValue({ ...sampleEconomy, gemas: 120 });
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
  });

  it('con sesión real refresca al entrar, muestra el saldo del servidor y no compra con la demo', async () => {
    startSessionForTests(liveSession('ana'));
    await render(<Tienda />);

    expect(await screen.findByLabelText('Saldo: 120 gemas, 4 de 5 vidas')).toBeOnTheScreen();
    expect(getEconomy).toHaveBeenCalledWith('token-ana');
    expect(
      screen.getByText(/compra de vidas con el servidor aún no está conectada/),
    ).toBeOnTheScreen();
    for (const button of screen.getAllByRole('button', { name: /^Comprar/ })) {
      expect(button).toBeDisabled();
    }
  });

  it('en modo demo conserva la compra de demostración y lo dice', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await render(<Tienda />);

    expect(screen.getByText(/gemas de demostración/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Comprar 1 vida · 100 gemas' })).toBeEnabled();
    expect(getEconomy).not.toHaveBeenCalled();
  });
});
