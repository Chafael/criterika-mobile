import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';

import { PersonalExportScreen } from '@/components/profile/personal-export-screen';
import * as economyApi from '@/data/economy-api';
import { EconomyError } from '@/data/economy-api';
import { resetPersonalExportForTests } from '@/data/personal-export';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => {
  class Directory {
    get exists() {
      return mockFiles.size > 0;
    }
    create() {}
    delete() {
      mockFiles.clear();
    }
  }
  class File {
    uri: string;
    constructor(_directory: unknown, name: string) {
      this.uri = `file:///cache/${name}`;
    }
    create() {}
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    get size() {
      return mockFiles.get(this.uri)?.length ?? 0;
    }
  }
  return { Directory, File, Paths: { cache: 'cache' } };
});
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));

const report = JSON.stringify({ versionFormato: '1.0', generadoEn: '2026-12-01T17:59:59Z' });
const ok = {
  value: report,
  status: 200,
  headers: new Headers({
    'Content-Disposition': 'attachment; filename="criterika-datos-2026-12-01.json"',
  }),
};

describe('Pantalla Exportar mis datos', () => {
  let api: jest.SpyInstance;

  beforeEach(() => {
    mockFiles.clear();
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetPersonalExportForTests();
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
    jest.mocked(Sharing.shareAsync).mockReset().mockResolvedValue();
    api = jest.spyOn(economyApi, 'apiRequest').mockResolvedValue(ok);
  });
  afterEach(() => jest.restoreAllMocks());

  it('prepara el archivo, lo ofrece al menú del sistema y lo borra al salir', async () => {
    const view = await render(<PersonalExportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Preparar mis datos' }));

    expect(await screen.findByText('Archivo listo')).toBeOnTheScreen();
    expect(screen.getByText(/criterika-datos-2026-12-01\.json/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar o compartir' }));
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/criterika-datos-2026-12-01.json',
      {
        mimeType: 'application/json',
        UTI: 'public.json',
        dialogTitle: 'Guardar mis datos de Criterika',
      },
    );
    expect(mockFiles.size).toBe(1);

    await view.unmount();
    expect(mockFiles.size).toBe(0);
  });

  it('descartar la copia la borra y permite pedir otra', async () => {
    await render(<PersonalExportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Preparar mis datos' }));
    await screen.findByText('Archivo listo');
    await fireEvent.press(screen.getByRole('button', { name: 'Descartar copia' }));
    expect(mockFiles.size).toBe(0);
    expect(screen.getByRole('button', { name: 'Preparar mis datos' })).toBeOnTheScreen();
  });

  it('un límite del servidor bloquea el botón con la espera indicada', async () => {
    api.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
    await render(<PersonalExportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Preparar mis datos' }));
    expect(await screen.findByText(/demasiadas exportaciones/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /Disponible en \d+ s/ })).toBeDisabled();
  });

  it('si el sistema no puede compartir, lo explica sin perder el archivo', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(false);
    await render(<PersonalExportScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Preparar mis datos' }));
    await screen.findByText('Archivo listo');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar o compartir' }));
    expect(await screen.findByText(/no permite compartir archivos/)).toBeOnTheScreen();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(mockFiles.size).toBe(1);
  });
});
