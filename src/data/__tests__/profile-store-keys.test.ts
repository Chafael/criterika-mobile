import { getProfile, ProfileError, updateProfile, type ProfileRead } from '@/data/profile-api';
import {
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
  startSessionForTests,
  type Session,
} from '@/data/session';
import { liveSession } from '@/test-utils/economy';
import {
  liveProfile as live,
  profileRead,
  profileSaved as saved,
  sampleProfile,
} from '@/test-utils/profile';

// Real shared generator; its entropy source returns valid UUIDv4 values, like the device.
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));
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

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AT = Date.UTC(2026, 10, 29, 12);

const read = (version: number): ProfileRead => profileRead(sampleProfile('ana', version));
const keys = () => patch.mock.calls.map(([, update]) => update.key);
const timeOf = (key: string) => parseInt(key.replaceAll('-', '').slice(0, 12), 16);

function withToken(session: Session, accessToken: string): Session {
  return { ...session, backend: { ...session.backend!, accessToken } };
}

async function editing(nombre = 'Anaí') {
  get.mockResolvedValueOnce(read(3));
  await loadProfile();
  startEditing();
  setDraftField('nombre', nombre);
}

describe('Claves de idempotencia del perfil', () => {
  let now = AT;
  beforeEach(() => {
    jest.clearAllMocks();
    get.mockReset();
    patch.mockReset();
    renew.mockReset();
    now = AT;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    resetSessionForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('un guardado nuevo envía una clave UUIDv7 con la fecha de la intención', async () => {
    await editing();
    patch.mockResolvedValueOnce(saved(4, { nombre: 'Anaí' }));

    await saveProfile();

    const [key] = keys();
    expect(key).toMatch(UUID_V7);
    expect(timeOf(key)).toBe(AT);
  });

  it.each([
    ['tiempo agotado', new ProfileError('TIMEOUT')],
    ['respuesta incierta', new ProfileError('UNEXPECTED_RESPONSE')],
    ['429', new ProfileError('RATE_LIMITED', 429, 30)],
  ])('%s: el reintento reenvía exactamente la clave original', async (_case, error) => {
    await editing();
    patch.mockRejectedValueOnce(error).mockResolvedValueOnce(saved(4, {}, true));
    await saveProfile();

    now += 60_000;
    await resumeSave();

    const [first, second] = keys();
    expect(keys()).toHaveLength(2);
    expect(second).toBe(first);
    expect(timeOf(second)).toBe(AT);
  });

  it('la renovación de la misma sesión reenvía exactamente la clave original', async () => {
    await editing();
    renew.mockImplementation(async () => {
      now += 1_000;
      startSessionForTests(withToken(liveSession('ana'), 'token-renovado'));
    });
    patch
      .mockRejectedValueOnce(new ProfileError('AUTHENTICATION_REQUIRED', 401))
      .mockResolvedValueOnce(saved(4));

    await saveProfile();

    expect(patch.mock.calls.map(([token]) => token)).toEqual(['token-ana', 'token-renovado']);
    const [first, second] = keys();
    expect(second).toBe(first);
    expect(first).toMatch(UUID_V7);
  });

  it('una segunda intención explícita usa otra clave UUIDv7', async () => {
    await editing('Anaí');
    patch.mockResolvedValueOnce(saved(4, { nombre: 'Anaí' }));
    await saveProfile();

    now += 5_000;
    startEditing();
    setDraftField('nombre', 'Anahí');
    patch.mockResolvedValueOnce(saved(5, { nombre: 'Anahí' }));
    await saveProfile();

    const [first, second] = keys();
    expect(second).not.toBe(first);
    expect(second).toMatch(UUID_V7);
    expect(timeOf(second)).toBe(AT + 5_000);
    expect(getProfileState()).toMatchObject({ save: { status: 'saved' } });
    expect(live().profile?.version).toBe(5);
  });
});
