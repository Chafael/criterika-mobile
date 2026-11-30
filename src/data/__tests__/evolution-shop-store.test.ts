import { invalidateCollection } from '@/data/collection-store';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { getEconomyState, refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { purchaseEvolution } from '@/data/evolution-shop-api';
import {
  buyEvolution,
  getEvolutionShopState,
  resetEvolutionShopForTests,
  resumeEvolutionPurchase,
} from '@/data/evolution-shop-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/collection';
import { liveSession, sampleProgress } from '@/test-utils/economy';
import { evolvableCard, sampleEvolutionReceipt } from '@/test-utils/evolution-shop';
import { shopEconomy } from '@/test-utils/life-shop';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/evolution-shop-api', () => ({
  ...jest.requireActual('@/data/evolution-shop-api'),
  purchaseEvolution: jest.fn(),
}));
jest.mock('@/data/collection-store', () => ({
  ...jest.requireActual('@/data/collection-store'),
  invalidateCollection: jest.fn(() => Promise.resolve()),
}));

const buy = jest.mocked(purchaseEvolution);
const invalidate = jest.mocked(invalidateCollection);
const network = () => new EconomyError('NETWORK_ERROR');
const confirmed = (replayed = false) => ({ receipt: sampleEvolutionReceipt, replayed });
const purchase = () => getEvolutionShopState().purchase;
const sentKeys = () => buy.mock.calls.map(([, , , key]) => key);
const gems = () => {
  const economy = getEconomyState();
  return economy.mode === 'live' ? economy.economy?.gemas : undefined;
};
const cardId = evolvableCard.id;

describe('Compra de evoluciones', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useRealTimers();
    buy.mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetEconomyForTests();
    resetEvolutionShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy({ force: true });
  });

  it('un doble toque se une a la misma solicitud: una clave, un POST y la economía confirmada', async () => {
    buy.mockResolvedValue(confirmed());

    await Promise.all([buyEvolution(cardId, 1), buyEvolution(cardId, 1)]);

    expect(buy).toHaveBeenCalledTimes(1);
    expect(buy).toHaveBeenCalledWith('token-ana', cardId, 1, 'key-1');
    expect(purchase()).toMatchObject({ status: 'confirmed', receipt: sampleEvolutionReceipt });
    expect(gems()).toBe(300);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('timeout: no descuenta gemas, y el reintento usa la misma clave hasta el replay', async () => {
    buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));

    await buyEvolution(cardId, 1);
    expect(purchase()).toMatchObject({ status: 'uncertain', intent: { key: 'key-1' } });
    expect(gems()).toBe(450);
    expect(invalidate).not.toHaveBeenCalled();

    await resumeEvolutionPurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(purchase()).toMatchObject({ status: 'confirmed', replayed: true });
    expect(gems()).toBe(300);
  });

  it('los reintentos automáticos de un resultado incierto conservan la clave', async () => {
    resetEvolutionShopForTests({ retryDelaysMs: [0, 0] });
    buy
      .mockRejectedValueOnce(network())
      .mockRejectedValueOnce(new EconomyError('REQUEST_IN_PROGRESS', 409))
      .mockResolvedValueOnce(confirmed(true));

    await buyEvolution(cardId, 1);

    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
    expect(purchase()).toMatchObject({ status: 'confirmed' });
  });

  it('con una intención abierta, otra etapa u otra carta retoma la pendiente', async () => {
    buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));

    await buyEvolution(cardId, 1);
    await buyEvolution('c0000000-0000-4000-8000-000000000002', 2);

    expect(buy.mock.calls.map(([, card, stage, key]) => [card, stage, key])).toEqual([
      [cardId, 1, 'key-1'],
      [cardId, 1, 'key-1'],
    ]);
  });

  it('429: espera el Retry-After y después envía la misma clave', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    buy
      .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 5))
      .mockResolvedValueOnce(confirmed(true));

    await buyEvolution(cardId, 1);
    expect(purchase()).toMatchObject({ status: 'waiting', intent: { retryAt: 1_005_000 } });

    await resumeEvolutionPurchase();
    expect(buy).toHaveBeenCalledTimes(1);

    jest.setSystemTime(1_005_000);
    await resumeEvolutionPurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(purchase()).toMatchObject({ status: 'confirmed' });
  });

  it('sesión vencida: conserva la intención y su clave', async () => {
    buy.mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401));

    await buyEvolution(cardId, 1);

    expect(purchase()).toMatchObject({ status: 'waiting', intent: { key: 'key-1' } });
  });

  it.each(['INSUFFICIENT_GEMS', 'EVOLUTION_ALREADY_OWNED', 'STATE_CONFLICT', 'ACCOUNT_RESTRICTED'])(
    '%s cierra la intención, relee al servidor y la siguiente compra usa otra clave',
    async (code) => {
      buy.mockRejectedValueOnce(new EconomyError(code, 409)).mockResolvedValueOnce(confirmed());

      await buyEvolution(cardId, 1);

      expect(purchase()).toMatchObject({ status: 'rejected', error: { code } });
      expect(gems()).toBe(450);
      expect(invalidate).toHaveBeenCalledTimes(1);

      await buyEvolution(cardId, 1);
      expect(sentKeys()).toEqual(['key-1', 'key-2']);
    },
  );

  it('una respuesta tardía de A no llega al estado ni a la economía de B', async () => {
    const late = deferred<ReturnType<typeof confirmed>>();
    buy.mockReturnValueOnce(late.promise);

    const pending = buyEvolution(cardId, 1);
    jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 900 });
    startSessionForTests(liveSession('beto'));
    await refreshEconomy({ force: true });
    late.resolve(confirmed());
    await pending;

    expect(purchase()).toEqual({ status: 'idle' });
    expect(gems()).toBe(900);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('sin sesión del servidor no envía nada', async () => {
    resetSessionForTests();

    await buyEvolution(cardId, 1);

    expect(buy).not.toHaveBeenCalled();
    expect(purchase()).toEqual({ status: 'idle' });
  });
});
