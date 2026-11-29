import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { getEconomyState, refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { getLifePackages, purchaseLives, type LifePackages } from '@/data/life-shop-api';
import {
  buyLives,
  getLifeShopState,
  loadLifePackages,
  resetLifeShopForTests,
  resumePurchase,
} from '@/data/life-shop-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleProgress } from '@/test-utils/economy';
import { samplePackages, sampleReceipt, shopEconomy } from '@/test-utils/life-shop';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/life-shop-api', () => ({
  ...jest.requireActual('@/data/life-shop-api'),
  getLifePackages: jest.fn(),
  purchaseLives: jest.fn(),
}));

const buy = jest.mocked(purchaseLives);
const network = () => new EconomyError('NETWORK_ERROR');
const confirmed = (replayed = false) => ({ receipt: sampleReceipt, replayed });
const purchase = () => getLifeShopState().purchase;
const sentKeys = () => buy.mock.calls.map(([, , key]) => key);

describe('Intención de compra de vidas', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    buy.mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetEconomyForTests();
    resetLifeShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getLifePackages).mockResolvedValue(samplePackages);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy({ force: true });
  });

  it('un doble toque se une a la misma solicitud: una sola clave y un solo POST', async () => {
    buy.mockResolvedValue(confirmed());

    await Promise.all([buyLives('VIDA_1'), buyLives('VIDA_1')]);

    expect(buy).toHaveBeenCalledTimes(1);
    expect(buy).toHaveBeenCalledWith('token-ana', 'VIDA_1', 'key-1');
    expect(purchase()).toMatchObject({ status: 'confirmed', receipt: sampleReceipt });
  });

  it('timeout y reintento reutilizan la clave; el replay devuelve el recibo original', async () => {
    buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));

    await buyLives('VIDA_1');
    expect(purchase()).toMatchObject({ status: 'uncertain', intent: { key: 'key-1' } });

    await resumePurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(purchase()).toMatchObject({ status: 'confirmed', replayed: true });
  });

  it('mientras la compra es incierta, otro toque la retoma con su clave y su paquete', async () => {
    buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));

    await buyLives('VIDA_1');
    await buyLives('VIDAS_3');

    expect(buy.mock.calls.map(([, pack, key]) => [pack, key])).toEqual([
      ['VIDA_1', 'key-1'],
      ['VIDA_1', 'key-1'],
    ]);
  });

  it('reintenta solo un resultado incierto con la misma clave antes de pedir otro toque', async () => {
    resetLifeShopForTests({ retryDelaysMs: [0, 0] });
    buy
      .mockRejectedValueOnce(network())
      .mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500))
      .mockResolvedValueOnce(confirmed(true));

    await buyLives('VIDA_1');

    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
    expect(purchase()).toMatchObject({ status: 'confirmed', replayed: true });
  });

  it('REQUEST_IN_PROGRESS espera Retry-After y repite con la misma clave', async () => {
    jest.useFakeTimers();
    resetLifeShopForTests({ retryDelaysMs: [0] });
    buy
      .mockRejectedValueOnce(new EconomyError('REQUEST_IN_PROGRESS', 409, 1))
      .mockResolvedValueOnce(confirmed(true));

    const pending = buyLives('VIDA_1');
    await jest.advanceTimersByTimeAsync(999);
    expect(buy).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await pending;
    jest.useRealTimers();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(purchase().status).toBe('confirmed');
  });

  it('nunca declara un fallo definitivo con un resultado incierto', async () => {
    buy.mockRejectedValue(new EconomyError('INTERNAL_ERROR', 500));

    await buyLives('VIDA_1');
    await resumePurchase();

    expect(purchase().status).toBe('uncertain');
    expect(sentKeys()).toEqual(['key-1', 'key-1']);
  });

  it('429 deja la intención en espera y el reintento, al vencer Retry-After, usa la misma clave', async () => {
    jest.useFakeTimers({ now: 10_000 });
    try {
      buy
        .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30))
        .mockResolvedValueOnce(confirmed());

      await buyLives('VIDA_1');
      expect(purchase()).toMatchObject({
        status: 'waiting',
        intent: { key: 'key-1', retryAt: 40_000 },
      });
      await resumePurchase();
      expect(buy).toHaveBeenCalledTimes(1);

      jest.setSystemTime(40_000);
      await resumePurchase();

      expect(sentKeys()).toEqual(['key-1', 'key-1']);
      expect(purchase().status).toBe('confirmed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('un rechazo definitivo cierra la intención: la siguiente compra lleva otra clave', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('INSUFFICIENT_GEMS', 409))
      .mockResolvedValueOnce(confirmed());

    await buyLives('VIDAS_3');
    expect(purchase()).toMatchObject({ status: 'rejected', packageId: 'VIDAS_3' });
    await buyLives('VIDA_1');

    expect(sentKeys()).toEqual(['key-1', 'key-2']);
  });

  it('se recupera tras una interrupción: la intención sigue y se resuelve con su clave', async () => {
    buy.mockRejectedValueOnce(network());
    await buyLives('VIDA_1');

    // The shop unmounts and the network comes back; the module keeps the intent.
    buy.mockResolvedValueOnce(confirmed(true));
    await resumePurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(purchase().status).toBe('confirmed');
  });

  it('la intención guarda solo clave, paquete y cuenta, sin tokens', async () => {
    buy.mockRejectedValueOnce(network());
    await buyLives('VIDA_1');

    const state = purchase();
    expect(state.status === 'uncertain' && state.intent).toEqual({
      key: 'key-1',
      packageId: 'VIDA_1',
      accountId: 'ana',
    });
    expect(JSON.stringify(getLifeShopState())).not.toContain('token-ana');
  });

  it('cambiar de cuenta descarta la intención y los paquetes de la anterior', async () => {
    buy.mockRejectedValueOnce(network());
    await loadLifePackages();
    await buyLives('VIDA_1');

    startSessionForTests(liveSession('beto'));

    expect(getLifeShopState()).toEqual({
      packages: { status: 'idle', packages: null, error: null },
      purchase: { status: 'idle' },
    });
    buy.mockResolvedValueOnce(confirmed());
    await resumePurchase();
    expect(buy).toHaveBeenCalledTimes(1);
  });

  it('una respuesta que llega después del cambio de cuenta se descarta', async () => {
    let resolve: (value: ReturnType<typeof confirmed>) => void = () => undefined;
    buy.mockReturnValueOnce(new Promise((done) => (resolve = done)));

    const pending = buyLives('VIDA_1');
    startSessionForTests(liveSession('beto'));
    resolve(confirmed());
    await pending;

    expect(purchase().status).toBe('idle');
    const economy = getEconomyState();
    expect(economy.mode === 'live' && economy.economy).toBeNull();
  });

  it('el saldo compartido solo cambia con la economía confirmada del recibo', async () => {
    // After the purchase the server answers the packages with the new economy.
    jest
      .mocked(getLifePackages)
      .mockResolvedValue({ ...samplePackages, economia: sampleReceipt.economia });
    let resolve: (value: ReturnType<typeof confirmed>) => void = () => undefined;
    buy.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const gems = () => {
      const state = getEconomyState();
      return state.mode === 'live' ? state.economy?.gemas : undefined;
    };

    const pending = buyLives('VIDA_1');
    expect(purchase().status).toBe('submitting');
    expect(gems()).toBe(450);

    resolve(confirmed());
    await pending;
    expect(gems()).toBe(350);
  });

  it('un resultado incierto no toca el saldo; un rechazo lo vuelve a pedir al servidor', async () => {
    buy.mockRejectedValueOnce(network());
    await buyLives('VIDA_1');
    const state = getEconomyState();
    expect(state.mode === 'live' && state.economy?.gemas).toBe(450);
    expect(getEconomy).toHaveBeenCalledTimes(1);

    buy.mockRejectedValueOnce(new EconomyError('ACCOUNT_RESTRICTED', 403));
    resetLifeShopForTests({ retryDelaysMs: [] });
    await buyLives('VIDA_1');

    expect(getEconomy).toHaveBeenCalledTimes(2);
  });

  it('una consulta de economía en vuelo no pisa el saldo del recibo confirmado', async () => {
    jest
      .mocked(getLifePackages)
      .mockResolvedValue({ ...samplePackages, economia: sampleReceipt.economia });
    let answer: (value: typeof shopEconomy) => void = () => undefined;
    jest.mocked(getEconomy).mockReturnValueOnce(new Promise((done) => (answer = done)));
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    const stale = refreshEconomy({ force: true });
    jest.spyOn(Date, 'now').mockReturnValue(2000);
    buy.mockResolvedValueOnce(confirmed());

    await buyLives('VIDA_1');
    answer(shopEconomy);
    await stale;

    const state = getEconomyState();
    expect(state.mode === 'live' && state.economy?.gemas).toBe(350);
    jest.restoreAllMocks();
  });

  it('los paquetes actualizan la economía compartida con la del servidor', async () => {
    jest
      .mocked(getLifePackages)
      .mockResolvedValueOnce({ ...samplePackages, economia: { ...shopEconomy, gemas: 999 } });

    await loadLifePackages();

    const state = getEconomyState();
    expect(state.mode === 'live' && state.economy?.gemas).toBe(999);
    expect(getLifeShopState().packages.packages).toEqual(samplePackages.paquetes);
  });
});

