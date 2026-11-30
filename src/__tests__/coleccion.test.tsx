import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Cartas from '@/app/(tabs)/cartas';
import {
  CollectionError,
  getCollectionCard,
  listCollectionCards,
  type CollectionPage,
} from '@/data/collection-api';
import {
  getCollectionState,
  invalidateCollection,
  resetCollectionForTests,
} from '@/data/collection-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred, sampleCard, samplePage } from '@/test-utils/collection';
import { liveSession } from '@/test-utils/economy';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/data/collection-api', () => ({
  ...jest.requireActual('@/data/collection-api'),
  listCollectionCards: jest.fn(),
  getCollectionCard: jest.fn(),
}));

const list = jest.mocked(listCollectionCards);
const detail = jest.mocked(getCollectionCard);

/** Host elements that would load an image (an `Image` or anything with a `source`). */
function imageSources(): unknown[] {
  type Node = { type: string; props: Record<string, unknown>; children: Node[] | null };
  const walk = (node: unknown): unknown[] => {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    const { type, props, children } = node as Node;
    const own = type === 'Image' || props.source !== undefined ? [props.source ?? type] : [];
    return [...own, ...walk(children)];
  };
  return walk(screen.toJSON());
}

async function show() {
  return render(<Cartas />);
}

describe('Colección', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    resetSessionForTests();
    resetCollectionForTests();
  });

  it('sin API muestra la colección de demostración con su aviso y no consulta', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await show();

    expect(screen.getByText('Demostración')).toBeOnTheScreen();
    expect(list).not.toHaveBeenCalled();
  });

  it('una cuenta sin cartas ve el estado vacío', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockResolvedValue(samplePage([]));
    await show();

    expect(await screen.findByText(/Aún no hay cartas publicadas/)).toBeOnTheScreen();
    expect(screen.queryByText('Demostración')).toBeNull();
  });

  it('muestra cada carta con su adquisición y etapa reales, sin imágenes protegidas', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockResolvedValue(
      samplePage([sampleCard(1), sampleCard(2, { obtenida: true, etapaActual: 2 })]),
    );
    await show();

    expect(
      await screen.findByRole('button', { name: 'Carta 1, sin obtener' }),
    ).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Carta 2, obtenida, etapa 2 de 3' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Carta bloqueada')).toBeOnTheScreen();
    expect(imageSources()).toEqual([]);
  });

  it('mientras carga lo anuncia y un error de red permite reintentar', async () => {
    startSessionForTests(liveSession('ana'));
    const first = deferred<CollectionPage>();
    list.mockReturnValueOnce(first.promise).mockResolvedValueOnce(samplePage([sampleCard(1)]));
    await show();

    expect(screen.getByLabelText('Cargando colección')).toBeOnTheScreen();
    await act(async () => first.reject(new CollectionError('NETWORK_ERROR')));
    expect(screen.getByText(/No hay conexión con el servidor/)).toBeOnTheScreen();

    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Reintentar' })));

    expect(screen.getByRole('button', { name: 'Carta 1, sin obtener' })).toBeOnTheScreen();
  });

  it('carga la página siguiente con "Cargar más"', async () => {
    startSessionForTests(liveSession('ana'));
    list
      .mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'))
      .mockResolvedValueOnce(samplePage([sampleCard(2)]));
    await show();

    await act(async () =>
      fireEvent.press(await screen.findByRole('button', { name: 'Cargar más' })),
    );

    expect(screen.getByRole('button', { name: 'Carta 2, sin obtener' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
  });

  it('un cursor inválido ofrece volver a cargar desde el inicio', async () => {
    startSessionForTests(liveSession('ana'));
    list
      .mockResolvedValueOnce(samplePage([sampleCard(1)], 'c1'))
      .mockRejectedValueOnce(new CollectionError('INVALID_CURSOR', 400))
      .mockResolvedValueOnce(samplePage([sampleCard(1)]));
    await show();
    await act(async () =>
      fireEvent.press(await screen.findByRole('button', { name: 'Cargar más' })),
    );

    await act(async () =>
      fireEvent.press(screen.getByRole('button', { name: 'Volver a cargar desde el inicio' })),
    );

    expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 }, expect.any(AbortSignal));
  });

  it('con la sesión vencida pide volver a iniciar sesión', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockRejectedValue(new CollectionError('AUTHENTICATION_REQUIRED', 401));
    await show();

    expect(await screen.findByText(/Vuelve a iniciar sesión/)).toBeOnTheScreen();
  });

  describe('detalle', () => {
    it('una carta obtenida muestra su etapa y el estado de cada evolución', async () => {
      startSessionForTests(liveSession('ana'));
      const card = sampleCard(1, { obtenida: true, etapaActual: 1 });
      list.mockResolvedValue(samplePage([card]));
      detail.mockResolvedValue(card);
      await show();

      await act(async () =>
        fireEvent.press(
          await screen.findByRole('button', { name: 'Carta 1, obtenida, etapa 1 de 3' }),
        ),
      );

      expect(screen.getByRole('header', { name: 'Carta 1' })).toBeOnTheScreen();
      expect(screen.getByText('Descripción de prueba 1.')).toBeOnTheScreen();
      expect(screen.getByLabelText('Etapa 1, obtenida')).toBeOnTheScreen();
      expect(screen.getByLabelText('Etapa 2, siguiente etapa, 300 gemas')).toBeOnTheScreen();
      expect(screen.getByLabelText('Etapa 3, bloqueada, 500 gemas')).toBeOnTheScreen();
      expect(imageSources()).toEqual([]);
    });

    it('una carta sin obtener no revela imágenes y lo explica', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValue(samplePage([sampleCard(1)]));
      detail.mockResolvedValue(sampleCard(1));
      await show();

      await act(async () =>
        fireEvent.press(await screen.findByRole('button', { name: 'Carta 1, sin obtener' })),
      );

      expect(screen.getByText(/Aún no obtienes esta carta/)).toBeOnTheScreen();
      expect(screen.getAllByLabelText('Carta bloqueada').length).toBeGreaterThan(0);
      expect(screen.getByLabelText('Etapa 1, bloqueada, 150 gemas')).toBeOnTheScreen();
    });

    it('una carta inexistente lo dice y vuelve a la colección conservando la lista', async () => {
      startSessionForTests(liveSession('ana'));
      list.mockResolvedValue(samplePage([sampleCard(1)]));
      detail.mockRejectedValue(new CollectionError('RESOURCE_NOT_FOUND', 404));
      await show();
      await act(async () =>
        fireEvent.press(await screen.findByRole('button', { name: 'Carta 1, sin obtener' })),
      );

      expect(screen.getByText('Esta carta ya no está disponible para tu cuenta.')).toBeOnTheScreen();
      await act(async () =>
        fireEvent.press(screen.getByRole('button', { name: 'Volver a la colección' })),
      );

      expect(screen.getByRole('button', { name: 'Carta 1, sin obtener' })).toBeOnTheScreen();
      expect(list).toHaveBeenCalledTimes(1);
    });
  });

  it('al cambiar de cuenta no muestra las cartas de la anterior', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockResolvedValueOnce(samplePage([sampleCard(1, { obtenida: true })]));
    await show();
    await screen.findByRole('button', { name: 'Carta 1, obtenida, etapa 0 de 3' });

    list.mockResolvedValueOnce(samplePage([]));
    await act(async () => startSessionForTests(liveSession('beto')));

    expect(screen.queryByText('Carta 1')).toBeNull();
  });

  it('si se invalida durante Retry-After, al terminar el plazo muestra la colección', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    startSessionForTests(liveSession('ana'));
    list.mockRejectedValueOnce(new CollectionError('RATE_LIMITED', 429, 30));
    await show();
    await act(async () => undefined);
    expect(screen.queryByLabelText('Cargando colección')).toBeNull();

    list.mockResolvedValue(samplePage([sampleCard(1)]));
    await act(async () => invalidateCollection());
    await act(async () => jest.advanceTimersByTimeAsync(31_000));

    expect(screen.getByRole('button', { name: 'Carta 1, sin obtener' })).toBeOnTheScreen();
    expect(list).toHaveBeenCalledTimes(2);
    jest.clearAllTimers();
  });

  it('al desmontar cancela la carga en vuelo', async () => {
    startSessionForTests(liveSession('ana'));
    list.mockReturnValueOnce(deferred<CollectionPage>().promise);
    const view = await show();
    const signal = list.mock.calls[0][2] as AbortSignal;

    await view.unmount();

    expect(signal.aborted).toBe(true);
    expect(getCollectionState()).toMatchObject({ status: 'idle' });
  });
});
