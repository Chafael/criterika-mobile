import { fireEvent } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';

import Niveles from '@/app/(tabs)/index';
import LevelScreen from '@/app/nivel/[levelId]';
import { getLearningUnits, getLevelPreview } from '@/data/learning-path-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

const unitId = '00000000-0000-4000-8000-000000000100';
const levelId = '00000000-0000-4000-8000-000000000101';
const lockedId = '00000000-0000-4000-8000-000000000102';
const activeLevel = {
  id: levelId,
  nombre: 'Un nivel publicado',
  tipo: 'NORMAL',
  orden: 1,
  completado: false,
  disponible: true,
  motivoNoDisponible: null,
};
const lockedLevel = {
  ...activeLevel,
  id: lockedId,
  nombre: 'Nivel con requisito',
  orden: 2,
  disponible: false,
  motivoNoDisponible: 'PRERREQUISITO',
};
const unit = {
  id: unitId,
  orden: 1,
  nombre: 'Unidad publicada',
  descripcion: 'Lecciones de la API',
  completada: false,
  nivelesCompletados: 1,
  niveles: [activeLevel, lockedLevel],
};
const preview = (
  nivel: typeof activeLevel | typeof lockedLevel = activeLevel,
  motivosBloqueo: string[] = [],
) => ({
  nivel,
  unidadId: unitId,
  actividades: ['MEMORAMA', 'SOPA_LETRAS', 'CRUCIGRAMA'].map((tipo) => ({ tipo })),
  recompensa: { gemas: 173, xp: 108, cartaId: null, primeraAprobacionPendiente: true },
  puedeIniciar: motivosBloqueo.length === 0,
  motivosBloqueo,
});
const response = (data: unknown, status = 200, headers = {}) =>
  ({
    json: async () => data,
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
  }) as Response;

function TestLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'none' }} />;
}

const routes = { _layout: TestLayout, index: Niveles, 'nivel/[levelId]': LevelScreen };
const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

describe('Camino de aprendizaje con cuenta real', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  let transport: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    startSessionForTests(liveSession('ana'));
    transport = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(async () => {
    await act(() => resetSessionForTests());
    jest.restoreAllMocks();
    if (original === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = original;
  });

  it('envía el cursor del servidor y usa el conteo de progreso declarado', async () => {
    transport
      .mockResolvedValueOnce(response({ items: [unit], nextCursor: 'pagina.firma' }))
      .mockResolvedValueOnce(
        response({
          items: [
            { ...unit, id: '00000000-0000-4000-8000-000000000200', orden: 2, nombre: 'Segunda' },
          ],
          nextCursor: null,
        }),
      );
    expect(await getLearningUnits('session-ana')).toMatchObject([
      { title: unit.nombre, completed: 1 },
      { title: 'Segunda' },
    ]);
    expect(transport.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
      '?limit=100',
      '?limit=100&cursor=pagina.firma',
    ]);
  });

  it('rechaza una vista previa que pertenece a otro nivel', async () => {
    transport.mockResolvedValue(response(preview()));
    await expect(getLevelPreview('session-ana', lockedId)).rejects.toMatchObject({
      code: 'UNEXPECTED_RESPONSE',
    });
  });

  it('muestra camino vacío sin regresar al progreso de prueba', async () => {
    transport.mockImplementation(async (url) =>
      response(String(url).includes('/learning/path') ? { items: [], nextCursor: null } : {}),
    );
    await renderRouter(routes);
    expect(await screen.findByText('Todavía no hay niveles publicados.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Historial de intentos' })).toBeNull();
    expect(screen.queryByText('Sesgo Algorítmico e IA')).toBeNull();
  });

  it('navega por UUID, recupera un error, muestra el bloqueo y refresca al volver', async () => {
    let pathReads = 0;
    let previewReads = 0;
    transport.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/learning/path')) {
        pathReads += 1;
        return response({ items: [unit], nextCursor: null });
      }
      if (path.endsWith('/levels/' + lockedId)) {
        previewReads += 1;
        return previewReads === 1
          ? response({ code: 'INTERNAL_ERROR' }, 500)
          : response(preview(lockedLevel, ['PRERREQUISITO', 'SIN_VIDAS']));
      }
      return response({});
    });
    const navigation = await renderRouter(routes);
    await press('Nivel 2: Nivel con requisito. Bloqueado.');
    expect(navigation.getPathname()).toBe('/nivel/' + lockedId);
    expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos cargar/);
    await press('Reintentar');
    expect(await screen.findByText('Completa el nivel anterior para continuar.')).toBeOnTheScreen();
    expect(screen.getByText('Necesitas una vida disponible.')).toBeOnTheScreen();
    expect(screen.getByText('+173 gemas')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Jugar' })).toBeNull();
    await press('Cerrar');
    expect(await screen.findByText(unit.nombre)).toBeOnTheScreen();
    expect(pathReads).toBe(2);
  });

  it('descarta una respuesta tardía de la sesión anterior', async () => {
    let resolveAna: (value: Response) => void = () => {
      throw new Error('No se solicitó la vista previa');
    };
    const fromAna = new Promise<Response>((resolve) => {
      resolveAna = resolve;
    });
    transport.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/levels/' + levelId)) return response({});
      const headers = new Headers(init?.headers);
      return headers.get('Authorization') === 'Bearer token-ana'
        ? fromAna
        : response(preview({ ...activeLevel, nombre: 'Nivel visible para Beto' }));
    });
    await renderRouter(routes, { initialUrl: '/nivel/' + levelId });
    expect(await screen.findByLabelText('Cargando nivel')).toBeOnTheScreen();
    await act(() => startSessionForTests(liveSession('beto')));
    expect(await screen.findByText('Nivel visible para Beto')).toBeOnTheScreen();
    await act(async () => resolveAna(response(preview())));
    expect(screen.queryByText(activeLevel.nombre)).toBeNull();
    expect(screen.getByText('Nivel disponible.')).toBeOnTheScreen();
  });

  it('respeta Retry-After antes de volver a consultar el camino', async () => {
    let reads = 0;
    transport.mockImplementation(async (url) => {
      if (!String(url).includes('/learning/path')) return response({});
      reads += 1;
      return response({ code: 'RATE_LIMITED' }, 429, { 'Retry-After': '30' });
    });
    await renderRouter(routes);
    const button = await screen.findByRole('button', { name: /Reintentar en \d+ s/ });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(reads).toBe(1);
  });

  it('una cuenta real no puede entrar a un nivel demo por enlace directo', async () => {
    transport.mockResolvedValue(response({ items: [], nextCursor: null }));
    const navigation = await renderRouter(routes, { initialUrl: '/nivel/u2-n3' });
    expect(await screen.findByText('Todavía no hay niveles publicados.')).toBeOnTheScreen();
    expect(navigation.getPathname()).toBe('/');
    expect(transport.mock.calls.some(([url]) => String(url).includes('/levels/'))).toBe(false);
  });
});
