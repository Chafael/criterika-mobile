import * as securityApi from '@/data/account-security-api';
import type { OwnSession, OwnSessionsPage } from '@/data/account-security-api';
import { EconomyError } from '@/data/economy-api';
import {
  cancelIdentityConfirmation,
  getIdentityConfirmation,
  resetIdentityConfirmationForTests,
  submitIdentityConfirmation,
} from '@/data/identity-confirmation';
import {
  askRevokeSession,
  cancelRevokeSession,
  confirmRevokeSession,
  getOwnSessionsState,
  loadMoreOwnSessions,
  openOwnSessions,
  resetOwnSessionsForTests,
  retryOwnSessions,
  revokeWaitSeconds,
  type LiveOwnSessions,
} from '@/data/own-sessions-store';
import * as playerAuth from '@/data/player-auth';
import * as session from '@/data/session';
import {
  currentSession,
  peekSignInNotice,
  resetSessionForTests,
  startSessionForTests,
} from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => ({
  ...jest.requireActual('@/data/registration-api'),
  registrationEnabled: true,
}));

const NOW = Date.parse('2026-11-29T18:00:00Z');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function own(id: string, current = false): OwnSession {
  return {
    id,
    role: 'JUGADOR',
    createdAt: '2026-11-20T10:00:00Z',
    expiresAt: '2026-12-20T10:00:00Z',
    current,
  };
}

const mine = own('session-ana', true);
const phone = own('session-phone');
const tablet = own('session-tablet');
const page = (items: OwnSession[], nextCursor: string | null = null): OwnSessionsPage => ({
  items,
  nextCursor,
});

function live(): LiveOwnSessions {
  const state = getOwnSessionsState();
  if (state.mode !== 'live') throw new Error('Se esperaba el estado conectado.');
  return state;
}

