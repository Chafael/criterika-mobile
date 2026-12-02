import { attachEvidence } from '@/data/media-api';

jest.mock('@/data/api-configuration', () => ({
  resolveApiRoot: () => 'https://api.example.test/api/v1',
}));

const REQUEST = '3f0c7a52-1b6e-4c53-9d0a-6b8f2a1e9c10';
const info = {
  id: '9a1b2c3d-1111-4222-8333-444455556666',
  tipoContenido: 'application/pdf',
  bytes: 10,
  creadoEn: '2026-12-01T18:00:00Z',
  ancho: null,
  alto: null,
};
const file = { uri: 'file:///x.pdf', name: 'x.pdf', type: 'application/pdf' };
function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status < 400,
    status,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}

afterEach(() => jest.restoreAllMocks());

describe('attachEvidence', () => {
  it('envía multipart POST con la credencial recibida, la clave y el campo archivo', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply(201, info, { 'Idempotency-Replayed': 'false' }));
    const result = await attachEvidence('credencial', { requestId: REQUEST, key: 'k1', file });
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.example.test/api/v1/privacy/requests/${REQUEST}/attachments`);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer credencial');
    expect(headers['Idempotency-Key']).toBe('k1');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).has('archivo')).toBe(true);
    expect(result).toEqual({ media: info, replayed: false });
  });

  it('conserva el código y Retry-After de los errores', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '12' }));
    await expect(attachEvidence('t', { requestId: REQUEST, key: 'k', file })).rejects.toMatchObject(
      {
        code: 'RATE_LIMITED',
        retryAfterSeconds: 12,
      },
    );
  });

  it('rechaza una solicitud con identificador mal formado sin llamar a la red', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch');
    await expect(attachEvidence('t', { requestId: 'x', key: 'k', file })).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('una respuesta 200 en lugar de 201 se trata como inesperada', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply(200, info, { 'Idempotency-Replayed': 'false' }));
    await expect(attachEvidence('t', { requestId: REQUEST, key: 'k', file })).rejects.toMatchObject(
      {
        code: 'UNEXPECTED_RESPONSE',
      },
    );
  });
});
