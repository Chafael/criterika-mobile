import * as registrationApi from '@/data/registration-api';
import { RegistrationError } from '@/data/registration-api';
import {
  getPrivacyIntake,
  leavePrivacyIntake,
  loadExternalStatuses,
  loadMoreExternalStatuses,
  openExternalStatus,
  resendIntakeCode,
  resetPrivacyIntakeForTests,
  startIntake,
  submitExternalRequest,
  verifyIntakeCode,
} from '@/data/privacy-intake-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));

const NOW = Date.parse('2026-12-01T18:00:00Z');
const challenge = (id = 'c1') => ({
  id,
  expiraEn: '2026-12-01T18:10:00Z',
  reenvioDisponibleEn: '2026-12-01T18:01:00Z',
  vigenciaSegundos: 600,
  maximoIntentos: 5,
});
const status = (id: string) => ({
  id,
  folio: `F-${id}`,
  tipo: 'ACCESO',
  estado: 'RECIBIDA',
  creadaEn: '2026-12-01T18:00:00Z',
  limiteRespuestaEn: '2026-12-20T18:00:00Z',
  limiteEjecucionEn: null,
  mensaje: 'Recibida.',
});
const receipt = {
  id: 'r1',
  folio: 'F-r1',
  estado: 'RECIBIDA',
  creadaEn: '2026-12-01T18:00:00Z',
  limiteRespuestaEn: '2026-12-20T18:00:00Z',
  mensaje: 'Solicitud recibida.',
};
const body = {
  nombreSolicitante: 'Ana Pérez',
  tipo: 'ACCESO' as const,
  alcance: 'TODOS_MIS_DATOS' as const,
  descripcion: 'Quiero conocer mis datos.',
};
const INTAKE = 'i'.repeat(40);