describe('Sesiones propias', () => {
  let list: jest.SpyInstance;
  let revoke: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    jest.spyOn(playerAuth, 'clearPlayerSession').mockResolvedValue();
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
    resetOwnSessionsForTests();
    list = jest.spyOn(securityApi, 'listMySessions');
    revoke = jest.spyOn(securityApi, 'revokeMySession');
  });
  afterEach(() => jest.restoreAllMocks());

  describe('lista', () => {
    it('carga la primera página con el token de la sesión y marca la actual según el servidor', async () => {
      list.mockResolvedValue(page([mine, phone], 'c2'));

      await openOwnSessions();

      expect(list).toHaveBeenCalledWith('token-ana', { limit: 20 });
      expect(live()).toMatchObject({ status: 'ready', items: [mine, phone], nextCursor: 'c2' });
    });

    it('sin sesión del servidor no consulta nada', async () => {
      resetSessionForTests();
      startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });

      await openOwnSessions();

      expect(getOwnSessionsState()).toEqual({ mode: 'demo' });
      expect(list).not.toHaveBeenCalled();
    });

    it('pagina con el cursor recibido y no duplica elementos repetidos', async () => {
      list.mockResolvedValueOnce(page([mine, phone], 'c2'));
      await openOwnSessions();
      list.mockResolvedValueOnce(page([phone, tablet]));

      await loadMoreOwnSessions();

      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20, cursor: 'c2' });
      expect(live()).toMatchObject({
        items: [mine, phone, tablet],
        nextCursor: null,
        more: 'idle',
      });
    });

    it('un fallo al cargar más conserva lo ya listado y se reintenta con el mismo cursor', async () => {
      list.mockResolvedValueOnce(page([mine], 'c2'));
      await openOwnSessions();
      list.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      await loadMoreOwnSessions();

      expect(live()).toMatchObject({ items: [mine], nextCursor: 'c2', more: 'error' });

      list.mockResolvedValueOnce(page([phone]));
      await retryOwnSessions();
      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20, cursor: 'c2' });
      expect(live().items).toEqual([mine, phone]);
    });

    it('un 429 bloquea nuevas consultas hasta que pase el Retry-After', async () => {
      list.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
      await openOwnSessions();

      expect(live()).toMatchObject({ status: 'error', retryAt: NOW + 30_000 });
      await retryOwnSessions();
      expect(list).toHaveBeenCalledTimes(1);

      jest.spyOn(Date, 'now').mockReturnValue(NOW + 30_000);
      list.mockResolvedValueOnce(page([mine]));
      await retryOwnSessions();
      expect(live()).toMatchObject({ status: 'ready', items: [mine], retryAt: null });
    });

    it('renueva el token una vez ante 401 y repite con la misma sesión', async () => {
      list
        .mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401))
        .mockResolvedValueOnce(page([mine]));
      jest.spyOn(session, 'restoreSession').mockImplementation(async () => {
        const renewed = liveSession('ana');
        startSessionForTests({
          ...renewed,
          backend: { ...renewed.backend!, accessToken: 'token-ana-2' },
        });
      });

      await openOwnSessions();

      expect(list).toHaveBeenLastCalledWith('token-ana-2', { limit: 20 });
      expect(live()).toMatchObject({ status: 'ready', items: [mine] });
    });

    it('descarta la respuesta tardía de otra cuenta (A → B → A)', async () => {
      const late = deferred<OwnSessionsPage>();
      list.mockReturnValueOnce(late.promise);
      const opening = openOwnSessions();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      late.resolve(page([phone]));
      await opening;

      expect(live()).toMatchObject({ status: 'idle', items: [] });
    });

    it('cerrar sesión borra la lista de la cuenta anterior', async () => {
      list.mockResolvedValue(page([mine, phone]));
      await openOwnSessions();

      startSessionForTests(liveSession('beto'));

      expect(live()).toMatchObject({ status: 'idle', items: [] });
    });
  });

  describe('revocar', () => {
    beforeEach(async () => {
      list.mockResolvedValue(page([mine, phone, tablet]));
      await openOwnSessions();
    });

    it('revoca otra sesión tras confirmar, la quita y vuelve a consultar al servidor', async () => {
      revoke.mockResolvedValue({ replayed: false });
      list.mockResolvedValue(page([mine, tablet]));

      askRevokeSession(phone.id);
      expect(live().revoke).toEqual({ status: 'confirming', target: phone });
      await confirmRevokeSession();

      expect(revoke).toHaveBeenCalledWith('token-ana', { sessionId: phone.id, key: 'key-1' });
      expect(live()).toMatchObject({
        items: [mine, tablet],
        revoke: { status: 'revoked', target: phone },
      });
      expect(list).toHaveBeenCalledTimes(2);
      expect(currentSession()?.backend?.sessionId).toBe('session-ana');
    });

    it('cancelar la confirmación no envía nada', async () => {
      askRevokeSession(phone.id);
      cancelRevokeSession();

      expect(live().revoke).toEqual({ status: 'idle' });
      expect(revoke).not.toHaveBeenCalled();
    });

    it('un doble toque envía una sola solicitud', async () => {
      const pending = deferred<{ replayed: boolean }>();
      revoke.mockReturnValue(pending.promise);
      askRevokeSession(phone.id);

      const first = confirmRevokeSession();
      const second = confirmRevokeSession();
      pending.resolve({ replayed: false });
      await Promise.all([first, second]);

      expect(revoke).toHaveBeenCalledTimes(1);
    });

    it('un resultado incierto conserva la clave y el reintento repite la misma intención', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      expect(live().revoke).toMatchObject({
        status: 'failed',
        problem: 'uncertain',
        target: phone,
      });
      expect(live().items).toContainEqual(phone);

      revoke.mockResolvedValueOnce({ replayed: true });
      await confirmRevokeSession();

      expect(revoke.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
      expect(live().revoke).toMatchObject({ status: 'revoked', target: phone });
    });

    it('una intención nueva sobre otra sesión usa otra clave', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      revoke.mockResolvedValueOnce({ replayed: false });
      askRevokeSession(tablet.id);
      await confirmRevokeSession();

      expect(revoke).toHaveBeenLastCalledWith('token-ana', { sessionId: tablet.id, key: 'key-2' });
    });

    it('pide confirmar identidad ante REAUTHENTICATION_REQUIRED y reenvía la misma clave', async () => {
      jest
        .spyOn(securityApi, 'confirmIdentity')
        .mockResolvedValue({
          confirmedAt: '2026-11-29T18:00:00Z',
          validUntil: '2026-11-29T18:05:00Z',
        });
      revoke
        .mockRejectedValueOnce(new EconomyError('REAUTHENTICATION_REQUIRED', 403))
        .mockResolvedValueOnce({ replayed: false });
      askRevokeSession(phone.id);

      const running = confirmRevokeSession();
      await flush();
      expect(getIdentityConfirmation()).toMatchObject({
        status: 'asking',
        sessionId: 'session-ana',
      });

      await submitIdentityConfirmation('Mi contraseña 1!');
      await running;

      expect(revoke.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
      expect(live().revoke).toMatchObject({ status: 'revoked' });
    });

    it('si se cancela la confirmación de identidad no revoca y vuelve al listado', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('REAUTHENTICATION_REQUIRED', 403));
      askRevokeSession(phone.id);

      const running = confirmRevokeSession();
      await flush();
      cancelIdentityConfirmation();
      await running;

      expect(revoke).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ revoke: { status: 'idle' } });
      expect(live().items).toContainEqual(phone);
    });

    it('404: la sesión ya no estaba activa; se quita y se consulta de nuevo', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('RESOURCE_NOT_FOUND', 404));
      list.mockResolvedValue(page([mine, tablet]));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      expect(live()).toMatchObject({
        items: [mine, tablet],
        revoke: { status: 'failed', problem: 'not-found' },
      });
    });

    it('429: espera el Retry-After antes de permitir otro intento', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 12));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      expect(live().revoke).toMatchObject({
        status: 'failed',
        problem: 'rate-limited',
        retryAt: NOW + 12_000,
      });
      await confirmRevokeSession();
      expect(revoke).toHaveBeenCalledTimes(1);
    });

    it('409 por clave vencida o reutilizada no repite efectos con esa clave', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('STATE_CONFLICT', 409));
      askRevokeSession(phone.id);
      await confirmRevokeSession();
      expect(live().revoke).toMatchObject({ status: 'failed', problem: 'conflict' });

      revoke.mockResolvedValueOnce({ replayed: false });
      await confirmRevokeSession();
      expect(revoke).toHaveBeenLastCalledWith('token-ana', { sessionId: phone.id, key: 'key-2' });
    });

    it('revocar la sesión actual reutiliza el cierre local y deja el aviso para el inicio de sesión', async () => {
      revoke.mockResolvedValue({ replayed: false });
      const signOut = jest.spyOn(session, 'signOut');
      askRevokeSession(mine.id);
      await confirmRevokeSession();

      expect(revoke).toHaveBeenCalledWith('token-ana', { sessionId: mine.id, key: 'key-1' });
      expect(signOut).not.toHaveBeenCalled();
      expect(playerAuth.clearPlayerSession).toHaveBeenCalled();
      expect(currentSession()).toBeNull();
      expect(peekSignInNotice()).toBe('session-revoked');
      expect(getOwnSessionsState()).toEqual({ mode: 'demo' });
    });

    it('si se perdió la respuesta al revocar la actual y el reintento ya no autentica, se cierra localmente', async () => {
      revoke
        .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
        .mockRejectedValueOnce(new EconomyError('AUTHENTICATION_REQUIRED', 401));
      jest.spyOn(session, 'restoreSession').mockResolvedValue();
      askRevokeSession(mine.id);
      await confirmRevokeSession();
      await confirmRevokeSession();

      expect(revoke.mock.calls.map(([, input]) => input.key)).toEqual(['key-1', 'key-1']);
      expect(currentSession()).toBeNull();
      expect(peekSignInNotice()).toBe('session-revoked');
    });

    it('una respuesta tardía tras cambiar de cuenta no toca el estado de la nueva', async () => {
      const pending = deferred<{ replayed: boolean }>();
      revoke.mockReturnValue(pending.promise);
      askRevokeSession(phone.id);
      const running = confirmRevokeSession();

      startSessionForTests(liveSession('beto'));
      pending.resolve({ replayed: false });
      await running.catch(() => undefined);

      expect(live()).toMatchObject({ status: 'idle', items: [], revoke: { status: 'idle' } });
      expect(currentSession()?.backend?.sessionId).toBe('session-beto');
    });

    it('la revocación pendiente de otra sesión no bloquea a la nueva', async () => {
      const pending = deferred<{ replayed: boolean }>();
      revoke.mockReturnValueOnce(pending.promise);
      askRevokeSession(phone.id);
      const old = confirmRevokeSession();

      startSessionForTests(liveSession('beto'));
      list.mockResolvedValue(page([own('session-beto', true), tablet]));
      await openOwnSessions();
      revoke.mockResolvedValueOnce({ replayed: false });
      askRevokeSession(tablet.id);
      const fresh = confirmRevokeSession();
      await fresh;

      expect(revoke).toHaveBeenCalledTimes(2);
      expect(revoke).toHaveBeenLastCalledWith('token-beto', { sessionId: tablet.id, key: 'key-2' });
      expect(live().revoke).toMatchObject({ status: 'revoked', target: tablet });

      pending.resolve({ replayed: false });
      await old;
      expect(live().revoke).toMatchObject({ status: 'revoked', target: tablet });
    });

    it('el final de la promesa vieja no libera la operación en curso de la sesión nueva', async () => {
      const oldPending = deferred<{ replayed: boolean }>();
      const newPending = deferred<{ replayed: boolean }>();
      revoke.mockReturnValueOnce(oldPending.promise).mockReturnValueOnce(newPending.promise);
      askRevokeSession(phone.id);
      const old = confirmRevokeSession();

      startSessionForTests(liveSession('beto'));
      list.mockResolvedValue(page([own('session-beto', true), tablet]));
      await openOwnSessions();
      askRevokeSession(tablet.id);
      const fresh = confirmRevokeSession();
      oldPending.resolve({ replayed: false });
      await old;
      const again = confirmRevokeSession();

      expect(revoke).toHaveBeenCalledTimes(2);
      newPending.resolve({ replayed: false });
      await Promise.all([fresh, again]);
      expect(revoke).toHaveBeenCalledTimes(2);
    });

    it('cerrar y reabrir la confirmación conserva la espera del 429', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      cancelRevokeSession();
      askRevokeSession(phone.id);
      await confirmRevokeSession();
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revokeWaitSeconds(live())).toBe(60);

      cancelRevokeSession();
      askRevokeSession(tablet.id);
      await confirmRevokeSession();
      expect(revoke).toHaveBeenCalledTimes(1);
    });

    it('vencida la espera vuelve a permitir el envío', async () => {
      const now = jest.spyOn(Date, 'now');
      revoke.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      askRevokeSession(phone.id);
      await confirmRevokeSession();
      cancelRevokeSession();
      askRevokeSession(phone.id);

      now.mockReturnValue(NOW + 61_000);
      revoke.mockResolvedValueOnce({ replayed: false });
      await confirmRevokeSession();

      expect(revoke).toHaveBeenCalledTimes(2);
      expect(revoke).toHaveBeenLastCalledWith('token-ana', { sessionId: phone.id, key: 'key-2' });
      expect(revokeWaitSeconds(live())).toBeUndefined();
    });

    it('cambiar de sesión limpia la espera de la anterior', async () => {
      revoke.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 60));
      askRevokeSession(phone.id);
      await confirmRevokeSession();

      startSessionForTests(liveSession('beto'));
      list.mockResolvedValue(page([own('session-beto', true), tablet]));
      await openOwnSessions();
      revoke.mockResolvedValueOnce({ replayed: false });
      askRevokeSession(tablet.id);
      await confirmRevokeSession();

      expect(revoke).toHaveBeenCalledTimes(2);
    });
  });
});
