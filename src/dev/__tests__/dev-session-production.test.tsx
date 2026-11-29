import '@/test-utils/production-mode';

import { render, screen } from '@testing-library/react-native';

import InicioSesion from '@/app/(auth)/inicio-sesion';
import Perfil from '@/app/(tabs)/perfil';
import { getEconomy, getProgress } from '@/data/economy-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { devTools } from '@/dev';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));

describe('Sesión de desarrollo en un build de producción', () => {
  beforeEach(() => {
    resetSessionForTests();
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
  });

  it('no carga las herramientas', () => {
    expect(__DEV__).toBe(false);
    expect(devTools).toBeNull();
  });

  it('Inicio de sesión no ofrece pegar un token', async () => {
    await render(<InicioSesion />);

    expect(screen.getByRole('header', { name: 'Iniciar sesión' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Access token de desarrollo')).toBeNull();
    expect(screen.queryByText(/Solo desarrollo/)).toBeNull();
  });

  it('Perfil no ofrece cerrar la sesión de desarrollo', async () => {
    startSessionForTests(liveSession('ana'));
    await render(<Perfil />);

    expect(screen.queryByRole('button', { name: 'Cerrar sesión de desarrollo' })).toBeNull();
    expect(screen.queryByText(/Solo desarrollo/)).toBeNull();
  });
});
