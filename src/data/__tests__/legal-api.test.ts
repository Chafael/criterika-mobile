import { EconomyError } from '@/data/economy-api';
import {
  acceptanceBody,
  createMyAcceptance,
  getCurrentLegalDocuments,
  listMyAcceptances,
} from '@/data/legal-api';
import type { RegistrationDocuments } from '@/data/registration-api';

jest.mock('@/data/registration-api', () => {
  // The public client reads the API address when the module loads.
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const userId = '01900000-0000-7000-8000-0000000000aa';
const termsId = '01900000-0000-7000-8000-000000000010';
const noticeId = '01900000-0000-7000-8000-000000000011';
const key = '01900000-0000-7000-8000-000000000001';
const content = '# Documento\n\nTexto publicado por el servidor con la extensión mínima del contrato.';

const acceptance = {
  id: '01900000-0000-7000-8000-000000000160',
  usuarioId: userId,
  aceptadaEn: '2026-11-15T19:00:00Z',
  ip: '192.0.2.10',
  terminosVersionId: termsId,
  avisoVersionId: noticeId,
  aceptaTerminos: true,
  reconoceAvisoPresentado: true,
  consienteFinalidadesIds: ['cuenta'],
};

function legalDocument(id: string, tipo: string, finalidades: unknown[] = []) {
  return {
    id,
    tipo,
    version: '2026.11',
    contenidoMarkdown: content,
    sha256: 'a'.repeat(64),
    publicadoEn: '2026-11-01T12:00:00Z',
    requiereNuevaAceptacion: true,
    finalidades,
  };
}

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => {
      if (body === undefined) throw new SyntaxError('empty');
      return body;
    },
  } as Response;
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as EconomyError;
  }
  throw new Error('La solicitud no falló.');
}

describe('Cliente legal del perfil', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;
  let fetcher: jest.SpyInstance;

  beforeEach(() => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
    fetcher = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    fetcher.mockRestore();
    process.env.EXPO_PUBLIC_API_URL = original;
  });

  it('lista las aceptaciones propias con GET, límite y cursor codificado, sin caché', async () => {
    fetcher.mockResolvedValue(
      response(200, { items: [acceptance, { ...acceptance, id: 'old', ip: null }], nextCursor: 'c/2' }),
    );

    const page = await listMyAcceptances('token-a', { limit: 20, cursor: 'a+b/c' });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/me/acceptances?limit=20&cursor=a%2Bb%2Fc');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a', 'Cache-Control': 'no-store' });
    expect(page.nextCursor).toBe('c/2');
    expect(page.items[0]).toEqual({
      id: acceptance.id,
      acceptedAt: '2026-11-15T19:00:00Z',
      ip: '192.0.2.10',
      termsVersionId: termsId,
      noticeVersionId: noticeId,
      purposeIds: ['cuenta'],
    });
    // A purged IP stays null: the app never fills it in.
    expect(page.items[1].ip).toBeNull();
  });

  it('rechaza una página que no cumple el contrato', async () => {
    fetcher.mockResolvedValue(response(200, { items: [{ ...acceptance, aceptadaEn: 'ayer' }], nextCursor: null }));
    expect((await failure(listMyAcceptances('t', { limit: 20 }))).code).toBe('UNEXPECTED_RESPONSE');

    fetcher.mockResolvedValue(response(200, { items: 'x', nextCursor: null }));
    expect((await failure(listMyAcceptances('t', { limit: 20 }))).code).toBe('UNEXPECTED_RESPONSE');
  });

  it('registra la aceptación con la clave de la intención y sin fecha ni IP en el cuerpo', async () => {
    fetcher.mockResolvedValue(response(201, acceptance, { 'Idempotency-Replayed': 'true' }));
    const body = {
      terminosVersionId: termsId,
      avisoVersionId: noticeId,
      aceptaTerminos: true as const,
      reconoceAvisoPresentado: true as const,
      consienteFinalidadesIds: ['cuenta'],
    };

    const result = await createMyAcceptance('token-a', { key, body });

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/me/acceptances');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-a', 'Idempotency-Key': key });
    expect(JSON.parse(init.body)).toEqual(body);
    expect(init.body).not.toMatch(/ip|aceptadaEn/i);
    expect(result).toMatchObject({ replayed: true, acceptance: { id: acceptance.id } });
  });

  it('conserva el código contractual de una versión desactualizada', async () => {
    fetcher.mockResolvedValue(response(409, { code: 'LEGAL_VERSION_OUTDATED' }));
    const error = await failure(
      createMyAcceptance('t', {
        key,
        body: {
          terminosVersionId: termsId,
          avisoVersionId: noticeId,
          aceptaTerminos: true,
          reconoceAvisoPresentado: true,
          consienteFinalidadesIds: ['cuenta'],
        },
      }),
    );
    expect(error).toMatchObject({ code: 'LEGAL_VERSION_OUTDATED', status: 409 });
  });

  it('lee los documentos vigentes con el cliente público del registro', async () => {
    fetcher.mockResolvedValue(
      response(200, {
        terminos: legalDocument(termsId, 'TERMINOS'),
        avisoPrivacidad: legalDocument(noticeId, 'AVISO_PRIVACIDAD', [
          { id: 'cuenta', descripcion: 'Operar la cuenta', necesaria: true },
        ]),
      }),
    );

    const documents = await getCurrentLegalDocuments();

    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/v1/legal/documents/current');
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(documents.terminos).toMatchObject({
      id: termsId,
      version: '2026.11',
      publicadoEn: '2026-11-01T12:00:00Z',
      requiereNuevaAceptacion: true,
    });
    expect(documents.avisoPrivacidad.contenidoMarkdown).toBe(content);
  });

  it('traduce los errores del cliente público al error común, con su espera', async () => {
    fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }));
    expect(await failure(getCurrentLegalDocuments())).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 7,
    });
    expect(await failure(getCurrentLegalDocuments())).toBeInstanceOf(EconomyError);

    fetcher.mockRejectedValue(new TypeError('offline'));
    expect((await failure(getCurrentLegalDocuments())).code).toBe('NETWORK_ERROR');
  });

  it('deriva solo las finalidades necesarias del aviso que se acepta', () => {
    const documents: RegistrationDocuments = {
      terminos: { id: termsId, version: '1', contenidoMarkdown: content, finalidades: [] },
      avisoPrivacidad: {
        id: noticeId,
        version: '1',
        contenidoMarkdown: content,
        finalidades: [
          { id: 'cuenta', descripcion: 'Cuenta', necesaria: true },
          { id: 'aprendizaje', descripcion: 'Aprendizaje', necesaria: true },
          { id: 'publicidad', descripcion: 'Opcional', necesaria: false },
        ],
      },
    };

    expect(acceptanceBody(documents)).toEqual({
      terminosVersionId: termsId,
      avisoVersionId: noticeId,
      aceptaTerminos: true,
      reconoceAvisoPresentado: true,
      consienteFinalidadesIds: ['cuenta', 'aprendizaje'],
    });
  });
});
