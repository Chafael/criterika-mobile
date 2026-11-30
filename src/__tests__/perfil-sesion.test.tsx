import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Perfil from '@/app/(tabs)/perfil';
import { getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import * as playerAuth from '@/data/player-auth';
import {
  getProfile,
  ProfileError,
  updateProfile,
  type ProfileRead,
} from '@/data/profile-api';
import { getProfileState, loadProfile, resetProfileForTests } from '@/data/profile-store';
import { RegistrationError } from '@/data/registration-api';
import { currentSession, resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';
import { profileRead, profileSaved, sampleProfile } from '@/test-utils/profile';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
// Renewal goes through the real session code; only its transport is replaced below.
jest.mock('@/data/registration-api', () => ({
  ...jest.requireActual('@/data/registration-api'),
  registrationEnabled: true,
}));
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
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
  updateProfile: jest.fn(),
}));

const get = jest.mocked(getProfile);
const patch = jest.mocked(updateProfile);
const NOW = Date.parse('2026-11-29T18:00:00Z');
const unauthorized = () => new ProfileError('AUTHENTICATION_REQUIRED', 401);

async function press(name: string) {
  await fireEvent.press(screen.getByRole('button', { name }));
}

/** Editor open with a changed name; the PATCH gets a 401 and renewal fails by network. */
async function waitingForAuthentication() {
  const refresh = jest
    .spyOn(playerAuth, 'refreshPlayerSession')
    .mockRejectedValue(new RegistrationError('NETWORK_ERROR', true));
  patch.mockRejectedValueOnce(unauthorized());
  await render(<Perfil />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Editar perfil' }));
  await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');
  await press('Guardar cambios');
  expect(refresh).toHaveBeenCalledTimes(1);
  return refresh;
}

describe('Perfil: guardado que espera autenticación', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    get.mockReset();
    patch.mockReset();
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    get.mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    startSessionForTests(liveSession('ana'));
  });
  afterEach(() => jest.restoreAllMocks());

  it('401 con renovación fallida: conserva la intención y ofrece cerrar sesión', async () => {
    await waitingForAuthentication();

    expect(screen.getByText(/cierra sesión y vuelve a entrar/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Volver al perfil' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeEnabled();
    expect(getProfileState()).toMatchObject({
      save: { status: 'waiting', intent: { key: 'key-1' } },
    });
    expect(currentSession()?.backend?.usuario.id).toBe('ana');
  });

  it('solo ofrece el cierre de sesión real, sin herramientas de desarrollo', async () => {
    await waitingForAuthentication();

    expect(__DEV__).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Cerrar sesión' })).toHaveLength(1);
    expect(screen.queryByText('Cerrar sesión de desarrollo')).not.toBeOnTheScreen();
    expect(screen.queryByText(/Solo desarrollo/)).not.toBeOnTheScreen();
  });

  it('cerrar sesión usa el flujo existente y limpia el perfil, el borrador y la intención', async () => {
    await waitingForAuthentication();
    const session = liveSession('ana');
    jest.spyOn(playerAuth, 'refreshPlayerSession').mockResolvedValue(session.backend!);
    const logout = jest.spyOn(playerAuth, 'logoutPlayer').mockResolvedValue();

    await press('Cerrar sesión');

    expect(logout).toHaveBeenCalledTimes(1);
    expect(currentSession()).toBeNull();
    expect(getProfileState()).toEqual({ mode: 'demo' });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('una respuesta atrasada de la cuenta anterior no aparece bajo otra cuenta', async () => {
    await waitingForAuthentication();
    const late = deferred<ProfileRead>();
    get.mockReturnValueOnce(late.promise);
    let lateQuery!: Promise<void>;
    await act(async () => {
      lateQuery = loadProfile({ force: true });
    });
    jest.spyOn(playerAuth, 'refreshPlayerSession').mockResolvedValue(liveSession('ana').backend!);
    jest.spyOn(playerAuth, 'logoutPlayer').mockResolvedValue();

    await press('Cerrar sesión');
    get.mockResolvedValue(profileRead(sampleProfile('beto', 1, { nombre: 'Beto' })));
    await act(async () => startSessionForTests(liveSession('beto')));
    // Signing in again mounts the tab anew for the other account.
    await screen.unmount();
    await render(<Perfil />);
    expect(await screen.findByRole('header', { name: 'Beto Pérez' })).toBeOnTheScreen();
    await act(async () => {
      late.resolve(profileRead(sampleProfile('ana', 9, { nombre: 'Ana tardía' })));
      await lateQuery;
    });

    expect(screen.getByRole('header', { name: 'Beto Pérez' })).toBeOnTheScreen();
    expect(screen.queryByText(/Ana tardía/)).toBeNull();
    expect(screen.queryByRole('header', { name: 'Editar perfil' })).toBeNull();
    expect(getProfileState()).toMatchObject({ editing: false, save: { status: 'idle' } });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('sin cerrar sesión, salir y volver no duplica ni pierde la intención', async () => {
    await waitingForAuthentication();
    patch.mockResolvedValueOnce(profileSaved(4, { nombre: 'Anaí' }, true));
    // Leaving the tab and coming back: the editor is mounted again and resumes.
    await screen.unmount();
    await render(<Perfil />);

    expect(patch.mock.calls.map(([, update]) => update.key)).toEqual(['key-1', 'key-1']);
    expect(await screen.findByText('Tus datos se guardaron.')).toBeOnTheScreen();
  });
});
