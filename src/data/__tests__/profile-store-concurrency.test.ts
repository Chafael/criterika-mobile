import * as playerAuth from '@/data/player-auth';
import {
  getProfile,
  ProfileError,
  updateProfile,
  type ProfileRead,
  type ProfileSaved,
} from '@/data/profile-api';
import {
  acknowledgeReconcile,
  getProfileState,
  loadProfile,
  resetProfileForTests,
  resumeSave,
  saveProfile,
  setDraftField,
  startEditing,
} from '@/data/profile-store';
import {
  resetSessionForTests,
  restoreSession,
  signOut,
  startSessionForTests,
  type Session,
} from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';
import {
  flush,
  liveProfile as live,
  profileRead,
  profileSaved as saved,
  sampleProfile,
} from '@/test-utils/profile';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
  updateProfile: jest.fn(),
}));
jest.mock('@/data/session', () => ({
  ...jest.requireActual('@/data/session'),
  restoreSession: jest.fn(),
}));

const get = jest.mocked(getProfile);
const patch = jest.mocked(updateProfile);
const renew = jest.mocked(restoreSession);

const read = (id: string, version: number, change = {}): ProfileRead =>
  profileRead(sampleProfile(id, version, change));
const network = () => new ProfileError('NETWORK_ERROR');

/** Every PATCH as [key, body, If-Match]. */
const sent = () =>
  patch.mock.calls.map(([, update]) => [update.key, update.changes, update.ifMatch]);

/** Signed in as `ana`, profile v3 loaded and the editor open with `nombre` changed. */
async function editing(nombre = 'Anaí') {
  get.mockResolvedValueOnce(read('ana', 3));
  await loadProfile();
  startEditing();
  setDraftField('nombre', nombre);
}

function withToken(session: Session, accessToken: string): Session {
  return { ...session, backend: { ...session.backend!, accessToken } };
}

