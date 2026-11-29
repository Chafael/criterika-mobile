import { act, renderHook } from '@testing-library/react-native';

import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { usePlayerStats } from '@/data/player';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { mockPlayerStats } from '@/mocks/player';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';

jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));

describe('usePlayerStats', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSessionForTests();
    resetEconomyForTests();
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
  });

  it('sin API entrega los datos de prueba marcados como demo', async () => {
    const { result } = await renderHook(() => usePlayerStats());

    expect(result.current).toEqual({ ...mockPlayerStats, demo: true });
  });

  it('con sesión real usa el origen compartido: vidas disponibles, gemas y racha', async () => {
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    startSessionForTests(liveSession('ana'));
    const { result } = await renderHook(() => usePlayerStats());

    await act(() => refreshEconomy());

    expect(result.current).toEqual({ lives: 4, gems: 450, streakDays: 3, demo: false });
  });

  it('con sesión real y error no usa datos de demostración', async () => {
    jest.mocked(getEconomy).mockRejectedValue(new EconomyError('NETWORK_ERROR'));
    startSessionForTests(liveSession('ana'));
    const { result } = await renderHook(() => usePlayerStats());

    await act(() => refreshEconomy());

    expect(result.current).toEqual({ lives: null, gems: null, streakDays: null, demo: false });
  });
});
