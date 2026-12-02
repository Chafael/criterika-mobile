import * as securityApi from '@/data/account-security-api';
import * as economyApi from '@/data/economy-api';
import { EconomyError } from '@/data/economy-api';
import {
  resetIdentityConfirmationForTests,
  cancelIdentityConfirmation,
  getIdentityConfirmation,
  submitIdentityConfirmation,
} from '@/data/identity-confirmation';
import {
  dismissPersonalExport,
  downloadMyExport,
  getPersonalExport,
  requestPersonalExport,
  resetPersonalExportForTests,
} from '@/data/personal-export';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const mockFiles = new Map<string, string>();
let mockDirectoryExists = false;
let mockWriteFails = false;
jest.mock('expo-file-system', () => {
  class Directory {
    get exists() {
      return mockDirectoryExists;
    }
    create() {
      mockDirectoryExists = true;
    }
    delete() {
      mockDirectoryExists = false;
      mockFiles.clear();
    }
  }
  class File {
    uri: string;
    constructor(_directory: unknown, name: string) {
      this.uri = `file:///cache/criterika-exportacion/${name}`;
    }
    create() {}
    write(text: string) {
      if (mockWriteFails) throw new Error('disk');
      mockFiles.set(this.uri, text);
    }
    get size() {
      return mockFiles.get(this.uri)?.length ?? 0;
    }
  }
  return { Directory, File, Paths: { cache: 'cache' } };
});

const NOW = Date.parse('2026-12-01T18:00:00Z');
const report = JSON.stringify({
  versionFormato: '1.0',
  generadoEn: '2026-12-01T17:59:59Z',
  usuario: {},
});
const headers = (name = 'criterika-datos-2026-12-01.json') =>
  new Headers({ 'Content-Disposition': `attachment; filename="${name}"` });
const required = () => new EconomyError('REAUTHENTICATION_REQUIRED', 403);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Exportación de datos propios', () => {
  let api: jest.SpyInstance;

  beforeEach(() => {
    mockFiles.clear();
    mockDirectoryExists = false;
    mockWriteFails = false;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetIdentityConfirmationForTests();
    startSessionForTests(liveSession('ana'));
    resetPersonalExportForTests();
    api = jest
      .spyOn(economyApi, 'apiRequest')
      .mockResolvedValue({ value: report, status: 200, headers: headers() });
  });
  afterEach(() => jest.restoreAllMocks());

  describe('descarga', () => {
    it('pide el reporte como texto con plazo largo y usa el nombre anunciado', async () => {
      const result = await downloadMyExport('tok');
      expect(api).toHaveBeenCalledWith('/me/privacy/export', 'tok', {
        asText: true,
        timeoutMs: 60000,
      });
      expect(result).toEqual({
        text: report,
        fileName: 'criterika-datos-2026-12-01.json',
        generatedAt: '2026-12-01T17:59:59Z',
      });
    });

    it('si el nombre anunciado no cumple el patrón, lo arma con la fecha generada', async () => {
      api.mockResolvedValueOnce({ value: report, status: 200, headers: headers('../../x.json') });
      await expect(downloadMyExport('tok')).resolves.toMatchObject({
        fileName: 'criterika-datos-2026-12-01.json',
      });
    });

    it.each([
      ['no es JSON', 'no-json'],
      ['no es un objeto', '[]'],
      [
        'otra versión',
        JSON.stringify({ versionFormato: '2.0', generadoEn: '2026-12-01T17:59:59Z' }),
      ],
      ['sin instante', JSON.stringify({ versionFormato: '1.0' })],
    ])('rechaza una respuesta que %s', async (_name, value) => {
      api.mockResolvedValueOnce({ value, status: 200, headers: headers() });
      await expect(downloadMyExport('tok')).rejects.toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
    });
  });

  it('guarda el reporte tal como llegó en el caché privado y queda listo', async () => {
    await requestPersonalExport();
    const state = getPersonalExport();
    expect(state).toMatchObject({
      status: 'ready',
      fileName: 'criterika-datos-2026-12-01.json',
      generatedAt: '2026-12-01T17:59:59Z',
    });
    if (state.status !== 'ready') throw new Error('unreachable');
    expect(mockFiles.get(state.uri)).toBe(report);
    expect(state.bytes).toBe(report.length);
  });

  it('una segunda pulsación se une a la petición en curso', async () => {
    await Promise.all([requestPersonalExport(), requestPersonalExport()]);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('ante REAUTHENTICATION_REQUIRED pide la contraseña y repite la lectura', async () => {
    jest.spyOn(securityApi, 'confirmIdentity').mockResolvedValue({
      confirmedAt: '2026-12-01T18:00:00Z',
      validUntil: '2026-12-01T18:05:00Z',
    });
    api.mockRejectedValueOnce(required());
    const running = requestPersonalExport();
    await flush();
    expect(getIdentityConfirmation()).toMatchObject({ status: 'asking' });
    await submitIdentityConfirmation('Mi contraseña 1!');
    await running;
    expect(api).toHaveBeenCalledTimes(2);
    expect(getPersonalExport().status).toBe('ready');
  });

  it('si la persona cierra la confirmación no hay descarga ni archivo', async () => {
    api.mockRejectedValueOnce(required());
    const running = requestPersonalExport();
    await flush();
    cancelIdentityConfirmation();
    await running;
    expect(getPersonalExport()).toEqual({ status: 'failed', problem: 'cancelled', retryAt: null });
    expect(mockFiles.size).toBe(0);
  });

  it('un límite 429 respeta Retry-After antes de pedir otra vez', async () => {
    api.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 45));
    await requestPersonalExport();
    expect(getPersonalExport()).toEqual({
      status: 'failed',
      problem: 'rate-limited',
      retryAt: NOW + 45_000,
    });
    await requestPersonalExport();
    expect(api).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 46_000);
    await requestPersonalExport();
    expect(api).toHaveBeenCalledTimes(2);
    expect(getPersonalExport().status).toBe('ready');
  });

  it('un fallo del servidor o de red se muestra como no disponible, sin archivo', async () => {
    api.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await requestPersonalExport();
    expect(getPersonalExport()).toMatchObject({ status: 'failed', problem: 'unavailable' });
    expect(mockFiles.size).toBe(0);
  });

  it('si no se puede escribir, informa el almacenamiento y no deja restos', async () => {
    mockWriteFails = true;
    await requestPersonalExport();
    expect(getPersonalExport()).toEqual({ status: 'failed', problem: 'storage', retryAt: null });
    expect(mockDirectoryExists).toBe(false);
  });

  it('una respuesta que llega tras cambiar de sesión se descarta y no escribe nada', async () => {
    let finish: (value: unknown) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const running = requestPersonalExport();
    resetSessionForTests();
    startSessionForTests(liveSession('beto'));
    finish({ value: report, status: 200, headers: headers() });
    await running;
    expect(getPersonalExport()).toEqual({ status: 'idle' });
    expect(mockFiles.size).toBe(0);
  });

  it('descartar borra la copia privada y vuelve al inicio', async () => {
    await requestPersonalExport();
    expect(mockFiles.size).toBe(1);
    dismissPersonalExport();
    expect(mockFiles.size).toBe(0);
    expect(getPersonalExport()).toEqual({ status: 'idle' });
  });

  it('cerrar la sesión borra la copia', async () => {
    await requestPersonalExport();
    resetSessionForTests();
    expect(mockFiles.size).toBe(0);
    expect(getPersonalExport()).toEqual({ status: 'idle' });
  });
});
