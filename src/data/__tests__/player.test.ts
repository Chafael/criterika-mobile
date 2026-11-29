import { renderHook } from '@testing-library/react-native';

import { usePlayerStats } from '@/data/player';
import { mockPlayerStats } from '@/mocks/player';
import * as session from '@/data/session';

describe('usePlayerStats', () => {
  it('entrega los datos de prueba del jugador mientras no hay API', async () => {
    const { result } = await renderHook(() => usePlayerStats());

    expect(result.current).toEqual(mockPlayerStats);
  });

  it('no atribuye contadores de demostración a una sesión real', async () => {
    const spy = jest.spyOn(session, 'useSession').mockReturnValue({
      email: 'ada@example.test',
      firstName: 'Ada',
      backend: {
        accessToken: 'access',
        refreshToken: 'refresh',
        accessExpiresIn: 900,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        sessionId: 'id',
        tokenType: 'Bearer',
        usuario: { id: 'u', nombre: 'Ada', correo: 'ada@example.test' },
      },
    });
    try {
      const { result } = await renderHook(() => usePlayerStats());
      expect(result.current).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});
