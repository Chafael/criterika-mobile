import * as securityApi from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import {
  cancelIdentityConfirmation,
  getIdentityConfirmation,
  IdentityCancelledError,
  resetIdentityConfirmationForTests,
  submitIdentityConfirmation,
  withRecentIdentity,
} from '@/data/identity-confirmation';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const NOW = Date.parse('2026-11-29T18:00:00Z');
const required = () => new EconomyError('REAUTHENTICATION_REQUIRED', 403);
const confirmed = { confirmedAt: '2026-11-29T18:00:00Z', validUntil: '2026-11-29T18:05:00Z' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Confirmación de identidad reutilizable', () => {
  let confirm: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
    confirm = jest.spyOn(securityApi, 'confirmIdentity').mockResolvedValue(confirmed);
  });
  afterEach(() => jest.restoreAllMocks());

  it('sin REAUTHENTICATION_REQUIRED no pide nada: la vigencia la decide el servidor', async () => {
    const operation = jest.fn().mockResolvedValue('ok');
    await expect(withRecentIdentity('session-ana', operation)).resolves.toBe('ok');
    expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('ante REAUTHENTICATION_REQUIRED pide confirmar y repite la misma intención una vez', async () => {
    const operation = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('ok');
    const running = withRecentIdentity('session-ana', operation);
    await flush();

    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking', busy: false });
    expect(operation).toHaveBeenCalledTimes(1);

    await submitIdentityConfirmation('Mi contraseña 1!');
    await expect(running).resolves.toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledWith('token-ana', {
      key: 'key-1',
      password: 'Mi contraseña 1!',
    });
    expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
  });

  it('contraseña incorrecta: sigue pidiendo sin repetir la operación', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('INVALID_CREDENTIALS', 401));
    const operation = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('ok');
    const running = withRecentIdentity('session-ana', operation);
    await flush();

    await submitIdentityConfirmation('incorrecta 123');
    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking', problem: 'invalid' });
    expect(operation).toHaveBeenCalledTimes(1);

    await submitIdentityConfirmation('Mi contraseña 1!');
    await expect(running).resolves.toBe('ok');
    // A wrong password ends its intent: the next one has its own key.
    expect(confirm.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-2']);
  });

  it('resultado incierto conserva clave y contraseña; un doble toque no envía dos veces', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    const running = withRecentIdentity(
      'session-ana',
      jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('ok'),
    );
    await flush();

    await submitIdentityConfirmation('Mi contraseña 1!');
    expect(getIdentityConfirmation()).toMatchObject({ problem: 'uncertain' });

    await Promise.all([
      submitIdentityConfirmation('Mi contraseña 1!'),
      submitIdentityConfirmation('Mi contraseña 1!'),
    ]);
    await running;
    expect(confirm.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
  });

  it('respeta Retry-After y no envía antes de tiempo', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 20));
    void withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required())).catch(
      () => undefined,
    );
    await flush();

    await submitIdentityConfirmation('Mi contraseña 1!');
    expect(getIdentityConfirmation()).toMatchObject({
      problem: 'rate-limited',
      retryAt: NOW + 20000,
    });
    await submitIdentityConfirmation('Mi contraseña 1!');
    expect(confirm).toHaveBeenCalledTimes(1);
    cancelIdentityConfirmation();
  });

  it('cancelar rechaza la operación sin repetirla', async () => {
    const operation = jest.fn().mockRejectedValue(required());
    const running = withRecentIdentity('session-ana', operation);
    await flush();

    cancelIdentityConfirmation();
    await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
  });

  it('dos operaciones que esperan comparten una sola confirmación', async () => {
    const first = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce(1);
    const second = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce(2);
    const both = Promise.all([
      withRecentIdentity('session-ana', first),
      withRecentIdentity('session-ana', second),
    ]);
    await flush();

    await submitIdentityConfirmation('Mi contraseña 1!');
    await expect(both).resolves.toEqual([1, 2]);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('cambiar de cuenta cancela la confirmación pendiente y no la envía bajo otra sesión', async () => {
    const running = withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required()));
    await flush();

    startSessionForTests(liveSession('beto'));
    await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);
    expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
    await submitIdentityConfirmation('Mi contraseña 1!');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('si el servidor sigue exigiendo confirmación, no entra en un ciclo sin fin', async () => {
    const operation = jest.fn().mockRejectedValue(required());
    const running = withRecentIdentity('session-ana', operation);
    await flush();
    await submitIdentityConfirmation('Mi contraseña 1!');
    await flush();
    await submitIdentityConfirmation('Mi contraseña 1!');

    await expect(running).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it('el estado nunca contiene la contraseña', async () => {
    confirm.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    void withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required())).catch(
      () => undefined,
    );
    await flush();
    await submitIdentityConfirmation('Secreto muy largo 1!');
    expect(JSON.stringify(getIdentityConfirmation())).not.toContain('Secreto');
    cancelIdentityConfirmation();
  });
  it('un 403 tardío de la sesión anterior no abre el diálogo bajo la sesión nueva', async () => {
    let fail!: (error: unknown) => void;
    const operation = jest.fn(
      () =>
        new Promise<string>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const running = withRecentIdentity('session-ana', operation);
    await flush();

    startSessionForTests(liveSession('beto'));
    fail(required());

    await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);
    expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('una respuesta vieja no desbloquea la confirmación nueva tras cancelar y reabrir', async () => {
    let answer!: (value: typeof confirmed) => void;
    confirm.mockImplementationOnce(
      () =>
        new Promise<typeof confirmed>((resolve) => {
          answer = resolve;
        }),
    );
    const first = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('primera');
    const running = withRecentIdentity('session-ana', first);
    await flush();
    const sending = submitIdentityConfirmation('Mi contraseña 1!');
    await flush();
    cancelIdentityConfirmation();
    await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);

    const second = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('segunda');
    const reopened = withRecentIdentity('session-ana', second);
    await flush();
    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking', busy: false });

    answer(confirmed);
    await sending;
    await flush();
    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking', busy: false });
    expect(second).toHaveBeenCalledTimes(1);

    confirm.mockResolvedValueOnce(confirmed);
    await submitIdentityConfirmation('Otra contraseña 2!');
    await expect(reopened).resolves.toBe('segunda');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('un error viejo no cambia el problema mostrado en la confirmación nueva', async () => {
    let fail!: (error: unknown) => void;
    confirm.mockImplementationOnce(
      () =>
        new Promise<typeof confirmed>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const running = withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required()));
    void running.catch(() => undefined);
    await flush();
    const sending = submitIdentityConfirmation('Mi contraseña 1!');
    await flush();
    cancelIdentityConfirmation();

    const reopened = withRecentIdentity(
      'session-ana',
      jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('ok'),
    );
    await flush();
    fail(new EconomyError('INVALID_CREDENTIALS', 401));
    await sending;
    expect(getIdentityConfirmation()).toEqual({
      status: 'asking',
      sessionId: 'session-ana',
      busy: false,
    });

    cancelIdentityConfirmation();
    await expect(reopened).rejects.toBeInstanceOf(IdentityCancelledError);
  });
  describe('plazo de Retry-After tras cerrar y reabrir', () => {
    const rateLimited = async () => {
      confirm.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      const first = withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required()));
      void first.catch(() => undefined);
      await flush();
      await submitIdentityConfirmation('Mi contraseña 1!');
      expect(getIdentityConfirmation()).toMatchObject({
        problem: 'rate-limited',
        retryAt: NOW + 60000,
      });
      cancelIdentityConfirmation();
      await expect(first).rejects.toBeInstanceOf(IdentityCancelledError);
    };
    const reopen = async (result: string) => {
      const operation = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce(result);
      const running = withRecentIdentity('session-ana', operation);
      await flush();
      return { operation, running };
    };

    it('429, cancelar y reabrir en la misma sesión: el envío sigue bloqueado hasta el plazo', async () => {
      await rateLimited();
      const { operation, running } = await reopen('ok');
      expect(getIdentityConfirmation()).toMatchObject({
        status: 'asking',
        busy: false,
        retryAt: NOW + 60000,
      });

      await submitIdentityConfirmation('Mi contraseña 1!');
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(operation).toHaveBeenCalledTimes(1);

      (Date.now as jest.Mock).mockReturnValue(NOW + 60000);
      confirm.mockResolvedValueOnce(confirmed);
      await submitIdentityConfirmation('Mi contraseña 1!');
      await expect(running).resolves.toBe('ok');
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('cambiar la contraseña escrita no elimina la espera', async () => {
      await rateLimited();
      const { running } = await reopen('ok');
      void running.catch(() => undefined);

      await submitIdentityConfirmation('Otra contraseña 2!');
      expect(confirm).toHaveBeenCalledTimes(1);
      cancelIdentityConfirmation();
    });

    it('cancelar borra la contraseña y la intención, pero rechaza a quienes esperaban y conserva el plazo', async () => {
      await rateLimited();
      const { running } = await reopen('ok');
      void running.catch(() => undefined);
      const waiting = withRecentIdentity('session-ana', jest.fn().mockRejectedValue(required()));
      await flush();

      cancelIdentityConfirmation();
      await expect(running).rejects.toBeInstanceOf(IdentityCancelledError);
      await expect(waiting).rejects.toBeInstanceOf(IdentityCancelledError);
      expect(getIdentityConfirmation()).toEqual({ status: 'idle' });
      expect(JSON.stringify(getIdentityConfirmation())).not.toContain('contraseña');

      const again = await reopen('ok');
      void again.running.catch(() => undefined);
      expect(getIdentityConfirmation()).toMatchObject({ retryAt: NOW + 60000 });
      cancelIdentityConfirmation();
    });

    it('otra cuenta no hereda la espera de la anterior', async () => {
      await rateLimited();
      startSessionForTests(liveSession('beto'));
      const operation = jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('beto');
      const running = withRecentIdentity('session-beto', operation);
      await flush();
      expect(getIdentityConfirmation()).toEqual({
        status: 'asking',
        sessionId: 'session-beto',
        busy: false,
      });

      confirm.mockResolvedValueOnce(confirmed);
      await submitIdentityConfirmation('Mi contraseña 1!');
      await expect(running).resolves.toBe('beto');
    });

    it('volver a la sesión anterior tras cambiar de cuenta no recupera la espera', async () => {
      await rateLimited();
      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      const { running } = await reopen('ok');
      expect(getIdentityConfirmation()).not.toHaveProperty('retryAt');
      confirm.mockResolvedValueOnce(confirmed);
      await submitIdentityConfirmation('Mi contraseña 1!');
      await expect(running).resolves.toBe('ok');
    });

    it('confirmar con éxito después del plazo borra la espera', async () => {
      await rateLimited();
      (Date.now as jest.Mock).mockReturnValue(NOW + 60000);
      const { running } = await reopen('ok');
      expect(getIdentityConfirmation()).not.toHaveProperty('retryAt');
      await submitIdentityConfirmation('Mi contraseña 1!');
      await expect(running).resolves.toBe('ok');
    });

    it('dos operaciones de la misma sesión comparten la confirmación sin duplicar peticiones', async () => {
      await rateLimited();
      const first = reopen('uno');
      const second = withRecentIdentity(
        'session-ana',
        jest.fn().mockRejectedValueOnce(required()).mockResolvedValueOnce('dos'),
      );
      await flush();
      await submitIdentityConfirmation('Mi contraseña 1!');
      expect(confirm).toHaveBeenCalledTimes(1);

      (Date.now as jest.Mock).mockReturnValue(NOW + 60000);
      confirm.mockResolvedValueOnce(confirmed);
      await Promise.all([submitIdentityConfirmation('Mi contraseña 1!'), flush()]);
      await expect(Promise.all([(await first).running, second])).resolves.toEqual(['uno', 'dos']);
      expect(confirm).toHaveBeenCalledTimes(2);
    });
  });
});
