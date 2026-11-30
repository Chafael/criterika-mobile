import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Perfil from '@/app/(tabs)/perfil';
import { getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { getProfile, ProfileError, updateProfile, type ProfileSaved } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred } from '@/test-utils/dictionary';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';
import { profileRead, profileSaved, sampleProfile } from '@/test-utils/profile';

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
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
  updateProfile: jest.fn(),
}));

const get = jest.mocked(getProfile);
const patch = jest.mocked(updateProfile);
const NOW = Date.parse('2026-11-29T18:00:00Z');

async function openEditor() {
  await render(<Perfil />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Editar perfil' }));
}

async function press(name: string) {
  await fireEvent.press(screen.getByRole('button', { name }));
}

describe('Perfil: datos del jugador', () => {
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

  it('muestra la carga y luego el perfil confirmado, con correo y nacimiento solo de lectura', async () => {
    const pending = deferred<ReturnType<typeof profileRead>>();
    get.mockReturnValueOnce(pending.promise);
    await render(<Perfil />);
    expect(screen.getByLabelText('Cargando tu perfil')).toBeOnTheScreen();

    await act(async () => pending.resolve(profileRead(sampleProfile('ana', 3))));

    expect(screen.getByRole('header', { name: 'Ana Pérez' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Correo: ana@example.test')).toBeOnTheScreen();
    expect(screen.getByLabelText('Fecha de nacimiento: 15 de abril de 2000')).toBeOnTheScreen();
    expect(screen.getByLabelText('Estado de la cuenta: Activa')).toBeOnTheScreen();
    expect(screen.getByText(/se rectifican con una solicitud en Privacidad/)).toBeOnTheScreen();
    expect(get).toHaveBeenCalledWith('token-ana');

    await fireEvent.press(screen.getByRole('button', { name: 'Editar perfil' }));
    expect(screen.getByLabelText('Nombre, obligatorio')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/Correo/)).toBeNull();
    expect(screen.queryByLabelText(/nacimiento/)).toBeNull();
  });

  it('un error sin datos muestra el reintento y nunca un perfil ficticio', async () => {
    get.mockRejectedValueOnce(new ProfileError('NETWORK_ERROR'));
    await render(<Perfil />);

    expect(
      await screen.findByText('No hay conexión con el servidor. Revisa tu red e intenta de nuevo.'),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Ana Pérez' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar perfil' })).toBeNull();

    await press('Reintentar');
    expect(await screen.findByRole('header', { name: 'Ana Pérez' })).toBeOnTheScreen();
  });

  it('muestra la suspensión vigente sin bloquear la vista', async () => {
    get.mockResolvedValueOnce(
      profileRead(
        sampleProfile('ana', 3, { estado: 'SUSPENDIDA', suspensionHasta: '2026-12-10T12:00:00Z' }),
      ),
    );
    await render(<Perfil />);

    expect(
      await screen.findByLabelText(
        'Estado de la cuenta: Suspendida hasta el 10 de diciembre de 2026',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Editar perfil' })).toBeEnabled();
  });

  it('conserva la economía, los movimientos y el cierre de sesión', async () => {
    await render(<Perfil />);

    expect(await screen.findByRole('header', { name: 'Ana Pérez' })).toBeOnTheScreen();
    expect(await screen.findByLabelText('450 gemas')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Movimientos de gemas' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeOnTheScreen();
  });

  it('en modo demo lo dice y no consulta el perfil', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await render(<Perfil />);

    expect(screen.getByText(/solo se consulta con una cuenta del servidor/)).toBeOnTheScreen();
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeOnTheScreen();
  });

  describe('formulario', () => {
    it('sin cambios no permite guardar; valida y conserva los campos', async () => {
      await openEditor();
      expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();

      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), '   ');
      await press('Guardar cambios');

      expect(screen.getByText('Escribe tu nombre.')).toBeOnTheScreen();
      expect(screen.getByLabelText('Nombre, obligatorio')).toHaveDisplayValue('   ');
      expect(patch).not.toHaveBeenCalled();

      await fireEvent.changeText(screen.getByLabelText('Apellidos, obligatorio'), 'x'.repeat(121));
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Ana');
      await press('Guardar cambios');
      expect(screen.getByText('Usa como máximo 120 caracteres.')).toBeOnTheScreen();
      expect(patch).not.toHaveBeenCalled();
    });

    it('guarda con el teclado, muestra los datos confirmados y avisa', async () => {
      patch.mockResolvedValueOnce(profileSaved(4, { apellidos: "O'Brien" }));
      await openEditor();

      await fireEvent.changeText(screen.getByLabelText('Apellidos, obligatorio'), " O'Brien ");
      await fireEvent(screen.getByLabelText('Apellidos, obligatorio'), 'submitEditing');

      expect(patch).toHaveBeenCalledWith('token-ana', {
        key: 'key-1',
        changes: { apellidos: "O'Brien" },
        ifMatch: '"v3"',
      });
      expect(screen.getByRole('header', { name: "Ana O'Brien" })).toBeOnTheScreen();
      expect(screen.getByText('Tus datos se guardaron.')).toBeOnTheScreen();
    });

    it('mientras guarda bloquea campos, botón y cancelación', async () => {
      const answer = deferred<ProfileSaved>();
      patch.mockReturnValueOnce(answer.promise);
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');

      await press('Guardar cambios');

      expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
      expect(screen.getByLabelText('Nombre, obligatorio')).toHaveProp('editable', false);
      expect(screen.getByText('Guardando tus cambios…')).toBeOnTheScreen();

      await act(async () => answer.resolve(profileSaved(4, { nombre: 'Anaí' })));
      expect(screen.getByRole('header', { name: 'Anaí Pérez' })).toBeOnTheScreen();
    });

    it('412: conserva lo escrito, muestra los datos actuales y pide confirmar', async () => {
      patch.mockRejectedValueOnce(new ProfileError('VERSION_CONFLICT', 412));
      await openEditor();
      get.mockResolvedValueOnce(profileRead(sampleProfile('ana', 5, { nombre: 'Otra' })));
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Mía');

      await press('Guardar cambios');

      expect(screen.getByText(/Tu perfil cambió mientras editabas. Revisa/)).toBeOnTheScreen();
      expect(screen.getByText('Otra Pérez')).toBeOnTheScreen();
      expect(screen.getByLabelText('Nombre, obligatorio')).toHaveDisplayValue('Mía');
      expect(patch).toHaveBeenCalledTimes(1);

      patch.mockResolvedValueOnce(profileSaved(6, { nombre: 'Mía' }));
      await press('Confirmar y guardar');
      expect(patch).toHaveBeenLastCalledWith('token-ana', {
        key: 'key-2',
        changes: { nombre: 'Mía' },
        ifMatch: '"v5"',
      });
      expect(screen.getByRole('header', { name: 'Mía Pérez' })).toBeOnTheScreen();
    });

    it('resultado incierto: no declara fallo y ofrece reintentar la misma solicitud', async () => {
      patch.mockRejectedValueOnce(new ProfileError('SERVICE_UNAVAILABLE', 503));
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');

      await press('Guardar cambios');

      expect(
        screen.getByText(/No pudimos confirmar si tus cambios se guardaron/),
      ).toBeOnTheScreen();
      expect(screen.queryByText(/No se pudo guardar/)).toBeNull();
      patch.mockResolvedValueOnce(profileSaved(4, { nombre: 'Anaí' }, true));
      await press('Reintentar guardado');
      expect(patch.mock.calls.map(([, update]) => update.key)).toEqual(['key-1', 'key-1']);
      expect(screen.getByText('Tus datos se guardaron.')).toBeOnTheScreen();
    });

    it('429: el botón espera el Retry-After', async () => {
      patch.mockRejectedValueOnce(new ProfileError('RATE_LIMITED', 429, 30));
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');

      await press('Guardar cambios');

      expect(screen.getByRole('button', { name: 'Reintentar en 30 s' })).toBeDisabled();
      expect(screen.getByText(/Hiciste muchas solicitudes seguidas/)).toBeOnTheScreen();
    });

    it('clave reutilizada: explica el conflicto y exige decidir editar de nuevo', async () => {
      patch.mockRejectedValueOnce(new ProfileError('IDEMPOTENCY_KEY_REUSED', 409));
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');

      await press('Guardar cambios');

      expect(screen.getByText(/la solicitud ya no es válida/)).toBeOnTheScreen();
      await press('Editar de nuevo');
      expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
      expect(patch).toHaveBeenCalledTimes(1);
    });

    it('422: error recuperable del formulario sin perder campos', async () => {
      patch.mockRejectedValueOnce(new ProfileError('VALIDATION_FAILED', 422));
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Anaí');

      await press('Guardar cambios');

      expect(screen.getByText(/No se guardó ningún cambio/)).toBeOnTheScreen();
      expect(screen.getByLabelText('Nombre, obligatorio')).toHaveDisplayValue('Anaí');
    });

    it('volver descarta el borrador y conserva el perfil confirmado', async () => {
      await openEditor();
      await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), 'Borrador');

      await fireEvent.press(screen.getByRole('button', { name: 'Volver al perfil' }));

      expect(screen.getByRole('header', { name: 'Ana Pérez' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeOnTheScreen();
    });
  });
});
