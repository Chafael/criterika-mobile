import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { getEconomyState, refreshEconomy, resetEconomyForTests } from '@/data/economy-store';
import { getLifePackages, purchaseLives } from '@/data/life-shop-api';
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
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${++mockKeys}` }));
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

  it('429 deja la intención en espera y el reintento usa la misma clave', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30))
      .mockResolvedValueOnce(confirmed());

    await buyLives('VIDA_1');
    expect(purchase()).toMatchObject({ status: 'waiting', intent: { key: 'key-1' } });
    await resumePurchase();

    expect(sentKeys()).toEqual(['key-1', 'key-1']);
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