describe('Concurrencia del perfil', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    get.mockReset();
    patch.mockReset();
    renew.mockReset();
    mockKeys = 0;
    resetSessionForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  describe('resultado incierto', () => {
    it.each([
      ['red', network()],
      ['tiempo agotado', new ProfileError('TIMEOUT')],
      ['503', new ProfileError('SERVICE_UNAVAILABLE', 503)],
      ['2xx ilegible', new ProfileError('UNEXPECTED_RESPONSE')],
      ['409 en curso', new ProfileError('REQUEST_IN_PROGRESS', 409)],
    ])('%s: reintenta con la misma clave, cuerpo y precondición', async (_case, error) => {
      resetProfileForTests({ retryDelaysMs: [0, 0] });
      startSessionForTests(liveSession('ana'));
      await editing();
      patch.mockRejectedValueOnce(error).mockRejectedValueOnce(error).mockRejectedValueOnce(error);

      await saveProfile();

      expect(sent()).toEqual([
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
      ]);
      expect(live()).toMatchObject({
        save: { status: 'uncertain', intent: { key: 'key-1' } },
        editing: true,
      });
    });

    it('otro toque o cambio en el borrador no crea otra clave ni otro cuerpo', async () => {
      await editing();
      patch.mockRejectedValueOnce(network()).mockResolvedValueOnce(saved(4, {}, true));
      await saveProfile();

      setDraftField('nombre', 'Cambiado');
      await saveProfile();

      expect(sent()).toEqual([
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
      ]);
      expect(live().save).toMatchObject({ status: 'saved', replayed: true });
    });

    it('doble toque al reintentar: un solo PATCH en vuelo', async () => {
      await editing();
      patch.mockRejectedValueOnce(network());
      await saveProfile();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValueOnce(answer.promise);

      const first = resumeSave();
      const second = saveProfile();
      answer.resolve(saved(4, {}, true));
      await Promise.all([first, second]);

      expect(patch).toHaveBeenCalledTimes(2);
    });

    it('usa Retry-After del 409 en curso antes del siguiente intento', async () => {
      jest.useFakeTimers({ now: 1_000_000 });
      resetProfileForTests({ retryDelaysMs: [100] });
      startSessionForTests(liveSession('ana'));
      await editing();
      patch
        .mockRejectedValueOnce(new ProfileError('REQUEST_IN_PROGRESS', 409, 5))
        .mockResolvedValueOnce(saved(4, {}, true));

      const pending = saveProfile();
      await flush();
      await jest.advanceTimersByTimeAsync(4_999);
      expect(patch).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await pending;

      expect(patch).toHaveBeenCalledTimes(2);
    });

    it('un Retry-After largo no deja el editor en "Guardando": pasa a incierto con espera', async () => {
      jest.useFakeTimers({ now: 1_000_000 });
      resetProfileForTests({ retryDelaysMs: [1000, 3000] });
      startSessionForTests(liveSession('ana'));
      await editing();
      patch
        .mockRejectedValueOnce(new ProfileError('SERVICE_UNAVAILABLE', 503, 600))
        .mockResolvedValueOnce(saved(4, {}, true));

      const pending = saveProfile();
      await flush();
      await pending;

      expect(patch).toHaveBeenCalledTimes(1);
      expect(live().save).toMatchObject({
        status: 'uncertain',
        intent: { key: 'key-1', retryAt: 1_000_000 + 600_000 },
      });

      await resumeSave();
      expect(patch).toHaveBeenCalledTimes(1);

      jest.setSystemTime(1_000_000 + 600_000);
      await resumeSave();
      expect(sent()).toEqual([
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
      ]);
      expect(live().save).toMatchObject({ status: 'saved', replayed: true });
    });
  });

  describe('Retry-After 429', () => {
    it('ninguna entrada envía antes del vencimiento; después, la misma intención', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      await editing();
      patch.mockRejectedValueOnce(new ProfileError('RATE_LIMITED', 429, 30));

      await saveProfile();
      expect(live().save).toMatchObject({
        status: 'waiting',
        intent: { key: 'key-1', retryAt: now + 30_000 },
      });

      now += 29_999;
      await Promise.all([saveProfile(), saveProfile(), resumeSave()]);
      expect(patch).toHaveBeenCalledTimes(1);

      now += 1;
      patch.mockResolvedValueOnce(saved(4));
      await resumeSave();
      expect(sent()).toEqual([
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
      ]);
    });

    it('un 429 de la consulta bloquea refrescos hasta su vencimiento', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      get.mockRejectedValueOnce(new ProfileError('RATE_LIMITED', 429, 10));

      await loadProfile();
      now += 9_999;
      await loadProfile({ force: true });
      expect(get).toHaveBeenCalledTimes(1);

      now += 1;
      get.mockResolvedValueOnce(read('ana', 3));
      await loadProfile({ force: true });
      expect(get).toHaveBeenCalledTimes(2);
      expect(live().retryAt).toBeNull();
    });
  });

  describe('IDEMPOTENCY_KEY_REUSED y STATE_CONFLICT', () => {
    it.each(['IDEMPOTENCY_KEY_REUSED', 'STATE_CONFLICT'])(
      '%s: no repite el PATCH, consulta el estado y exige una decisión nueva',
      async (code) => {
        await editing();
        patch.mockRejectedValueOnce(new ProfileError(code, 409));
        get.mockResolvedValueOnce(read('ana', 4));

        await saveProfile();
        await flush();
        await saveProfile();

        expect(patch).toHaveBeenCalledTimes(1);
        expect(get).toHaveBeenCalledTimes(2);
        expect(live()).toMatchObject({ save: { status: 'reconcile' }, etag: '"v4"' });

        acknowledgeReconcile();
        patch.mockResolvedValueOnce(saved(5));
        await saveProfile();
        expect(sent()[1]).toEqual(['key-2', { nombre: 'Anaí' }, '"v4"']);
      },
    );
  });

  describe('401', () => {
    it('la consulta renueva una vez en la misma sesión y repite con el token nuevo', async () => {
      renew.mockImplementation(async () => {
        startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
      });
      get
        .mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401))
        .mockResolvedValueOnce(read('ana', 3));

      await loadProfile();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(get.mock.calls.map(([token]) => token)).toEqual(['token-ana', 'token-renovado']);
      expect(live()).toMatchObject({ status: 'ready', error: null, etag: '"v3"' });
    });

    it('si la renovación no da un token nuevo, la consulta no se repite y pide entrar', async () => {
      renew.mockResolvedValue(undefined as never);
      get.mockRejectedValue(new ProfileError('AUTHENTICATION_REQUIRED', 401));

      await loadProfile();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ status: 'error', error: { code: 'AUTHENTICATION_REQUIRED' } });
    });

    it('si la renovación cambia de sesión, descarta la consulta de la sesión anterior', async () => {
      renew.mockImplementation(async () => {
        startSessionForTests(liveSession('beto'));
      });
      get.mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401));

      await loadProfile();

      expect(get).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ status: 'idle', profile: null, error: null });
    });

    it('renueva una vez en la misma sesión y repite la misma intención', async () => {
      await editing();
      renew.mockImplementation(async () => {
        startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
      });
      patch
        .mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401))
        .mockResolvedValueOnce(saved(4));

      await saveProfile();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(patch.mock.calls.map(([token]) => token)).toEqual(['token-ana', 'token-renovado']);
      expect(sent()[0]).toEqual(sent()[1]);
      expect(live().save.status).toBe('saved');
    });

    it('si el 401 se repite tras renovar, no insiste y conserva la intención en su sesión', async () => {
      await editing();
      renew.mockImplementation(async () => {
        startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
      });
      patch.mockRejectedValue(new ProfileError('AUTHENTICATION_REQUIRED', 401));

      await saveProfile();

      expect(patch).toHaveBeenCalledTimes(2);
      expect(renew).toHaveBeenCalledTimes(1);
      expect(live().save).toMatchObject({ status: 'waiting', intent: { key: 'key-1' } });
    });

    it('si la renovación no da un token nuevo, no repite el PATCH', async () => {
      await editing();
      renew.mockResolvedValue();
      patch.mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401));

      await saveProfile();

      expect(renew).toHaveBeenCalledTimes(1);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(live().save).toMatchObject({ status: 'waiting', intent: { key: 'key-1' } });
    });

    it('nunca repite una intención bajo otra sesión: limpia y exige consultar de nuevo', async () => {
      await editing();
      patch.mockRejectedValueOnce(network());
      await saveProfile();
      const other = liveSession('ana');
      startSessionForTests({
        ...other,
        backend: { ...other.backend!, sessionId: 'session-nueva' },
      });

      await resumeSave();
      await saveProfile();

      expect(patch).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ status: 'idle', profile: null, editing: false });
    });

    it('si la renovación cambia de sesión, la intención no se repite', async () => {
      await editing();
      renew.mockImplementation(async () => {
        const other = liveSession('ana');
        startSessionForTests({
          ...other,
          backend: { ...other.backend!, accessToken: 'otro', sessionId: 'session-nueva' },
        });
      });
      patch.mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401));

      await saveProfile();

      expect(patch).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ profile: null, editing: false, save: { status: 'idle' } });
    });
  });

  describe('cierre de sesión y A → B → A', () => {
    it('salir limpia perfil, borrador e intención y descarta respuestas tardías', async () => {
      await editing();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValue(answer.promise);
      const pending = saveProfile();
      const session = liveSession('ana');
      jest.spyOn(playerAuth, 'refreshPlayerSession').mockResolvedValue(session.backend!);
      jest.spyOn(playerAuth, 'logoutPlayer').mockResolvedValue();

      await signOut();
      answer.resolve(saved(4));
      await pending;

      expect(getProfileState()).toEqual({ mode: 'demo' });
      startSessionForTests(session);
      expect(live()).toMatchObject({ profile: null, editing: false, save: { status: 'idle' } });
    });

    it('A → B → A: una respuesta tardía de A no aparece en la nueva sesión de A', async () => {
      const lateRead = deferred<ProfileRead>();
      get.mockReturnValueOnce(lateRead.promise);
      const first = loadProfile();

      startSessionForTests(liveSession('beto'));
      get.mockResolvedValueOnce(read('beto', 2, { nombre: 'Beto' }));
      await loadProfile();
      expect(live().profile?.nombre).toBe('Beto');

      startSessionForTests(liveSession('ana'));
      lateRead.resolve(read('ana', 3, { nombre: 'Tardía' }));
      await first;

      expect(live()).toMatchObject({ status: 'idle', profile: null });
    });

    it('A → B → A: un guardado tardío de A que falla no deja error ni intención', async () => {
      await editing();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValue(answer.promise);
      const pending = saveProfile();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      answer.reject(network());
      await pending;

      expect(live()).toMatchObject({ save: { status: 'idle' }, editing: false, profile: null });
      expect(patch).toHaveBeenCalledTimes(1);
    });

    it('A → B → A: un guardado tardío de A que tiene éxito no aparece en la nueva sesión', async () => {
      await editing();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValue(answer.promise);
      const pending = saveProfile();

      startSessionForTests(liveSession('beto'));
      startSessionForTests(liveSession('ana'));
      answer.resolve(saved(4, { nombre: 'Anaí' }));
      await pending;

      expect(live()).toMatchObject({ profile: null, etag: null, save: { status: 'idle' } });
    });

    it('A → B → A: un error tardío de consulta de A no marca error en B', async () => {
      const late = deferred<ProfileRead>();
      get.mockReturnValueOnce(late.promise);
      const first = loadProfile();

      startSessionForTests(liveSession('beto'));
      late.reject(network());
      await first;

      expect(live()).toMatchObject({ status: 'idle', error: null });
    });

    it('renovar el token de la misma sesión conserva perfil y borrador', async () => {
      await editing('Escribiendo');

      startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));

      expect(live()).toMatchObject({ editing: true, draft: { nombre: 'Escribiendo' } });
    });
  });
});
