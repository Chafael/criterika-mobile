import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { IdentityConfirmationHost } from '@/components/security/identity-confirmation-host';
import { confirmIdentity } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import {
  IdentityCancelledError,
  resetIdentityConfirmationForTests,
  withRecentIdentity,
} from '@/data/identity-confirmation';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/account-security-api', () => ({
  ...jest.requireActual('@/data/account-security-api'),
  confirmIdentity: jest.fn(),
}));

const confirm = jest.mocked(confirmIdentity);
const NOW = Date.parse('2026-11-29T18:00:00Z');
const required = () => new EconomyError('REAUTHENTICATION_REQUIRED', 403);
const ok = { confirmedAt: '2026-11-29T18:00:00Z', validUntil: '2026-11-29T18:05:00Z' };

async function sensitive(operation: jest.Mock) {
  let running!: Promise<unknown>;
  await act(async () => {
    running = withRecentIdentity('session-ana', operation);
    running.catch(() => undefined);
  });
  return { running };
}

describe('Confirmación de identidad: interfaz reutilizable', () => {
  beforeEach(() => {
    mockKeys = 0;
    confirm.mockReset();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => jest.restoreAllMocks());

  it('no se muestra mientras nadie la pide', async () => {
    await render(<IdentityConfirmationHost />);
    expect(screen.queryByText('Confirma que eres tú')).not.toBeOnTheScreen();
  });

  it('pide la contraseña, confirma y repite la operación pendiente', async () => {
    confirm.mockResolvedValue(ok);
    const operation = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('ok');
    await render(<IdentityConfirmationHost />);
    const { running } = await sensitive(operation);

    expect(screen.getByText('Confirma que eres tú')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'Mi contraseña 1!');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));

    await expect(running).resolves.toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Confirma que eres tú')).not.toBeOnTheScreen();
  });

  it('contraseña incorrecta: avisa y deja corregirla sin cerrar', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('INVALID_CREDENTIALS', 401));
    await render(<IdentityConfirmationHost />);
    await sensitive(jest.fn().mockRejectedValue(required()));

    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'incorrecta 123');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));

    expect(screen.getByText('La contraseña no es correcta.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Contraseña').props.value).toBe('incorrecta 123');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'otra 1234567');
    expect(screen.queryByText('La contraseña no es correcta.')).not.toBeOnTheScreen();
  });

  it('cancelar cierra, vacía la contraseña y no repite la operación', async () => {
    const operation = jest.fn().mockRejectedValue(required());
    await render(<IdentityConfirmationHost />);
    const { running } = await sensitive(operation);
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'Mi contraseña 1!');

    await fireEvent.press(screen.getByRole('button', { name: 'Cancelar' }));
    await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);
    expect(operation).toHaveBeenCalledTimes(1);

    await sensitive(jest.fn().mockRejectedValue(required()));
    expect(screen.getByLabelText('Contraseña').props.value).toBe('');
  });

  it('429: muestra la espera y bloquea el envío', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 15));
    await render(<IdentityConfirmationHost />);
    await sensitive(jest.fn().mockRejectedValue(required()));
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'Mi contraseña 1!');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmar' }));

    expect(screen.getByText(/Espera 15 segundos/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Confirmar \(15 s\)/ })).toBeDisabled();
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
