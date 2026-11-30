import { invalidateCollection } from '@/data/collection-store';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { getEconomyState, refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { purchaseEvolution } from '@/data/evolution-shop-api';
import {
  buyEvolution,
  getEvolutionShopState,
  refreshEvolutionBalance,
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
    jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 300 });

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

    jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 300 });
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

  describe('reconciliación después de confirmar', () => {
    const progressOf = () => {
      const economy = getEconomyState();
      return economy.mode === 'live' ? economy.progress?.evolucionesObtenidas : undefined;
    };

    it('un replay después de un saldo más reciente no regresa la economía compartida', async () => {
      buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));
      await buyEvolution(cardId, 1);
      const current = { ...shopEconomy, gemas: 800, calculadaEn: '2026-11-29T19:00:00Z' };
      jest.mocked(getEconomy).mockResolvedValue(current);
      await refreshEconomy({ force: true });

      await resumeEvolutionPurchase();

      expect(gems()).toBe(800);
      expect(purchase()).toMatchObject({ status: 'confirmed', replayed: true, balance: 'current' });
    });

    it('la compra confirmada vuelve a leer el progreso real', async () => {
      jest.mocked(getProgress).mockResolvedValue({ ...sampleProgress, evolucionesObtenidas: 1 });
      await refreshEconomy({ force: true });
      jest.mocked(getProgress).mockResolvedValue({ ...sampleProgress, evolucionesObtenidas: 2 });
      buy.mockResolvedValue(confirmed());

      await buyEvolution(cardId, 1);

      expect(progressOf()).toBe(2);
      expect(invalidate).toHaveBeenCalledTimes(1);
    });

    it('una lectura iniciada antes de la compra no pisa el estado posterior', async () => {
      const early = deferred<typeof shopEconomy>();
      jest.mocked(getEconomy).mockReturnValueOnce(early.promise);
      const before = refreshEconomy({ force: true });
      jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 300 });
      jest.mocked(getProgress).mockResolvedValue({ ...sampleProgress, evolucionesObtenidas: 2 });
      buy.mockResolvedValue(confirmed());

      await buyEvolution(cardId, 1);
      early.resolve(shopEconomy);
      await before;

      expect(gems()).toBe(300);
      expect(progressOf()).toBe(2);
    });

    it('si la relectura falla, la compra sigue confirmada y se refresca sin otra compra', async () => {
      buy.mockResolvedValue(confirmed());
      jest.mocked(getEconomy).mockRejectedValueOnce(network());

      await buyEvolution(cardId, 1);
      expect(purchase()).toMatchObject({ status: 'confirmed', balance: 'failed' });

      jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 300 });
      await refreshEvolutionBalance();

      expect(purchase()).toMatchObject({ status: 'confirmed', balance: 'current' });
      expect(gems()).toBe(300);
      expect(buy).toHaveBeenCalledTimes(1);
    });

    it('un cambio de cuenta durante la reconciliación no mezcla datos', async () => {
      const late = deferred<typeof shopEconomy>();
      buy.mockResolvedValue(confirmed());
      jest.mocked(getEconomy).mockReturnValueOnce(late.promise);

      const pending = buyEvolution(cardId, 1);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(purchase()).toMatchObject({ status: 'confirmed', balance: 'refreshing' });
      jest.mocked(getEconomy).mockResolvedValue({ ...shopEconomy, gemas: 900 });
      startSessionForTests(liveSession('beto'));
      await refreshEconomy({ force: true });
      late.resolve({ ...shopEconomy, gemas: 300 });
      await pending;

      expect(purchase()).toEqual({ status: 'idle' });
      expect(gems()).toBe(900);
    });
  });

  describe('Retry-After de un resultado incierto', () => {
    const unavailable = (seconds: number) => new EconomyError('SERVER_UNAVAILABLE', 503, seconds);

    beforeEach(() => {
      jest.useFakeTimers({ now: 1_000_000 });
      resetEvolutionShopForTests();
    });

    it('503 con Retry-After largo: queda incierto y recuperable sin esperar dentro de la compra', async () => {
      buy.mockRejectedValueOnce(unavailable(3600)).mockResolvedValueOnce(confirmed(true));
      let settled = false;

      void buyEvolution(cardId, 1).then(() => (settled = true));
      await jest.advanceTimersByTimeAsync(0);

      expect(settled).toBe(true);
      expect(purchase()).toMatchObject({
        status: 'uncertain',
        intent: { key: 'key-1', cardId, etapa: 1, accountId: 'ana', retryAt: 4_600_000 },
      });
      expect(jest.getTimerCount()).toBe(0);

      await resumeEvolutionPurchase();
      jest.setSystemTime(4_599_999);
      await resumeEvolutionPurchase();
      expect(buy).toHaveBeenCalledTimes(1);

      jest.setSystemTime(4_600_000);
      await resumeEvolutionPurchase();
      expect(sentKeys()).toEqual(['key-1', 'key-1']);
      expect(purchase()).toMatchObject({ status: 'confirmed' });
    });

    it('esperas cortas mantienen los reintentos automáticos acotados', async () => {
      buy.mockRejectedValue(unavailable(2));

      const pending = buyEvolution(cardId, 1);
      await jest.advanceTimersByTimeAsync(1_999);
      expect(buy).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(buy).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(10_000);
      await pending;

      expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
      expect(purchase()).toMatchObject({ status: 'uncertain', intent: { key: 'key-1' } });
    });

    it.each([
      ['un cambio A → B → A', () => {
        startSessionForTests(liveSession('beto'));
        startSessionForTests(liveSession('ana'));
      }],
      ['un cierre de sesión', () => resetSessionForTests()],
    ])('%s durante la espera no deja reintento tardío ni timers', async (_, change) => {
      buy.mockRejectedValueOnce(unavailable(2)).mockResolvedValue(confirmed());

      const pending = buyEvolution(cardId, 1);
      await jest.advanceTimersByTimeAsync(0);
      expect(jest.getTimerCount()).toBe(1);
      change();
      await pending;

      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(buy).toHaveBeenCalledTimes(1);
      expect(purchase()).toEqual({ status: 'idle' });
    });
  });

  it('sin sesión del servidor no envía nada', async () => {
    resetSessionForTests();

    await buyEvolution(cardId, 1);

    expect(buy).not.toHaveBeenCalled();
    expect(purchase()).toEqual({ status: 'idle' });
  });
});
