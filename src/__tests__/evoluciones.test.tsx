import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Cartas from '@/app/(tabs)/cartas';
import { getCollectionCard, listCollectionCards } from '@/data/collection-api';
import { resetCollectionForTests } from '@/data/collection-store';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { purchaseEvolution } from '@/data/evolution-shop-api';
import { resetEvolutionShopForTests } from '@/data/evolution-shop-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred, samplePage } from '@/test-utils/collection';
import { liveSession, sampleProgress } from '@/test-utils/economy';
import { evolvableCard, sampleEvolutionReceipt } from '@/test-utils/evolution-shop';
import { shopEconomy } from '@/test-utils/life-shop';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]) };
});
jest.mock('@/data/collection-api', () => ({
  ...jest.requireActual('@/data/collection-api'),
  listCollectionCards: jest.fn(),
  getCollectionCard: jest.fn(),
}));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/evolution-shop-api', () => ({
  ...jest.requireActual('@/data/evolution-shop-api'),
  purchaseEvolution: jest.fn(),
}));

const buy = jest.mocked(purchaseEvolution);
const detail = jest.mocked(getCollectionCard);
const unlock = { name: 'Desbloquear etapa 1 por 150 gemas' };
const confirm = { name: 'Comprar por 150 gemas' };

async function openEvolvableCard() {
  await render(<Cartas />);
  await act(
    async () =>
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Carta 1, obtenida, etapa 0 de 3' }),
      ),
  );
  await screen.findByRole('button', unlock);
}

describe('Evoluciones en el detalle de la colección', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useRealTimers();
    buy.mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetCollectionForTests();
    resetEconomyForTests();
    resetEvolutionShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(listCollectionCards).mockResolvedValue(samplePage([evolvableCard]));
    detail.mockResolvedValue(evolvableCard);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy({ force: true });
  });

  it('solo la siguiente etapa ofrece compra, y nada se envía sin confirmar', async () => {
    await openEvolvableCard();

    expect(screen.queryByRole('button', { name: /Desbloquear etapa 2/ })).toBeNull();
    await fireEvent.press(screen.getByRole('button', unlock));
    expect(screen.getByText('¿Desbloquear la etapa 1?')).toBeOnTheScreen();
    expect(screen.getByText(/Usarás 150 de tus 450 gemas/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    expect(buy).not.toHaveBeenCalled();
  });

  it('confirmar envía un solo POST aunque se toque dos veces, y relee la carta del servidor', async () => {
    const answer = deferred<{ receipt: typeof sampleEvolutionReceipt; replayed: boolean }>();
    buy.mockReturnValueOnce(answer.promise);
    await openEvolvableCard();

    await fireEvent.press(screen.getByRole('button', unlock));
    await fireEvent.press(screen.getByRole('button', confirm));
    await fireEvent.press(await screen.findByRole('button', { name: 'Enviando compra' }));

    expect(buy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Enviando compra' })).toBeDisabled();

    detail.mockResolvedValue(sampleEvolutionReceipt.carta);
    jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 300 });
    await act(async () => answer.resolve({ receipt: sampleEvolutionReceipt, replayed: false }));

    expect(await screen.findByText('Evolución desbloqueada')).toBeOnTheScreen();
    expect(await screen.findByText(/por 150 gemas\. Ahora tienes 300 gemas/)).toBeOnTheScreen();
    expect(
      await screen.findByRole('button', { name: 'Desbloquear etapa 2 por 300 gemas' }),
    ).toBeOnTheScreen();
  });

  it('timeout: muestra el resultado pendiente y el reintento conserva la clave', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
      .mockResolvedValueOnce({ receipt: sampleEvolutionReceipt, replayed: true });
    await openEvolvableCard();

    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));

    expect(await screen.findByText('Confirmando tu compra')).toBeOnTheScreen();
    expect(screen.queryByText('Evolución desbloqueada')).toBeNull();

    await act(
      async () =>
        await fireEvent.press(screen.getByRole('button', { name: 'Reintentar compra pendiente' })),
    );

    expect(buy.mock.calls.map(([, , , key]) => key)).toEqual(['key-1', 'key-1']);
    expect(await screen.findByText('Evolución desbloqueada')).toBeOnTheScreen();
  });

  it('un replay con relectura fallida no presenta el saldo del comprobante como actual', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
      .mockResolvedValueOnce({ receipt: sampleEvolutionReceipt, replayed: true });
    await openEvolvableCard();
    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));
    await screen.findByText('Confirmando tu compra');

    jest.mocked(getEconomy).mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await act(
      async () =>
        await fireEvent.press(screen.getByRole('button', { name: 'Reintentar compra pendiente' })),
    );

    expect(await screen.findByText(/no pudimos actualizar tu saldo/)).toBeOnTheScreen();
    expect(screen.queryByText(/Ahora tienes/)).toBeNull();

    jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 800 });
    await act(
      async () => await fireEvent.press(screen.getByRole('button', { name: 'Actualizar saldo' })),
    );

    expect(await screen.findByText(/Ahora tienes 800 gemas/)).toBeOnTheScreen();
    expect(buy).toHaveBeenCalledTimes(2);
  });

  it('saldo insuficiente muestra el mensaje del contrato y no acredita nada', async () => {
    buy.mockRejectedValueOnce(new EconomyError('INSUFFICIENT_GEMS', 409));
    await openEvolvableCard();

    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));

    expect(await screen.findByText('Te faltan gemas')).toBeOnTheScreen();
    expect(screen.queryByText('Evolución desbloqueada')).toBeNull();
  });

  it('429: el reintento queda deshabilitado durante el Retry-After', async () => {
    buy.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
    await openEvolvableCard();

    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));

    expect(await screen.findByText('Demasiados intentos seguidos')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Reintentar en \d+ s/ })).toBeDisabled();
  });

  it('503 con Retry-After largo: cuenta regresiva y reintento deshabilitado, sin «Enviando compra»', async () => {
    resetEvolutionShopForTests();
    buy.mockRejectedValueOnce(new EconomyError('SERVER_UNAVAILABLE', 503, 3600));
    await openEvolvableCard();

    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));

    expect(await screen.findByText(/Podrás reintentar en 3600 s/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Reintentar en 3600 s' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Enviando compra' })).toBeNull();
    expect(buy).toHaveBeenCalledTimes(1);
  });

  it('al cambiar de cuenta no queda la compra de la anterior', async () => {
    buy.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await openEvolvableCard();
    await fireEvent.press(screen.getByRole('button', unlock));
    await act(async () => fireEvent.press(screen.getByRole('button', confirm)));
    expect(await screen.findByText('Confirmando tu compra')).toBeOnTheScreen();

    await act(async () => startSessionForTests(liveSession('beto')));

    expect(screen.queryByText('Confirmando tu compra')).toBeNull();
  });
});
