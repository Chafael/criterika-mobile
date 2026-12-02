import { getDocumentAsync } from 'expo-document-picker';
import { launchImageLibraryAsync } from 'expo-image-picker';

import {
  discardEvidenceSelection,
  pickEvidence,
  resetEvidenceForTests,
  uploadEvidence,
} from '@/data/evidence-store';
import { EconomyError } from '@/data/economy-api';
import * as mediaApi from '@/data/media-api';
import * as intake from '@/data/privacy-intake-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';
import * as security from '@/data/account-security-api';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const REQUEST = '3f0c7a52-1b6e-4c53-9d0a-6b8f2a1e9c10';
const media = {
  id: '9a1b2c3d-1111-4222-8333-444455556666',
  tipoContenido: 'image/jpeg' as const,
  bytes: 2048,
  creadoEn: '2026-12-01T18:00:00Z',
  ancho: 100,
  alto: 100,
};
const picked = (over: Record<string, unknown> = {}) => ({
  canceled: false,
  assets: [
    { uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileName: 'a.jpg', fileSize: 2048, ...over },
  ],
});

describe('Evidencias de privacidad', () => {
  let attach: jest.SpyInstance;
  let bound: jest.SpyInstance;

  beforeEach(() => {
    mockKeys = 0;
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetEvidenceForTests();
    attach = jest.spyOn(mediaApi, 'attachEvidence');
    bound = jest.spyOn(security, 'sessionBoundRequest');
    (launchImageLibraryAsync as jest.Mock).mockReset();
    (getDocumentAsync as jest.Mock).mockReset();
  });
  afterEach(() => jest.restoreAllMocks());

  async function chooseImage(channel: 'player' | 'intake' = 'player', over = {}) {
    (launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce(picked(over));
    await pickEvidence(channel, REQUEST, 'image');
  }

  it('un archivo de más de 10 MiB o de un tipo no admitido no se envía', async () => {
    await chooseImage('player', { fileSize: 11 * 1024 * 1024 });
    await uploadEvidence('player', REQUEST);
    await chooseImage('player', { mimeType: 'video/mp4' });
    await uploadEvidence('player', REQUEST);
    expect(attach).not.toHaveBeenCalled();
  });

  it('envía con el Bearer del jugador y un único archivo', async () => {
    attach.mockResolvedValueOnce({ media, replayed: false });
    await chooseImage();
    await uploadEvidence('player', REQUEST);
    expect(attach).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ requestId: REQUEST, key: 'key-1' }),
    );
    expect(bound).toHaveBeenCalledTimes(1);
  });

  it('un resultado incierto reenvía la misma clave y archivo; otro archivo estrena clave', async () => {
    attach
      .mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'))
      .mockResolvedValueOnce({ media, replayed: true });
    await chooseImage();
    await uploadEvidence('player', REQUEST);
    await uploadEvidence('player', REQUEST);
    expect(attach.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
    await chooseImage('player', { uri: 'file:///b.jpg' });
    attach.mockResolvedValueOnce({ media, replayed: false });
    await uploadEvidence('player', REQUEST);
    expect(attach.mock.calls[2][1].key).toBe('key-2');
  });

  it('el canal externo usa solo el token del canal y no la sesión del jugador', async () => {
    attach.mockResolvedValueOnce({ media, replayed: false });
    const withToken = jest
      .spyOn(intake, 'withIntakeToken')
      .mockImplementation((run) => run('intake-token'));
    await chooseImage('intake');
    await uploadEvidence('intake', REQUEST);
    expect(withToken).toHaveBeenCalledTimes(1);
    expect(bound).not.toHaveBeenCalled();
    expect(attach.mock.calls[0][0]).toBe('intake-token');
    expect(JSON.stringify(attach.mock.calls)).not.toContain('token-ana');
  });

  it('un 429 espera Retry-After y no reenvía antes', async () => {
    attach.mockRejectedValueOnce(new EconomyError('RATE_LIMITED', 429, 30));
    await chooseImage();
    await uploadEvidence('player', REQUEST);
    await uploadEvidence('player', REQUEST);
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('no permite elegir un sexto documento', async () => {
    attach.mockResolvedValue({ media, replayed: false });
    for (let index = 0; index < 5; index += 1) {
      await chooseImage('player', { uri: `file:///f${index}.jpg` });
      await uploadEvidence('player', REQUEST);
    }
    (launchImageLibraryAsync as jest.Mock).mockClear();
    await pickEvidence('player', REQUEST, 'image');
    expect(launchImageLibraryAsync).not.toHaveBeenCalled();
  });

  it('un PDF se pide con el selector de documentos', async () => {
    (getDocumentAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///x.pdf', name: 'x.pdf', size: 1000 }],
    });
    attach.mockResolvedValueOnce({
      media: { ...media, tipoContenido: 'application/pdf' },
      replayed: false,
    });
    await pickEvidence('player', REQUEST, 'pdf');
    await uploadEvidence('player', REQUEST);
    expect(attach.mock.calls[0][1].file).toEqual({
      uri: 'file:///x.pdf',
      name: 'x.pdf',
      type: 'application/pdf',
    });
  });

  it('cambiar de sesión descarta la selección y lo que venía en camino', async () => {
    let finish: (value: unknown) => void = () => undefined;
    attach.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await chooseImage();
    const sending = uploadEvidence('player', REQUEST);
    resetSessionForTests();
    startSessionForTests(liveSession('beto'));
    finish({ media, replayed: false });
    await sending;
    attach.mockResolvedValueOnce({ media, replayed: false });
    await uploadEvidence('player', REQUEST);
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('quitar la selección olvida la clave', async () => {
    await chooseImage();
    discardEvidenceSelection('player', REQUEST);
    await uploadEvidence('player', REQUEST);
    expect(attach).not.toHaveBeenCalled();
  });
});
