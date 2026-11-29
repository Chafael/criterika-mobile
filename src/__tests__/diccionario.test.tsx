import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';

import Diccionario from '@/app/(tabs)/diccionario';
import {
  DictionaryError,
  getDictionaryTerm,
  listDictionaryTerms,
  type DictionaryPage,
} from '@/data/dictionary-api';
import { getDictionaryState, resetDictionaryForTests } from '@/data/dictionary-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { deferred, samplePage, sampleTerm } from '@/test-utils/dictionary';
import { liveSession } from '@/test-utils/economy';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/data/dictionary-api', () => ({
  ...jest.requireActual('@/data/dictionary-api'),
  listDictionaryTerms: jest.fn(),
  getDictionaryTerm: jest.fn(),
}));

const list = jest.mocked(listDictionaryTerms);
const detail = jest.mocked(getDictionaryTerm);
const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

async function show() {
  await render(<Diccionario />);
}

describe('Diccionario', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    resetSessionForTests();
    resetDictionaryForTests();
  });

  it('sin API muestra el aviso de demostración y ningún término', async () => {
    startSessionForTests({ email: 'demo@example.test', firstName: 'Demo' });
    await show();

    expect(screen.getByText('Modo demostración')).toBeOnTheScreen();
    expect(screen.getByText(/no está conectada a la API/)).toBeOnTheScreen();
    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Término/ })).toBeNull();
  });

  describe('Listado', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    it('anuncia la carga inicial y luego muestra nombre y categoría', async () => {
      const page = deferred<DictionaryPage>();
      list.mockReturnValueOnce(page.promise);
      await show();

      expect(screen.getByLabelText('Cargando términos')).toBeOnTheScreen();
      await act(async () => page.resolve(samplePage([sampleTerm(1, { categoria: 'Ley' })])));

      expect(screen.getByRole('button', { name: 'Término 1, Ley' })).toBeOnTheScreen();
      expect(screen.getByText('Ley')).toBeOnTheScreen();
    });

    it('distingue el catálogo vacío de la búsqueda sin coincidencias', async () => {
      list.mockResolvedValue(samplePage([]));
      await show();

      expect(await screen.findByText(/Aún no has desbloqueado términos/)).toBeOnTheScreen();

      await fireEvent.changeText(screen.getByLabelText('Buscar por nombre'), 'zzz');
      await fireEvent.press(screen.getByRole('button', { name: 'Buscar' }));

      expect(screen.getByText(/No hay términos desbloqueados que coincidan/)).toBeOnTheScreen();
      expect(screen.queryByText(/Aún no has desbloqueado términos/)).toBeNull();
    });

    it('escribir no consulta; buscar con el teclado o el botón aplica el filtro exacto', async () => {
      list.mockResolvedValue(samplePage([]));
      await show();
      await screen.findByText(/Aún no has desbloqueado/);

      await fireEvent.changeText(screen.getByLabelText('Buscar por nombre'), 'ses');
      await fireEvent.changeText(screen.getByLabelText('Buscar por nombre'), 'sesgo');
      await fireEvent.changeText(screen.getByLabelText('Categoría exacta'), 'Ética');
      expect(list).toHaveBeenCalledTimes(1);

      await fireEvent(screen.getByLabelText('Buscar por nombre'), 'submitEditing');

      expect(list).toHaveBeenCalledTimes(2);
      expect(list).toHaveBeenLastCalledWith('token-ana', {
        q: 'sesgo',
        categoria: 'Ética',
        limit: 20,
      });
    });

    it('limpiar filtros vacía los campos y vuelve a consultar sin filtros', async () => {
      list.mockResolvedValue(samplePage([sampleTerm(1)]));
      await show();
      await screen.findByRole('button', { name: 'Término 1, Ética' });
      await fireEvent.changeText(screen.getByLabelText('Categoría exacta'), 'Ley');
      await fireEvent.press(screen.getByRole('button', { name: 'Buscar' }));

      await fireEvent.press(screen.getByRole('button', { name: 'Limpiar filtros' }));

      expect(screen.getByLabelText('Categoría exacta').props.value).toBe('');
      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
    });

    it('avisa de un filtro demasiado largo sin consultar', async () => {
      list.mockResolvedValue(samplePage([]));
      await show();
      await screen.findByText(/Aún no has desbloqueado/);

      await fireEvent.changeText(screen.getByLabelText('Buscar por nombre'), 'a'.repeat(121));
      await fireEvent.press(screen.getByRole('button', { name: 'Buscar' }));

      expect(screen.getByText(/de 1 a 120 caracteres/)).toBeOnTheScreen();
      expect(list).toHaveBeenCalledTimes(1);
    });

    it('un error inicial se muestra con reintento y luego carga', async () => {
      list.mockRejectedValueOnce(new DictionaryError('NETWORK_ERROR'));
      await show();

      expect(await screen.findByText(/No hay conexión/)).toBeOnTheScreen();
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)]));
      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

      expect(screen.getByRole('button', { name: 'Término 1, Ética' })).toBeOnTheScreen();
    });

    it('cargar más falla sin borrar la lista y reintenta la misma página', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      await show();
      await screen.findByRole('button', { name: 'Término 1, Ética' });

      list.mockRejectedValueOnce(new DictionaryError('INTERNAL_ERROR', 500));
      await fireEvent.press(screen.getByRole('button', { name: 'Cargar más' }));

      expect(screen.getByRole('button', { name: 'Término 1, Ética' })).toBeOnTheScreen();
      expect(screen.getByText(/No pudimos cargar el diccionario/)).toBeOnTheScreen();

      list.mockResolvedValueOnce(samplePage([sampleTerm(2)]));
      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

      expect(list).toHaveBeenLastCalledWith('token-ana', { cursor: 'c1', limit: 20 });
      expect(screen.getByRole('button', { name: 'Término 2, Ética' })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
    });

    it('cursor inválido ofrece volver a cargar desde el inicio sin bucle', async () => {
      list.mockResolvedValueOnce(samplePage([sampleTerm(1)], 'c1'));
      await show();
      await screen.findByRole('button', { name: 'Término 1, Ética' });
      list.mockRejectedValueOnce(new DictionaryError('INVALID_CURSOR', 400));
      await fireEvent.press(screen.getByRole('button', { name: 'Cargar más' }));

      expect(list).toHaveBeenCalledTimes(2);
      list.mockResolvedValueOnce(samplePage([sampleTerm(7)]));
      await fireEvent.press(screen.getByRole('button', { name: 'Volver a cargar desde el inicio' }));

      expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20 });
      expect(screen.getByRole('button', { name: 'Término 7, Ética' })).toBeOnTheScreen();
    });

    it('un 429 bloquea el reintento durante Retry-After', async () => {
      jest.useFakeTimers();
      list.mockRejectedValueOnce(new DictionaryError('RATE_LIMITED', 429, 12));
      await show();
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText(/en 12 s/)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeDisabled();

      await act(async () => {
        jest.advanceTimersByTime(12000);
      });
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
    });

    it('un 429 sin Retry-After también bloquea el botón mientras el estado espera', async () => {
      jest.useFakeTimers();
      list.mockRejectedValueOnce(new DictionaryError('RATE_LIMITED', 429));
      await show();
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeDisabled();
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
    });

    it('un 401 sin recuperación pide iniciar sesión otra vez y no muestra términos', async () => {
      list.mockRejectedValue(new DictionaryError('AUTHENTICATION_REQUIRED', 401));
      await show();

      expect(await screen.findByText(/Vuelve a iniciar sesión/)).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: /Término/ })).toBeNull();
    });
  });

  describe('Detalle', () => {
    beforeEach(() => startSessionForTests(liveSession('ana')));

    async function openFirst(term = sampleTerm(1)) {
      list.mockResolvedValueOnce(samplePage([term], 'c1'));
      await show();
      await fireEvent.changeText(screen.getByLabelText('Buscar por nombre'), 'tér');
      list.mockResolvedValueOnce(samplePage([term], 'c1'));
      await fireEvent.press(screen.getByRole('button', { name: 'Buscar' }));
      await fireEvent.press(screen.getByRole('button', { name: `${term.nombre}, ${term.categoria}` }));
    }

    it('muestra definición y ejemplo completos, sin truncar', async () => {
      const long = 'Texto largo. '.repeat(150).trim();
      const term = sampleTerm(1, { definicion: long, ejemplo: `${long} Fin.` });
      detail.mockResolvedValueOnce(term);
      await openFirst(term);

      expect(detail).toHaveBeenCalledWith('token-ana', term.id);
      expect(screen.getByRole('header', { name: 'Término 1' })).toBeOnTheScreen();
      const definition = screen.getByText(long);
      expect(definition.props.numberOfLines).toBeUndefined();
      expect(screen.getByText(`${long} Fin.`)).toBeOnTheScreen();
    });

    it('sin fuente no muestra un enlace', async () => {
      detail.mockResolvedValueOnce(sampleTerm(1));
      await openFirst();

      expect(screen.getByText('Este término no tiene una fuente registrada.')).toBeOnTheScreen();
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('abre una fuente HTTPS válida y avisa si no se pudo abrir', async () => {
      const url = 'https://fuente.example.test/ley';
      detail.mockResolvedValueOnce(sampleTerm(1, { fuenteUrl: url }));
      await openFirst();

      openBrowser.mockRejectedValueOnce(new Error('No browser'));
      await fireEvent.press(screen.getByRole('link', { name: 'Abrir fuente: fuente.example.test' }));

      expect(openBrowser).toHaveBeenCalledWith(url);
      expect(screen.getByText(/No pudimos abrir la fuente/)).toBeOnTheScreen();
    });

    it.each(['javascript:alert(1)', 'file:///etc/hosts', 'criterika://perfil'])(
      'no ofrece abrir una fuente insegura (%s)',
      async (url) => {
        detail.mockResolvedValueOnce(sampleTerm(1, { fuenteUrl: url }));
        await openFirst();

        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText(/no es un enlace seguro/)).toBeOnTheScreen();
        expect(openBrowser).not.toHaveBeenCalled();
      },
    );

    it('un 404 dice que ya no está disponible y regresa a la lista', async () => {
      detail.mockRejectedValueOnce(new DictionaryError('RESOURCE_NOT_FOUND', 404));
      await openFirst();

      expect(screen.getByText('Este término ya no está disponible para tu cuenta.')).toBeOnTheScreen();
      expect(screen.queryByText('Definición')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Volver al diccionario' }));

      expect(screen.getByRole('button', { name: 'Término 1, Ética' })).toBeOnTheScreen();
    });

    it('al regresar conserva la búsqueda, la lista y el cursor sin volver a consultar', async () => {
      detail.mockResolvedValueOnce(sampleTerm(1));
      await openFirst();
      expect(list).toHaveBeenCalledTimes(2);

      await fireEvent.press(screen.getByRole('button', { name: 'Volver al diccionario' }));

      expect(screen.getByLabelText('Buscar por nombre').props.value).toBe('tér');
      expect(screen.getByRole('button', { name: 'Término 1, Ética' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Cargar más' })).toBeOnTheScreen();
      expect(list).toHaveBeenCalledTimes(2);
      expect(getDictionaryState()).toMatchObject({ applied: { q: 'tér' }, nextCursor: 'c1' });
    });
  });
});
