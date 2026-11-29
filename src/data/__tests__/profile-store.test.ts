import {
  getProfile,
  ProfileError,
  updateProfile,
  type ProfileRead,
  type ProfileSaved,
} from '@/data/profile-api';
import {
  cancelEditing,
  getProfileState,
  loadProfile,
  resetProfileForTests,
  resumeSave,
  saveProfile,
  setDraftField,
  startEditing,
} from '@/data/profile-store';
import { resetSessionForTests, restoreSession, startSessionForTests } from '@/data/session';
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
const conflict = () => new ProfileError('VERSION_CONFLICT', 412);

describe('Estado del perfil', () => {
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
  describe('consulta', () => {
    it('primera carga: confirma el perfil y su ETag con el token de la sesión', async () => {
      get.mockResolvedValue(read('ana', 3));

      await loadProfile();

      expect(get).toHaveBeenCalledWith('token-ana');
      expect(live()).toMatchObject({
        status: 'ready',
        profile: sampleProfile('ana', 3),
        etag: '"v3"',
        editing: false,
      });
    });

    it('sin sesión del servidor no consulta ni inventa datos', async () => {
      startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });

      await loadProfile();

      expect(getProfileState()).toEqual({ mode: 'demo' });
      expect(get).not.toHaveBeenCalled();
    });

    it('un error sin datos queda como error, sin perfil ficticio', async () => {
      get.mockRejectedValue(network());

      await loadProfile();

      expect(live()).toMatchObject({
        status: 'error',
        profile: null,
        error: { code: 'NETWORK_ERROR' },
      });
    });

    it('un perfil de otra cuenta es una respuesta inesperada', async () => {
      get.mockResolvedValue(read('beto', 3));

      await loadProfile();

      expect(live()).toMatchObject({ status: 'error', profile: null });
      expect(live().error?.code).toBe('UNEXPECTED_RESPONSE');
    });

    it('consultas simultáneas comparten una solicitud y una reciente no se repite', async () => {
      get.mockResolvedValue(read('ana', 3));

      await Promise.all([loadProfile(), loadProfile()]);
      await loadProfile();

      expect(get).toHaveBeenCalledTimes(1);

      await loadProfile({ force: true });
      expect(get).toHaveBeenCalledTimes(2);
    });

    it('tras el plazo de frescura, volver a la pantalla consulta otra vez', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      get.mockResolvedValue(read('ana', 3));
      await loadProfile();

      now += 16_000;
      await loadProfile();

      expect(get).toHaveBeenCalledTimes(2);
    });

    it('una consulta atrasada de versión menor no hace retroceder el perfil', async () => {
      get.mockResolvedValueOnce(read('ana', 5, { nombre: 'Nueva' }));
      await loadProfile();
      const late = deferred<ProfileRead>();
      get.mockReturnValueOnce(late.promise);

      const pending = loadProfile({ force: true });
      late.resolve(read('ana', 4, { nombre: 'Vieja' }));
      await pending;

      expect(live().profile).toMatchObject({ version: 5, nombre: 'Nueva' });
      expect(live().etag).toBe('"v5"');
      expect(live().status).toBe('ready');
    });

    it('una consulta reemplazada no pisa a la más nueva, aunque responda después', async () => {
      const first = deferred<ProfileRead>();
      get.mockReturnValueOnce(first.promise).mockResolvedValueOnce(read('ana', 4));

      const older = loadProfile();
      await loadProfile({ force: true });
      first.reject(network());
      await older;

      expect(live()).toMatchObject({ status: 'ready', etag: '"v4"', error: null });
    });

    it('un error al refrescar conserva el perfil confirmado y el borrador', async () => {
      await editing('Escribiendo');
      get.mockRejectedValueOnce(network());

      await loadProfile({ force: true });

      expect(live()).toMatchObject({
        status: 'error',
        profile: { nombre: 'Ana' },
        draft: { nombre: 'Escribiendo', apellidos: 'Pérez' },
      });
    });

    it('refrescar en segundo plano no pisa lo que el jugador escribe', async () => {
      await editing('Escribiendo');
      get.mockResolvedValueOnce(read('ana', 4, { nombre: 'Otro dispositivo' }));

      await loadProfile({ force: true });

      expect(live().profile).toMatchObject({ version: 4, nombre: 'Otro dispositivo' });
      expect(live().draft.nombre).toBe('Escribiendo');
    });
  });

  describe('borrador', () => {
    it('se abre con el perfil confirmado y es independiente de él', async () => {
      await editing('Anaí');

      expect(live().draft).toEqual({ nombre: 'Anaí', apellidos: 'Pérez' });
      expect(live().profile?.nombre).toBe('Ana');
    });

    it('no abre el editor sin perfil confirmado', async () => {
      startEditing();

      expect(live().editing).toBe(false);
    });

    it('valida antes de enviar y conserva los campos', async () => {
      await editing('   ');
      setDraftField('apellidos', 'x'.repeat(121));

      await saveProfile();

      expect(patch).not.toHaveBeenCalled();
      expect(live().draftErrors).toEqual({ nombre: 'EMPTY', apellidos: 'TOO_LONG' });
      expect(live().draft).toEqual({ nombre: '   ', apellidos: 'x'.repeat(121) });
    });

    it('sin cambios reales no envía nada', async () => {
      await editing(' Ana ');

      await saveProfile();

      expect(patch).not.toHaveBeenCalled();
    });

    it('cancelar descarta el borrador', async () => {
      await editing('Anaí');

      cancelEditing();

      expect(live()).toMatchObject({ editing: false, draft: { nombre: '', apellidos: '' } });
      startEditing();
      expect(live().draft).toEqual({ nombre: 'Ana', apellidos: 'Pérez' });
    });
  });

  describe('guardado', () => {
    it('envía solo el cambio recortado con clave nueva e If-Match leído', async () => {
      await editing('  Anaí ');
      patch.mockResolvedValue(saved(4, { nombre: 'Anaí' }));

      await saveProfile();

      expect(sent()).toEqual([['key-1', { nombre: 'Anaí' }, '"v3"']]);
      expect(patch.mock.calls[0][0]).toBe('token-ana');
      expect(live()).toMatchObject({
        profile: { version: 4, nombre: 'Anaí' },
        etag: '"v4"',
        editing: false,
        save: { status: 'saved', replayed: false },
      });
    });

    it('un doble toque se une a la misma operación: un solo PATCH', async () => {
      await editing();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValue(answer.promise);

      const first = saveProfile();
      const second = saveProfile();
      answer.resolve(saved(4, { nombre: 'Anaí' }));
      await Promise.all([first, second]);

      expect(patch).toHaveBeenCalledTimes(1);
    });

    it('mientras guarda, el borrador no cambia ni se puede cancelar', async () => {
      await editing();
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValue(answer.promise);

      const pending = saveProfile();
      setDraftField('nombre', 'Otro');
      cancelEditing();
      answer.resolve(saved(4, { nombre: 'Anaí' }));
      await pending;

      expect(sent()).toEqual([['key-1', { nombre: 'Anaí' }, '"v3"']]);
      expect(live().profile?.nombre).toBe('Anaí');
    });

    it('un replay antiguo no hace retroceder un perfil de versión superior', async () => {
      await editing();
      patch.mockRejectedValueOnce(network());
      await saveProfile();
      get.mockResolvedValueOnce(read('ana', 6, { nombre: 'Posterior' }));
      await loadProfile({ force: true });
      patch.mockResolvedValueOnce(saved(4, { nombre: 'Anaí' }, true));

      await resumeSave();

      expect(sent()).toEqual([
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
        ['key-1', { nombre: 'Anaí' }, '"v3"'],
      ]);
      expect(live()).toMatchObject({
        profile: { version: 6, nombre: 'Posterior' },
        etag: '"v6"',
        save: { status: 'saved', replayed: true },
      });
    });

    it('400/422 es un error del formulario que conserva los campos y cierra la intención', async () => {
      await editing();
      patch.mockRejectedValueOnce(new ProfileError('VALIDATION_FAILED', 422));

      await saveProfile();

      expect(live()).toMatchObject({
        editing: true,
        draft: { nombre: 'Anaí' },
        save: { status: 'invalid' },
      });
      patch.mockResolvedValueOnce(saved(4));
      setDraftField('nombre', 'Anahí');
      await saveProfile();
      expect(sent()[1]).toEqual(['key-2', { nombre: 'Anahí' }, '"v3"']);
    });
  });

  describe('conflicto 412', () => {
    it('no sobrescribe: conserva lo escrito, consulta la versión actual y pide nueva confirmación', async () => {
      await editing('Mía');
      patch.mockRejectedValueOnce(conflict());
      get.mockResolvedValueOnce(read('ana', 5, { nombre: 'De otra edición' }));

      await saveProfile();
      await flush();

      expect(patch).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledTimes(2);
      expect(live()).toMatchObject({
        editing: true,
        draft: { nombre: 'Mía' },
        profile: { version: 5, nombre: 'De otra edición' },
        etag: '"v5"',
        save: { status: 'conflict' },
        reconciling: false,
      });

      patch.mockResolvedValueOnce(saved(6, { nombre: 'Mía' }));
      await saveProfile();

      expect(sent()).toEqual([
        ['key-1', { nombre: 'Mía' }, '"v3"'],
        ['key-2', { nombre: 'Mía' }, '"v5"'],
      ]);
      expect(live()).toMatchObject({ save: { status: 'saved' }, profile: { version: 6 } });
    });

    it('un refresco durante la edición no cambia la base: el guardado no pisa la otra edición', async () => {
      await editing('Ana');
      setDraftField('apellidos', 'López');
      // Another device renamed the account while the editor stayed open.
      get.mockResolvedValueOnce(read('ana', 4, { nombre: 'Anabel' }));
      await loadProfile({ force: true });
      patch.mockRejectedValueOnce(conflict());
      get.mockResolvedValueOnce(read('ana', 4, { nombre: 'Anabel' }));

      await saveProfile();
      await flush();

      expect(sent()).toEqual([['key-1', { apellidos: 'López' }, '"v3"']]);
      expect(live()).toMatchObject({
        save: { status: 'conflict' },
        profile: { version: 4, nombre: 'Anabel' },
        draft: { nombre: 'Ana', apellidos: 'López' },
      });
    });

    it('no permite confirmar hasta que la versión actual llegue', async () => {
      await editing('Mía');
      patch.mockRejectedValueOnce(conflict());
      const reload = deferred<ProfileRead>();
      get.mockReturnValueOnce(reload.promise);

      await saveProfile();
      expect(live().reconciling).toBe(true);
      await saveProfile();
      expect(patch).toHaveBeenCalledTimes(1);

      reload.resolve(read('ana', 5));
      await flush();
      expect(live().reconciling).toBe(false);
    });

    it('si la recarga falla, sigue sin permitir otro guardado', async () => {
      await editing('Mía');
      patch.mockRejectedValueOnce(conflict());
      get.mockRejectedValueOnce(network());

      await saveProfile();
      await flush();
      await saveProfile();

      expect(patch).toHaveBeenCalledTimes(1);
      expect(live()).toMatchObject({ reconciling: true, status: 'error', etag: '"v3"' });
    });
  });
});
