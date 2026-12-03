import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import Tienda from '@/app/(tabs)/tienda';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { getLifePackages, purchaseLives } from '@/data/life-shop-api';
import { resetLifeShopForTests } from '@/data/life-shop-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleProgress } from '@/test-utils/economy';
import { samplePackages, sampleReceipt, shopEconomy } from '@/test-utils/life-shop';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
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
jest.mock('@/data/life-shop-api', () => ({
  ...jest.requireActual('@/data/life-shop-api'),
  getLifePackages: jest.fn(),
  purchaseLives: jest.fn(),
}));

const buy = jest.mocked(purchaseLives);
const confirmed = (replayed = false) => ({ receipt: sampleReceipt, replayed });
const select = (name: string) => screen.getByRole('button', { name: `Seleccionar ${name}` });

async function openShop() {
  startSessionForTests(liveSession('ana'));
  await render(<Tienda />);
  await screen.findByLabelText('Saldo: 450 gemas, 2 de 5 vidas');
  await screen.findByText('1 Vida');
}

async function confirmPurchase(name = '1 vida por 100 gemas', price = 100) {
  const user = userEvent.setup();
  await user.press(select(name));
  await user.press(screen.getByRole('button', { name: `Comprar por ${price} gemas` }));
  return user;
}

describe('Tienda de vidas', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const mock of [buy, getLifePackages, getEconomy, getProgress])
      jest.mocked(mock).mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetEconomyForTests();
    resetLifeShopForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(shopEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getLifePackages).mockResolvedValue(samplePackages);
  });

  it('muestra los paquetes del servidor con su disponibilidad y motivo de bloqueo', async () => {
    await openShop();

    expect(screen.getByRole('header', { name: 'Tienda Ética' })).toBeOnTheScreen();
    expect(getLifePackages).toHaveBeenCalledWith('token-ana');
    expect(select('1 vida por 100 gemas')).toBeEnabled();
    expect(select('3 vidas por 150 gemas')).toBeEnabled();
    const blocked = select('5 vidas por 250 gemas');
    expect(blocked).toBeDisabled();
    expect(blocked.props.accessibilityHint).toBe('No disponible: Superarías el máximo de 5 vidas.');
    expect(screen.getByText('Superarías el máximo de 5 vidas')).toHaveStyle({ color: '#331207' });
    expect(screen.getByLabelText('Precio: 250 gemas')).toBeOnTheScreen();
  });

  it('confirma, deshabilita mientras compra y muestra la economía del recibo', async () => {
    let resolve: (value: ReturnType<typeof confirmed>) => void = () => undefined;
    buy.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await openShop();
    // After the purchase the server answers the packages with the new economy.
    jest
      .mocked(getLifePackages)
      .mockResolvedValue({ ...samplePackages, economia: sampleReceipt.economia });
    const user = userEvent.setup();

    await user.press(select('1 vida por 100 gemas'));
    expect(screen.getByText('¿Comprar 1 vida?')).toBeOnTheScreen();
    expect(
      screen.getByText('Usarás 100 de tus 450 gemas y te quedarán 350. Tendrás 3 de 5 vidas.'),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Comprar por 100 gemas' }));

    // In flight: every package waits and the balance is still the server's.
    expect(screen.getByRole('button', { name: 'Comprando 1 vida por 100 gemas' })).toBeDisabled();
    expect(select('3 vidas por 150 gemas')).toBeDisabled();
    expect(screen.getByLabelText('Saldo: 450 gemas, 2 de 5 vidas')).toBeOnTheScreen();
    expect(buy).toHaveBeenCalledWith('token-ana', 'VIDA_1', 'key-1');

    await act(async () => resolve(confirmed()));

    expect(await screen.findByText('Compra confirmada')).toBeOnTheScreen();
    expect(
      screen.getByText('Sumaste 1 vida. Ahora tienes 3 de 5 vidas y 350 gemas.'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Saldo: 350 gemas, 3 de 5 vidas')).toBeOnTheScreen();
  });

  it('un resultado incierto no se declara fallido y se resuelve con el replay', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
      .mockResolvedValueOnce(confirmed(true));
    await openShop();
    const user = await confirmPurchase();

    expect(await screen.findByText('Confirmando tu compra')).toBeOnTheScreen();
    expect(screen.queryByText(/No pudimos/)).toBeNull();
    expect(screen.getByLabelText('Saldo: 450 gemas, 2 de 5 vidas')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Consultar de nuevo' }));

    expect(await screen.findByText('Compra confirmada')).toBeOnTheScreen();
    expect(buy.mock.calls.map(([, , key]) => key)).toEqual(['key-1', 'key-1']);
  });

  it('al cerrar el aviso, la compra pendiente sigue visible y bloquea otros paquetes', async () => {
    buy.mockRejectedValue(new EconomyError('INTERNAL_ERROR', 500));
    await openShop();
    const user = await confirmPurchase();
    await screen.findByText('Confirmando tu compra');

    await user.press(screen.getByRole('button', { name: 'Cerrar' }));

    expect(screen.getByText('Confirmando tu compra')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Consultar de nuevo' })).toBeEnabled();
    expect(select('3 vidas por 150 gemas')).toBeDisabled();
  });

  it('se recupera tras una interrupción: al volver a la tienda reintenta con la misma clave', async () => {
    buy.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await openShop();
    await confirmPurchase();
    await screen.findByText('Confirmando tu compra');
    await screen.unmount();

    buy.mockResolvedValueOnce(confirmed(true));
    await render(<Tienda />);

    expect(await screen.findByText('Compra confirmada')).toBeOnTheScreen();
    expect(buy.mock.calls.map(([, , key]) => key)).toEqual(['key-1', 'key-1']);
  });

  it.each([
    ['INSUFFICIENT_GEMS', 409, 'Te faltan gemas'],
    ['ACCOUNT_RESTRICTED', 403, 'Tu cuenta no puede comprar'],
    ['ACCEPTANCE_REQUIRED', 403, 'Acepta los documentos vigentes'],
    ['IDEMPOTENCY_KEY_REUSED', 409, 'No pudimos procesar la compra'],
    ['STATE_CONFLICT', 409, 'No pudimos confirmar la compra'],
  ])('%s muestra su mensaje y no cambia el saldo', async (code, status, title) => {
    buy.mockRejectedValueOnce(new EconomyError(code, status));
    await openShop();
    await confirmPurchase();

    expect(await screen.findByText(title)).toBeOnTheScreen();
    expect(screen.getByLabelText('Saldo: 450 gemas, 2 de 5 vidas')).toBeOnTheScreen();
    await waitFor(() => expect(getEconomy).toHaveBeenCalledTimes(2));
  });

  it('con gemas insuficientes ofrece ir a los niveles', async () => {
    buy.mockRejectedValueOnce(new EconomyError('INSUFFICIENT_GEMS', 409));
    await openShop();
    const user = await confirmPurchase();

    await user.press(await screen.findByRole('button', { name: 'Ir a los niveles' }));

    expect(router.push).toHaveBeenCalledWith('/');
    expect(screen.queryByText('Te faltan gemas')).toBeNull();
  });

  it('LIFE_CAP_EXCEEDED se avisa con el banner del máximo', async () => {
    buy.mockRejectedValueOnce(new EconomyError('LIFE_CAP_EXCEEDED', 409));
    await openShop();
    await confirmPurchase('3 vidas por 150 gemas', 150);

    expect(
      await screen.findByText('Tu vida reservada también cuenta. Elige un paquete más pequeño.'),
    ).toBeOnTheScreen();
    // The banner title plus the disabled VIDAS_5 button.
    expect(screen.getAllByText('Superarías el máximo de 5 vidas')).toHaveLength(2);
  });

  it('AUTHENTICATION_REQUIRED deja la compra en espera con reintento', async () => {
    buy
      .mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401))
      .mockResolvedValueOnce(confirmed());
    await openShop();
    const user = await confirmPurchase();

    expect(await screen.findByText('Tu sesión ya no es válida')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Consultar de nuevo' }));

    expect(await screen.findByText('Compra confirmada')).toBeOnTheScreen();
    expect(buy.mock.calls.map(([, , key]) => key)).toEqual(['key-1', 'key-1']);
  });

  describe('con Retry-After', () => {
    beforeEach(() => jest.useFakeTimers({ now: 100_000 }));
    afterEach(() => jest.useRealTimers());

    const keys = () => buy.mock.calls.map(([, , key]) => key);
    // Presses inside an async act and lets the answer arrive on the fake clock.
    // A bare fireEvent here leaves React waiting and breaks the tests after it.
    const press = async (button: ReturnType<typeof screen.getByRole>, times = 1) => {
      await act(async () => {
        for (let i = 0; i < times; i++) fireEvent.press(button);
      });
      await act(() => jest.advanceTimersByTimeAsync(0));
    };

    it('429 deshabilita el reintento, anuncia la espera y volver a la tienda no lo adelanta', async () => {
      buy
        .mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30))
        .mockResolvedValueOnce(confirmed());
      await openShop();
      await confirmPurchase();

      expect(await screen.findByText('Demasiados intentos seguidos')).toBeOnTheScreen();
      expect(screen.getByText(/Intenta de nuevo en 30 s\./)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Espera 30 s para reintentar' })).toBeDisabled();

      await act(() => jest.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole('button', { name: 'Espera 20 s para reintentar' })).toBeDisabled();

      await screen.unmount();
      await render(<Tienda />);
      await screen.findByText('Demasiados intentos seguidos');
      expect(keys()).toEqual(['key-1']);

      await act(() => jest.advanceTimersByTimeAsync(20_000));
      const retry = screen.getByRole('button', { name: 'Consultar de nuevo' });
      expect(retry).toBeEnabled();
      await press(retry, 2);

      expect(screen.getByText('Compra confirmada')).toBeOnTheScreen();
      expect(keys()).toEqual(['key-1', 'key-1']);
    });

    it('REQUEST_IN_PROGRESS sin más reintentos automáticos espera su plazo en el aviso', async () => {
      buy
        .mockRejectedValueOnce(new EconomyError('REQUEST_IN_PROGRESS', 409, 5))
        .mockResolvedValueOnce(confirmed(true));
      await openShop();
      await confirmPurchase();

      expect(await screen.findByText('Confirmando tu compra')).toBeOnTheScreen();
      const waiting = screen.getByRole('button', { name: 'Espera 5 s para reintentar' });
      expect(waiting).toBeDisabled();
      await press(waiting);
      expect(keys()).toEqual(['key-1']);

      await act(() => jest.advanceTimersByTimeAsync(5_000));
      await press(screen.getByRole('button', { name: 'Consultar de nuevo' }));

      expect(screen.getByText('Compra confirmada')).toBeOnTheScreen();
      expect(keys()).toEqual(['key-1', 'key-1']);
    });
  });

  it('si los paquetes fallan, muestra el error con reintento y no datos demo', async () => {
    jest
      .mocked(getLifePackages)
      .mockRejectedValueOnce(new EconomyError('INTERNAL_ERROR', 500))
      .mockResolvedValueOnce(samplePackages);
    startSessionForTests(liveSession('ana'));
    await render(<Tienda />);
    const user = userEvent.setup();

    expect(
      await screen.findByText('No pudimos cargar tus datos. Intenta de nuevo.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/demostración/)).toBeNull();
    await user.press(screen.getByRole('button', { name: /Reintentar/ }));

    expect(await screen.findByText('1 Vida')).toBeOnTheScreen();
  });

  it('en modo demo conserva la compra de demostración y lo dice', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await render(<Tienda />);

    expect(screen.getByText(/gemas de demostración/)).toBeOnTheScreen();
    expect(select('1 vida por 100 gemas')).toBeEnabled();
    expect(getLifePackages).not.toHaveBeenCalled();
    expect(getEconomy).not.toHaveBeenCalled();
  });
});