describe('Canal externo de privacidad', () => {
  let request: jest.SpyInstance;

  async function verified() {
    request
      .mockResolvedValueOnce(challenge())
      .mockResolvedValueOnce({ intakeToken: INTAKE, expiresIn: 1800 });
    await startIntake('ana@example.test');
    await verifyIntakeCode('123456');
  }

  beforeEach(() => {
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    resetPrivacyIntakeForTests();
    request = jest.spyOn(registrationApi, 'authRequest');
  });
  afterEach(() => jest.restoreAllMocks());

  it('un correo mal escrito no se envía', async () => {
    await startIntake('sin-arroba');
    expect(request).not.toHaveBeenCalled();
    expect(getPrivacyIntake().start).toEqual({
      status: 'failed',
      problem: 'invalid',
      retryAt: null,
    });
  });

  it('pide el código con su clave y pasa al paso del código', async () => {
    request.mockResolvedValueOnce(challenge());
    await startIntake(' ana@example.test ');
    expect(request).toHaveBeenCalledWith('/privacy/intake-challenges', {
      key: 'key-1',
      data: { correo: 'ana@example.test' },
    });
    expect(getPrivacyIntake()).toMatchObject({ stage: 'code', email: 'ana@example.test' });
    expect(getPrivacyIntake().challenge?.id).toBe('c1');
  });

  it('un resultado incierto reenvía la misma clave; un límite respeta Retry-After', async () => {
    request.mockRejectedValueOnce(new RegistrationError('NETWORK_ERROR', true));
    await startIntake('ana@example.test');
    expect(getPrivacyIntake().start).toMatchObject({ status: 'failed', problem: 'uncertain' });
    request.mockRejectedValueOnce(new RegistrationError('RATE_LIMITED', false, 30));
    await startIntake('ana@example.test');
    expect(request.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-1']);
    expect(getPrivacyIntake().start).toEqual({
      status: 'failed',
      problem: 'rate-limited',
      retryAt: NOW + 30_000,
    });
    await startIntake('ana@example.test');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('el código debe tener seis dígitos; uno equivocado permite probar otro con otra clave', async () => {
    request.mockResolvedValueOnce(challenge());
    await startIntake('ana@example.test');
    await verifyIntakeCode('12ab');
    expect(request).toHaveBeenCalledTimes(1);
    request.mockRejectedValueOnce(new RegistrationError('CODE_INVALID'));
    await verifyIntakeCode('111111');
    expect(getPrivacyIntake().verify).toMatchObject({ status: 'failed', problem: 'wrong-code' });
    request.mockResolvedValueOnce({ intakeToken: INTAKE, expiresIn: 1800 });
    await verifyIntakeCode('222222');
    expect(request.mock.calls.map((call) => call[1].key)).toEqual(['key-1', 'key-2', 'key-3']);
    expect(getPrivacyIntake().stage).toBe('verified');
  });

  it('reenviar el código cambia de desafío y descarta la clave del código anterior', async () => {
    request.mockResolvedValueOnce(challenge('c1')).mockResolvedValueOnce(challenge('c2'));
    await startIntake('ana@example.test');
    await resendIntakeCode();
    expect(request).toHaveBeenLastCalledWith('/privacy/intake-challenges/c1/resend', {
      key: 'key-2',
    });
    expect(getPrivacyIntake().challenge?.id).toBe('c2');
  });

  it('un desafío cerrado (404) pide empezar de nuevo desde el correo', async () => {
    request.mockResolvedValueOnce(challenge());
    await startIntake('ana@example.test');
    request.mockRejectedValueOnce(new RegistrationError('RESOURCE_NOT_FOUND'));
    await verifyIntakeCode('123456');
    expect(getPrivacyIntake().verify).toMatchObject({
      status: 'failed',
      problem: 'challenge-closed',
    });
  });

  it('con el token envía solo la credencial del canal, nunca la sesión del jugador', async () => {
    await verified();
    request
      .mockResolvedValueOnce({ items: [status('a')], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [status('a'), status('b')], nextCursor: null })
      .mockResolvedValueOnce(status('a'))
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce({ items: [], nextCursor: null });
    await loadExternalStatuses();
    await loadMoreExternalStatuses();
    await openExternalStatus('a');
    await submitExternalRequest(body);

    const calls = request.mock.calls.slice(2);
    expect(calls.map((call) => call[0])).toEqual([
      '/privacy/requests?limit=20',
      '/privacy/requests?limit=20&cursor=next',
      '/privacy/requests/a',
      '/privacy/requests',
      '/privacy/requests?limit=20',
    ]);
    for (const call of calls) expect(call[1].token).toBe(INTAKE);
    expect(JSON.stringify(request.mock.calls)).not.toContain('token-ana');
    expect(calls[3][1]).toMatchObject({ key: 'key-3', data: body });
    expect(getPrivacyIntake().list.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(getPrivacyIntake().detail.value?.folio).toBe('F-a');
    expect(getPrivacyIntake().created?.folio).toBe('F-r1');
  });

  it('la misma solicitud conserva su clave tras un resultado incierto y un 409 se explica', async () => {
    await verified();
    request.mockRejectedValueOnce(new RegistrationError('NETWORK_ERROR', true));
    await submitExternalRequest(body);
    request.mockRejectedValueOnce(new RegistrationError('PRIVACY_REQUEST_PENDING'));
    await submitExternalRequest(body);
    expect(request.mock.calls.slice(2).map((call) => call[1].key)).toEqual(['key-3', 'key-3']);
    expect(getPrivacyIntake().create).toMatchObject({ status: 'failed', problem: 'pending' });
    expect(getPrivacyIntake().created).toBeNull();
  });

  it('un token rechazado por el servidor termina la verificación y lo explica', async () => {
    await verified();
    request.mockRejectedValueOnce(new RegistrationError('AUTHENTICATION_REQUIRED'));
    await loadExternalStatuses();
    expect(getPrivacyIntake()).toMatchObject({
      stage: 'email',
      notice: 'token-expired',
      email: 'ana@example.test',
    });
    await loadExternalStatuses();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('un token vencido por tiempo no se envía', async () => {
    await verified();
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 1800 * 1000);
    await loadExternalStatuses();
    expect(request).toHaveBeenCalledTimes(2);
    expect(getPrivacyIntake()).toMatchObject({ stage: 'email', notice: 'token-expired' });
  });

  it('salir del canal borra el token y descarta lo que aún viene en camino', async () => {
    await verified();
    let finish: (value: unknown) => void = () => undefined;
    request.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const loading = loadExternalStatuses();
    leavePrivacyIntake();
    finish({ items: [status('a')], nextCursor: null });
    await loading;
    expect(getPrivacyIntake().list.items).toEqual([]);
    expect(getPrivacyIntake().stage).toBe('email');
    await loadExternalStatuses();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('una respuesta con otra forma se rechaza como incierta', async () => {
    request.mockResolvedValueOnce({ id: 'c1' });
    await startIntake('ana@example.test');
    expect(getPrivacyIntake().start).toMatchObject({ status: 'failed', problem: 'uncertain' });
    expect(getPrivacyIntake().stage).toBe('email');
  });
});