describe('Espera de Retry-After antes de reintentar la compra', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    buy.mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetEconomyForTests();
    resetLifeShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getLifePackages).mockResolvedValue(samplePackages);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy({ force: true });
    jest.useFakeTimers({ now: 100_000 });
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    ['RATE_LIMITED', 429, 'waiting'],
    ['REQUEST_IN_PROGRESS', 409, 'uncertain'],
    ['SERVER_UNAVAILABLE', 503, 'uncertain'],
  ])(
    '%s: ningún POST antes del plazo y exactamente uno al vencer, con la misma clave',
    async (code, status, expected) => {
      buy.mockRejectedValueOnce(new EconomyError(code, status, 30)).mockResolvedValue(confirmed());

      await buyLives('VIDA_1');
      expect(purchase()).toMatchObject({
        status: expected,
        intent: { key: 'key-1', packageId: 'VIDA_1', retryAt: 130_000 },
      });

      // Every entry point: retry button, coming back to the shop, a tap on another package.
      await jest.advanceTimersByTimeAsync(29_999);
      await Promise.all([resumePurchase(), resumePurchase(), buyLives('VIDAS_3')]);
      expect(buy).toHaveBeenCalledTimes(1);
      expect(purchase()).toMatchObject({ status: expected, intent: { key: 'key-1' } });

      await jest.advanceTimersByTimeAsync(1);
      await Promise.all([resumePurchase(), buyLives('VIDA_1'), resumePurchase()]);

      expect(buy.mock.calls.map(([, pack, key]) => [pack, key])).toEqual([
        ['VIDA_1', 'key-1'],
        ['VIDA_1', 'key-1'],
      ]);
      expect(purchase().status).toBe('confirmed');
    },
  );

  it('una nueva negativa con Retry-After vuelve a fijar el plazo sin cambiar la clave', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 10))
      .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 20))
      .mockResolvedValueOnce(confirmed());

    await buyLives('VIDA_1');
    await jest.advanceTimersByTimeAsync(10_000);
    await resumePurchase();
    expect(purchase()).toMatchObject({ intent: { key: 'key-1', retryAt: 130_000 } });

    await jest.advanceTimersByTimeAsync(19_999);
    await resumePurchase();
    expect(buy).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(1);
    await resumePurchase();
    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
  });

  it('sin Retry-After el reintento manual no espera', async () => {
    buy.mockRejectedValueOnce(network()).mockResolvedValueOnce(confirmed(true));

    await buyLives('VIDA_1');
    await resumePurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. Not a timed wait. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/** What the server answers once VIDA_1 was charged: 3 lives, so VIDAS_3 is over the cap. */
const afterPurchase: LifePackages = {
  paquetes: samplePackages.paquetes.map((item) =>
    item.id === 'VIDAS_3' ? { ...item, disponible: false, motivosBloqueo: ['LIMITE_VIDAS'] } : item,
  ),
  economia: sampleReceipt.economia,
};

describe('Economía confirmada ante respuestas atrasadas', () => {
  const gems = () => {
    const state = getEconomyState();
    return state.mode === 'live' ? state.economy?.gemas : undefined;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    buy.mockReset();
    jest.mocked(getLifePackages).mockReset();
    jest.mocked(getEconomy).mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetEconomyForTests();
    resetLifeShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getLifePackages).mockResolvedValue(samplePackages);
    startSessionForTests(liveSession('ana'));
    await refreshEconomy({ force: true });
    await loadLifePackages();
  });

  afterEach(() => jest.restoreAllMocks());

  it('una consulta de paquetes anterior a la compra no restaura el saldo', async () => {
    const stale = deferred<LifePackages>();
    const fresh = deferred<LifePackages>();
    jest
      .mocked(getLifePackages)
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(fresh.promise);
    buy.mockResolvedValueOnce(confirmed());

    const staleLoad = loadLifePackages();
    await buyLives('VIDA_1');
    expect(gems()).toBe(350);
    // The receipt forces a new query instead of joining the old one.
    expect(getLifePackages).toHaveBeenCalledTimes(3);

    stale.resolve(samplePackages);
    await staleLoad;
    expect(gems()).toBe(350);

    fresh.resolve(afterPurchase);
    await settle();
    expect(gems()).toBe(350);
    expect(getLifeShopState().packages).toEqual({
      status: 'ready',
      packages: afterPurchase.paquetes,
      error: null,
    });
  });

  it('la disponibilidad anterior a la compra no reemplaza la posterior', async () => {
    const stale = deferred<LifePackages>();
    jest
      .mocked(getLifePackages)
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(afterPurchase);
    buy.mockResolvedValueOnce(confirmed());

    const staleLoad = loadLifePackages();
    await buyLives('VIDA_1');
    await settle();
    expect(getLifeShopState().packages.packages).toEqual(afterPurchase.paquetes);

    stale.resolve(samplePackages);
    await staleLoad;

    expect(getLifeShopState().packages).toMatchObject({
      status: 'ready',
      packages: afterPurchase.paquetes,
    });
    expect(gems()).toBe(350);
  });

  it('una consulta de economía que falla tarde avisa sin volver al saldo anterior', async () => {
    const stale = deferred<typeof shopEconomy>();
    jest.mocked(getEconomy).mockReturnValueOnce(stale.promise);
    jest.mocked(getLifePackages).mockResolvedValue(afterPurchase);
    buy.mockResolvedValueOnce(confirmed());

    const staleRefresh = refreshEconomy({ force: true });
    await buyLives('VIDA_1');
    await settle();
    expect(gems()).toBe(350);

    stale.reject(network());
    await staleRefresh;

    const state = getEconomyState();
    expect(state).toMatchObject({ mode: 'live', status: 'error', economy: { gemas: 350 } });
    expect(state.mode === 'live' && state.progress).toEqual(sampleProgress);
    expect(state.mode === 'live' && state.error?.code).toBe('NETWORK_ERROR');
  });

  it('una consulta y una confirmación en el mismo milisegundo conservan el recibo', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(5000);
    const stale = deferred<typeof shopEconomy>();
    jest.mocked(getEconomy).mockReturnValueOnce(stale.promise);
    const freshPackages = deferred<LifePackages>();
    jest.mocked(getLifePackages).mockReturnValueOnce(freshPackages.promise);
    buy.mockResolvedValueOnce(confirmed());

    const staleRefresh = refreshEconomy({ force: true });
    await buyLives('VIDA_1');
    stale.resolve(shopEconomy);
    await staleRefresh;

    expect(gems()).toBe(350);
    expect(getEconomyState()).toMatchObject({ status: 'ready', progress: sampleProgress });
  });

  it('una consulta de paquetes no pisa una economía aplicada después de que empezó', async () => {
    const stale = deferred<LifePackages>();
    jest.mocked(getLifePackages).mockReturnValueOnce(stale.promise);
    jest.mocked(getEconomy).mockResolvedValueOnce({ ...shopEconomy, gemas: 600 });

    const staleLoad = loadLifePackages();
    await refreshEconomy({ force: true });
    stale.resolve(samplePackages);
    await staleLoad;

    expect(gems()).toBe(600);
    expect(getLifeShopState().packages.packages).toEqual(samplePackages.paquetes);
  });

  it('una consulta sin compra intermedia sí actualiza el saldo', async () => {
    const answer = deferred<typeof shopEconomy>();
    jest.mocked(getEconomy).mockReturnValueOnce(answer.promise);

    const refresh = refreshEconomy({ force: true });
    answer.resolve({ ...shopEconomy, gemas: 600 });
    await refresh;

    expect(gems()).toBe(600);
  });

  it('A → B → A descarta la compra y los paquetes que pidió la primera sesión de A', async () => {
    const stalePurchase = deferred<ReturnType<typeof confirmed>>();
    const stalePackages = deferred<LifePackages>();
    buy.mockReturnValueOnce(stalePurchase.promise);
    jest.mocked(getLifePackages).mockReturnValueOnce(stalePackages.promise);

    const pendingLoad = loadLifePackages();
    const pendingBuy = buyLives('VIDA_1');
    startSessionForTests(liveSession('beto'));
    startSessionForTests(liveSession('ana'));
    stalePurchase.resolve(confirmed());
    stalePackages.resolve({ ...samplePackages, economia: { ...shopEconomy, gemas: 999 } });
    await Promise.all([pendingBuy, pendingLoad]);

    expect(getLifeShopState()).toEqual({
      packages: { status: 'idle', packages: null, error: null },
      purchase: { status: 'idle' },
    });
    expect(getEconomyState()).toMatchObject({ mode: 'live', status: 'idle', economy: null });
  });
});
