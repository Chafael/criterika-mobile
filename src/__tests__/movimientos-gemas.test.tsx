import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Movimientos from '@/app/movimientos';
import { EconomyError, getGemMovements } from '@/data/economy-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleMovement } from '@/test-utils/economy';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), canGoBack: () => true } }));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getGemMovements: jest.fn(),
}));

const movementsOf = getGemMovements as jest.MockedFunction<typeof getGemMovements>;

describe('Movimientos de gemas', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
  });

  it('pagina por cursor y agrega la siguiente página', async () => {
    movementsOf
      .mockResolvedValueOnce({
        items: [sampleMovement(1), sampleMovement(2, -100)],
        nextCursor: 'c2',
      })
      .mockResolvedValueOnce({ items: [sampleMovement(3)], nextCursor: null });
    await render(<Movimientos />);

    expect(await screen.findByText('Movimiento 1')).toBeOnTheScreen();
    expect(screen.getByLabelText('Compra de vidas: −100 gemas, saldo 450')).toBeOnTheScreen();
    expect(movementsOf).toHaveBeenLastCalledWith('token-ana', { limit: 20 });

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cargar más movimientos' }));
    });

    expect(await screen.findByText('Movimiento 3')).toBeOnTheScreen();
    expect(screen.getByText('Movimiento 1')).toBeOnTheScreen();
    expect(movementsOf).toHaveBeenLastCalledWith('token-ana', { cursor: 'c2', limit: 20 });
    expect(screen.queryByRole('button', { name: 'Cargar más movimientos' })).toBeNull();
  });

  it('muestra el estado vacío', async () => {
    movementsOf.mockResolvedValue({ items: [], nextCursor: null });
    await render(<Movimientos />);

    expect(await screen.findByText('Aún no tienes movimientos de gemas.')).toBeOnTheScreen();
  });

  it('muestra la carga de la primera página', async () => {
    movementsOf.mockReturnValue(new Promise(() => undefined));
    await render(<Movimientos />);

    expect(screen.getByLabelText('Cargando movimientos')).toBeOnTheScreen();
  });

  it('un error en la primera página se reintenta', async () => {
    movementsOf
      .mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500))
      .mockResolvedValueOnce({ items: [sampleMovement(1)], nextCursor: null });
    await render(<Movimientos />);

    expect(
      await screen.findByText('No pudimos cargar tus datos. Intenta de nuevo.'),
    ).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    });

    expect(await screen.findByText('Movimiento 1')).toBeOnTheScreen();
  });

  it('un error en la siguiente página conserva la lista y reintenta el mismo cursor', async () => {
    movementsOf
      .mockResolvedValueOnce({ items: [sampleMovement(1)], nextCursor: 'c2' })
      .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
      .mockResolvedValueOnce({ items: [sampleMovement(2)], nextCursor: null });
    await render(<Movimientos />);
    await screen.findByText('Movimiento 1');

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cargar más movimientos' }));
    });
    expect(screen.getByText('Movimiento 1')).toBeOnTheScreen();
    expect(
      screen.getByText('No hay conexión con el servidor. Revisa tu red e intenta de nuevo.'),
    ).toBeOnTheScreen();

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    });
    expect(await screen.findByText('Movimiento 2')).toBeOnTheScreen();
    expect(movementsOf).toHaveBeenLastCalledWith('token-ana', { cursor: 'c2', limit: 20 });
  });

  it('un cursor inválido vuelve a cargar desde el inicio', async () => {
    movementsOf
      .mockResolvedValueOnce({ items: [sampleMovement(1)], nextCursor: 'viejo' })
      .mockRejectedValueOnce(new EconomyError('INVALID_CURSOR', 400))
      .mockResolvedValueOnce({ items: [sampleMovement(9)], nextCursor: null });
    await render(<Movimientos />);
    await screen.findByText('Movimiento 1');

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Cargar más movimientos' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Volver a cargar' }));
    });

    expect(await screen.findByText('Movimiento 9')).toBeOnTheScreen();
    expect(screen.queryByText('Movimiento 1')).toBeNull();
    expect(movementsOf).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
  });

  it('en modo demo no inventa movimientos', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await render(<Movimientos />);

    expect(screen.getByText('Modo demostración')).toBeOnTheScreen();
    expect(movementsOf).not.toHaveBeenCalled();
  });
});
