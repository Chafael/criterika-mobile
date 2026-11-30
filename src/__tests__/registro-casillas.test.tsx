import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import CrearCuenta from '@/app/(auth)/crear-cuenta';
import { resetSessionForTests } from '@/data/session';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));

const challenge = {
  id: 'a0000000-0000-4000-8000-000000000003',
  expiraEn: '2099-01-01T00:00:00.000Z',
  reenvioDisponibleEn: '2020-01-01T00:00:00.000Z',
};
// Ids and versions are arbitrary on purpose: nothing in the app may depend on them.
const documents = (version: string, extra: { id: string; necesaria: boolean }[] = []) => ({
  terminos: {
    id: `b0000000-0000-4000-8000-00000000000${version}`,
    version,
    contenidoMarkdown: '# Reglas vigentes',
    finalidades: [],
  },
  avisoPrivacidad: {
    id: `c0000000-0000-4000-8000-00000000000${version}`,
    version,
    contenidoMarkdown: '# Aviso vigente',
    finalidades: [
      { id: 'finalidad_a', descripcion: 'Gestionar la cuenta', necesaria: true },
      { id: 'finalidad_b', descripcion: 'Proteger la sesión', necesaria: true },
      { id: 'mejora_opcional', descripcion: 'Mejorar el servicio', necesaria: false },
      ...extra.map((item) => ({ ...item, descripcion: item.id })),
    ],
  },
});

function response(status: number, body: unknown) {
  return { ok: status < 400, status, headers: new Headers(), json: async () => body } as Response;
}

const TERMS = 'Acepto los Términos y condiciones de Criterika';
const NOTICE = 'Reconozco que se presentó el Aviso de privacidad';

async function fillForm() {
  const fields = {
    Nombre: 'Ada',
    Apellidos: 'Lovelace',
    'Fecha de nacimiento': '10121999',
    'Correo electrónico': 'ada@example.test',
    Contraseña: 'Seguro2026!xyz',
    'Confirmar contraseña': 'Seguro2026!xyz',
  };
  for (const [label, value] of Object.entries(fields)) {
    await fireEvent.changeText(screen.getByLabelText(`${label}, obligatorio`), value);
  }
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

describe('Registro: dos casillas y finalidades derivadas', () => {
  beforeEach(() => {
    resetSessionForTests();
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it('muestra exactamente dos casillas sin marcar y los dos documentos consultables', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(200, documents('1')));
    await render(<CrearCuenta />);
    await screen.findByRole('button', { name: 'Leer Términos y condiciones' });

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: TERMS })).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { name: NOTICE })).toBeOnTheScreen();
    expect(screen.queryByRole('checkbox', { name: /Consiento/ })).toBeNull();

    await press('Leer Términos y condiciones');
    expect(screen.getByRole('header', { name: 'Reglas vigentes' })).toBeOnTheScreen();
    await press('Cerrar documento');
    await press('Leer Aviso de privacidad');
    expect(screen.getByRole('header', { name: 'Aviso vigente' })).toBeOnTheScreen();
  });

  it.each([
    ['los términos', NOTICE],
    ['el aviso de privacidad', TERMS],
  ])('sin aceptar %s no se envía el registro', async (_name, only) => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(200, documents('1')));
    await render(<CrearCuenta />);
    await screen.findByRole('button', { name: 'Leer Términos y condiciones' });
    await fillForm();
    await fireEvent.press(screen.getByRole('checkbox', { name: only }));

    await press('Crear cuenta');

    expect(
      screen.getByRole('alert', { name: /^Completa las aceptaciones requeridas/ }),
    ).toBeOnTheScreen();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('envía solo las finalidades necesarias de las versiones aceptadas, sin consentir las opcionales', async () => {
    const shown = documents('1');
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(200, shown))
      .mockResolvedValueOnce(response(202, challenge));
    await render(<CrearCuenta />);
    await screen.findByRole('button', { name: 'Leer Términos y condiciones' });
    await fillForm();
    await fireEvent.press(screen.getByRole('checkbox', { name: TERMS }));
    await fireEvent.press(screen.getByRole('checkbox', { name: NOTICE }));

    await press('Crear cuenta');

    expect(router.push).toHaveBeenCalledWith('/codigo-acceso');
    const body = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(body.aceptacion).toEqual({
      terminosVersionId: shown.terminos.id,
      avisoVersionId: shown.avisoPrivacidad.id,
      aceptaTerminos: true,
      reconoceAvisoPresentado: true,
      consienteFinalidadesIds: ['finalidad_a', 'finalidad_b'],
    });
    expect(body.aceptacion.consienteFinalidadesIds).not.toContain('mejora_opcional');
  });

  it('un cambio de versión recarga los documentos y exige aceptar de nuevo', async () => {
    const second = documents('2', [{ id: 'finalidad_nueva', necesaria: true }]);
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(200, documents('1')))
      .mockResolvedValueOnce(response(409, { code: 'LEGAL_VERSION_OUTDATED' }))
      .mockResolvedValueOnce(response(200, second))
      .mockResolvedValueOnce(response(202, challenge));
    await render(<CrearCuenta />);
    await screen.findByRole('button', { name: 'Leer Términos y condiciones' });
    await fillForm();
    await fireEvent.press(screen.getByRole('checkbox', { name: TERMS }));
    await fireEvent.press(screen.getByRole('checkbox', { name: NOTICE }));
    await press('Crear cuenta');

    await screen.findByRole('checkbox', { name: TERMS });
    for (const box of await screen.findAllByRole('checkbox')) expect(box).not.toBeChecked();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(router.push).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('checkbox', { name: TERMS }));
    await fireEvent.press(screen.getByRole('checkbox', { name: NOTICE }));
    await press('Crear cuenta');

    const body = JSON.parse(String(fetcher.mock.calls[3][1]?.body));
    expect(body.aceptacion.terminosVersionId).toBe(second.terminos.id);
    expect(body.aceptacion.avisoVersionId).toBe(second.avisoPrivacidad.id);
    expect(body.aceptacion.consienteFinalidadesIds).toEqual([
      'finalidad_a',
      'finalidad_b',
      'finalidad_nueva',
    ]);
  });
});
