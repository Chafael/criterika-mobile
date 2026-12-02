import { fireEvent, render, screen } from '@testing-library/react-native';

import PrivacidadExterna from '@/app/privacidad-externa';
import PrivacidadExternaNueva from '@/app/privacidad-externa-nueva';
import { resetPrivacyIntakeForTests } from '@/data/privacy-intake-store';
import { resetSessionForTests } from '@/data/session';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => ({}),
}));
let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('@/data/registration-api', () => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
  return jest.requireActual('@/data/registration-api');
});

const INTAKE = 't'.repeat(40);
function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status < 400,
    status,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}
const challenge = {
  id: 'c1',
  expiraEn: new Date(Date.now() + 600_000).toISOString(),
  reenvioDisponibleEn: new Date(Date.now() + 60_000).toISOString(),
  vigenciaSegundos: 600,
  maximoIntentos: 5,
};

beforeEach(() => {
  mockKeys = 0;
  resetSessionForTests();
  resetPrivacyIntakeForTests();
});
afterEach(() => jest.restoreAllMocks());

describe('Canal externo de privacidad', () => {
  it('verifica el correo, lista las solicitudes y usa solo el token del canal', async () => {
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(202, challenge))
      .mockResolvedValueOnce(response(200, { intakeToken: INTAKE, expiresIn: 1800 }))
      .mockResolvedValueOnce(response(200, { items: [], nextCursor: null }));
    await render(<PrivacidadExterna />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ana@example.test');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    await fireEvent.changeText(screen.getByLabelText('Código de seis dígitos'), '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Verificar' }));

    expect(await screen.findByText('Este correo todavía no tiene solicitudes.')).toBeOnTheScreen();
    const list = fetcher.mock.calls[2];
    expect(String(list[0])).toContain('/privacy/requests?limit=20');
    expect(new Headers((list[1] as RequestInit).headers).get('Authorization')).toBe(
      `Bearer ${INTAKE}`,
    );
  });

  it('un código equivocado se explica y permite corregirlo', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response(202, challenge))
      .mockResolvedValueOnce(response(422, { code: 'CODE_INVALID' }));
    await render(<PrivacidadExterna />);
    await fireEvent.changeText(screen.getByLabelText('Correo electrónico'), 'ana@example.test');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar código' }));
    await fireEvent.changeText(screen.getByLabelText('Código de seis dígitos'), '111111');
    await fireEvent.press(screen.getByRole('button', { name: 'Verificar' }));
    expect(await screen.findByText(/El código no es correcto/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Verificar' })).toBeEnabled();
  });

  it('el formulario sin verificar regresa al inicio del canal', async () => {
    const { router } = jest.requireMock('expo-router');
    await render(<PrivacidadExternaNueva />);
    expect(router.dismissTo).toHaveBeenCalledWith('/privacidad-externa');
  });
});
