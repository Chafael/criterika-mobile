import { EconomyError } from '@/data/economy-api';
import {
  addMyPrivacyMessage,
  createMyPrivacyRequest,
  getMyPrivacyRequest,
  getPrivacyHelp,
  listMyPrivacyRequests,
} from '@/data/privacy-api';

jest.mock('@/data/registration-api', () => {
  // The public client reads the API address when the module loads.
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const requestId = '01900000-0000-7000-8000-000000000300';
const key = '01900000-0000-7000-8000-000000000001';

const help = {
  responsable: 'Criterika S.A. de C.V.',
  medioContacto: 'privacidad@criterika.test',
  instruccionesIdentidad: 'Responde desde el correo de tu cuenta.',
  politicaRetencionUrl: 'https://criterika.test/retencion',
  avisoVersionId: '01900000-0000-7000-8000-000000000011',
};

const message = {
  id: '01900000-0000-7000-8000-000000000400',
  creadoEn: '2026-11-20T10:00:00Z',
  mensaje: 'Adjunto la aclaración pedida.',
};

const privacyRequest = {
  id: requestId,
  folio: requestId,
  tipo: 'RECTIFICACION',
  estado: 'EN_REVISION',
  alcance: 'DATOS_ESPECIFICOS',
  descripcion: 'Solicito corregir mi nombre registrado.',
  creadaEn: '2026-11-15T19:00:00Z',
  limiteRespuestaEn: '2026-12-05T19:00:00Z',
  limiteEjecucionEn: null,
  identidadVerificada: false,
  resolucion: null,
  completadaEn: null,
  version: 2,
  rectificacionesSolicitadas: [{ campo: 'NOMBRE', valor: 'Ana María' }],
  finalidadesSolicitadasIds: [],
  mensajes: [message],
};

const receipt = {
  id: requestId,
  folio: requestId,
  estado: 'RECIBIDA',
  creadaEn: '2026-11-15T19:00:00Z',
  limiteRespuestaEn: '2026-12-05T19:00:00Z',
  mensaje: 'Recibimos tu solicitud.',
};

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

describe('Cliente de privacidad del jugador', () => {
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

  describe('GET /privacy/help', () => {
    it('lee la ayuda pública sin enviar el token de la cuenta', async () => {
      fetcher.mockResolvedValue(response(200, help));

      await expect(getPrivacyHelp()).resolves.toEqual({
        responsible: help.responsable,
        contact: help.medioContacto,
        identityInstructions: help.instruccionesIdentidad,
        retentionPolicyUrl: help.politicaRetencionUrl,
        noticeVersionId: help.avisoVersionId,
      });
      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.example.test/api/v1/privacy/help');
      expect(init.headers).not.toHaveProperty('Authorization');
    });

    it('convierte el 503 de configuración faltante en servicio no disponible', async () => {
      fetcher.mockResolvedValue(response(503, { code: 'LEGAL_CONFIGURATION_MISSING' }));

      const error = await failure(getPrivacyHelp());

      expect(error).toBeInstanceOf(EconomyError);
      expect(error).toMatchObject({ code: 'LEGAL_CONFIGURATION_MISSING', status: 503 });
    });

    it('respeta Retry-After de un 429', async () => {
      fetcher.mockResolvedValue(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' }));

      await expect(failure(getPrivacyHelp())).resolves.toMatchObject({
        code: 'RATE_LIMITED',
        retryAfterSeconds: 7,
      });
    });

    it('rechaza una ayuda incompleta en lugar de rellenarla', async () => {
      fetcher.mockResolvedValue(response(200, { ...help, medioContacto: '' }));

      await expect(failure(getPrivacyHelp())).resolves.toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
    });

    it('una caída de red es NETWORK_ERROR', async () => {
      fetcher.mockRejectedValue(new TypeError('Network request failed'));

      await expect(failure(getPrivacyHelp())).resolves.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });

  describe('solicitudes propias', () => {
    it('lista una página con token, límite y cursor', async () => {
      fetcher.mockResolvedValue(response(200, { items: [privacyRequest], nextCursor: 'c2' }));

      const page = await listMyPrivacyRequests('token-ana', { limit: 20, cursor: 'c1' });

      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.example.test/api/v1/me/privacy/requests?limit=20&cursor=c1');
      expect(init.headers).toMatchObject({ Authorization: 'Bearer token-ana' });
      expect(page.nextCursor).toBe('c2');
      expect(page.items[0]).toEqual({
        id: requestId,
        folio: requestId,
        type: 'RECTIFICACION',
        state: 'EN_REVISION',
        scope: 'DATOS_ESPECIFICOS',
        description: privacyRequest.descripcion,
        createdAt: privacyRequest.creadaEn,
        responseDueAt: privacyRequest.limiteRespuestaEn,
        executionDueAt: null,
        identityVerified: false,
        resolution: null,
        completedAt: null,
        version: 2,
        corrections: [{ campo: 'NOMBRE', valor: 'Ana María' }],
        purposeIds: [],
        messages: [{ id: message.id, createdAt: message.creadoEn, text: message.mensaje }],
      });
    });

    it('lee el detalle con la resolución y codifica el identificador', async () => {
      fetcher.mockResolvedValue(
        response(200, {
          ...privacyRequest,
          estado: 'COMPLETADA',
          completadaEn: '2026-11-25T10:00:00Z',
          resolucion: {
            resultado: 'PROCEDENTE',
            motivo: 'Corregimos tu nombre.',
            fundamento: 'Derecho de rectificación.',
            rectificacionesAprobadas: [{ campo: 'NOMBRE', valor: 'Ana María' }],
            finalidadesAfectadasIds: [],
            bloqueoHasta: null,
            datosConservados: [],
          },
        }),
      );

      const detail = await getMyPrivacyRequest('token-ana', 'a/b');

      expect(fetcher.mock.calls[0][0]).toBe('https://api.example.test/api/v1/me/privacy/requests/a%2Fb');
      expect(detail.resolution).toEqual({
        result: 'PROCEDENTE',
        reason: 'Corregimos tu nombre.',
        basis: 'Derecho de rectificación.',
        approvedCorrections: [{ campo: 'NOMBRE', valor: 'Ana María' }],
        affectedPurposeIds: [],
        blockedUntil: null,
        retainedData: [],
      });
    });

    it('un expediente ajeno o inexistente llega como RESOURCE_NOT_FOUND', async () => {
      fetcher.mockResolvedValue(response(404, { code: 'RESOURCE_NOT_FOUND' }));

      await expect(failure(getMyPrivacyRequest('token-ana', requestId))).resolves.toMatchObject({
        code: 'RESOURCE_NOT_FOUND',
        status: 404,
      });
    });

    it('rechaza estados o tipos fuera del contrato', async () => {
      fetcher.mockResolvedValue(response(200, { items: [{ ...privacyRequest, estado: 'OTRO' }], nextCursor: null }));

      await expect(failure(listMyPrivacyRequests('token-ana', { limit: 20 }))).resolves.toMatchObject({
        code: 'UNEXPECTED_RESPONSE',
      });
    });
  });

  describe('POST /me/privacy/requests', () => {
    const body = {
      tipo: 'RECTIFICACION' as const,
      alcance: 'DATOS_ESPECIFICOS' as const,
      descripcion: 'Solicito corregir mi nombre registrado.',
      rectificaciones: [{ campo: 'NOMBRE' as const, valor: 'Ana María' }],
    };

    it('envía el cuerpo tal cual con su clave y lee el acuse', async () => {
      fetcher.mockResolvedValue(response(202, receipt, { 'Idempotency-Replayed': 'true' }));

      const result = await createMyPrivacyRequest('token-ana', { key, body });

      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.example.test/api/v1/me/privacy/requests');
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({ 'Idempotency-Key': key });
      expect(JSON.parse(init.body as string)).toEqual(body);
      expect(result).toEqual({
        receipt: {
          id: requestId,
          folio: requestId,
          state: 'RECIBIDA',
          createdAt: receipt.creadaEn,
          responseDueAt: receipt.limiteRespuestaEn,
          message: receipt.mensaje,
        },
        replayed: true,
      });
    });

    it('expone el conflicto de una cancelación total pendiente', async () => {
      fetcher.mockResolvedValue(response(409, { code: 'PRIVACY_REQUEST_PENDING' }));

      await expect(failure(createMyPrivacyRequest('token-ana', { key, body }))).resolves.toMatchObject({
        code: 'PRIVACY_REQUEST_PENDING',
        status: 409,
      });
    });
  });

  describe('POST /me/privacy/requests/{requestId}/messages', () => {
    it('envía el mensaje con su clave y lee el mensaje guardado', async () => {
      fetcher.mockResolvedValue(response(201, message));

      const result = await addMyPrivacyMessage('token-ana', {
        requestId,
        key,
        text: message.mensaje,
      });

      const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`https://api.example.test/api/v1/me/privacy/requests/${requestId}/messages`);
      expect(init.headers).toMatchObject({ 'Idempotency-Key': key });
      expect(JSON.parse(init.body as string)).toEqual({ mensaje: message.mensaje });
      expect(result).toEqual({
        message: { id: message.id, createdAt: message.creadoEn, text: message.mensaje },
        replayed: false,
      });
    });

    it('un expediente cerrado es STATE_CONFLICT', async () => {
      fetcher.mockResolvedValue(response(409, { code: 'STATE_CONFLICT' }));

      await expect(
        failure(addMyPrivacyMessage('token-ana', { requestId, key, text: 'Hola' })),
      ).resolves.toMatchObject({ code: 'STATE_CONFLICT' });
    });
  });
});
