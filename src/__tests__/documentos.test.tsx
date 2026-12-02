import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import Perfil from '@/app/(tabs)/perfil';
import Documentos from '@/app/documentos';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import {
  createMyAcceptance,
  getCurrentLegalDocuments,
  listMyAcceptances,
  type LegalAcceptance,
} from '@/data/legal-api';
import { resetLegalDocumentsForTests } from '@/data/legal-documents-store';
import { getProfile } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import type { RegistrationDocuments } from '@/data/registration-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';
import { profileRead, sampleProfile } from '@/test-utils/profile';

let mockKeys = 0;
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/data/economy-api', () => ({
  ...jest.requireActual('@/data/economy-api'),
  getEconomy: jest.fn(),
  getProgress: jest.fn(),
}));
jest.mock('@/data/profile-api', () => ({
  ...jest.requireActual('@/data/profile-api'),
  getProfile: jest.fn(),
}));
jest.mock('@/data/legal-api', () => ({
  ...jest.requireActual('@/data/legal-api'),
  getCurrentLegalDocuments: jest.fn(),
  listMyAcceptances: jest.fn(),
  createMyAcceptance: jest.fn(),
}));

const current = jest.mocked(getCurrentLegalDocuments);
const list = jest.mocked(listMyAcceptances);
const create = jest.mocked(createMyAcceptance);
const NOW = Date.parse('2026-11-29T18:00:00Z');

function documents(version: string): RegistrationDocuments {
  const document = (id: string, text: string) => ({
    id,
    version,
    contenidoMarkdown: `# ${text}\n\nTexto publicado en el servidor para la versión ${version}.`,
    finalidades: [{ id: 'cuenta', descripcion: 'Cuenta', necesaria: true }],
    publicadoEn: '2026-11-01T12:00:00Z',
    requiereNuevaAceptacion: true,
  });
  return {
    terminos: document(`terms-${version}`, 'Términos del servidor'),
    avisoPrivacidad: document(`notice-${version}`, 'Aviso del servidor'),
  };
}

function accepted(id: string, version: string, ip: string | null = '192.0.2.10'): LegalAcceptance {
  return {
    id,
    acceptedAt: '2026-11-15T19:00:00Z',
    ip,
    termsVersionId: `terms-${version}`,
    noticeVersionId: `notice-${version}`,
    purposeIds: ['cuenta'],
  };
}

describe('Perfil: documentos y aceptaciones', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    current.mockReset();
    list.mockReset();
    create.mockReset();
    mockKeys = 0;
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getProfile).mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    startSessionForTests(liveSession('ana'));
    resetLegalDocumentsForTests();
  });
  afterEach(() => jest.restoreAllMocks());

  it('Perfil ofrece la entrada y navega a la pantalla', async () => {
    await render(<Perfil />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Documentos legales' }));
    expect(router.push).toHaveBeenCalledWith('/documentos');
  });

  it('muestra las versiones vigentes y abre el texto que entrega el servidor', async () => {
    current.mockResolvedValue(documents('2026.11'));
    list.mockResolvedValue({ items: [accepted('a1', '2026.11')], nextCursor: null });
    await render(<Documentos />);

    expect(await screen.findByText('Aceptaste las versiones vigentes.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: /Leer Términos y condiciones, versión 2026.11/ }));

    expect(await screen.findByText('Términos del servidor')).toBeOnTheScreen();
    expect(screen.getByText('Texto publicado en el servidor para la versión 2026.11.')).toBeOnTheScreen();
    expect(screen.queryByRole('checkbox')).not.toBeOnTheScreen();
  });

  it('el historial muestra fecha, versión e IP registrada por el servidor, o su depuración', async () => {
    current.mockResolvedValue(documents('v2'));
    list.mockResolvedValue({
      items: [accepted('a2', 'v2'), accepted('a1', 'v1', null)],
      nextCursor: null,
    });
    await render(<Documentos />);

    expect(await screen.findAllByText(/15 nov 2026/)).toHaveLength(2);
    expect(screen.getByText('Versiones vigentes')).toBeOnTheScreen();
    expect(screen.getByText('Versiones anteriores')).toBeOnTheScreen();
    expect(screen.getByText('IP registrada: 192.0.2.10')).toBeOnTheScreen();
    expect(screen.getByText('IP depurada conforme a la retención')).toBeOnTheScreen();
  });

  it('carga más del historial con el cursor', async () => {
    current.mockResolvedValue(documents('v2'));
    list.mockResolvedValueOnce({ items: [accepted('a2', 'v2')], nextCursor: 'c2' });
    await render(<Documentos />);
    list.mockResolvedValueOnce({ items: [accepted('a1', 'v1')], nextCursor: null });

    await fireEvent.press(await screen.findByRole('button', { name: 'Cargar más aceptaciones' }));

    expect(list).toHaveBeenLastCalledWith('token-ana', { limit: 20, cursor: 'c2' });
    expect(await screen.findByText('Versiones anteriores')).toBeOnTheScreen();
  });

  it('un error del historial se reintenta; sin aceptaciones lo dice', async () => {
    current.mockResolvedValue(documents('v2'));
    list.mockRejectedValueOnce(new EconomyError('NETWORK_ERROR'));
    await render(<Documentos />);

    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Todavía no hay aceptaciones registradas.')).toBeOnTheScreen();
  });

  it('con versiones nuevas pide las dos casillas y registra la aceptación', async () => {
    current.mockResolvedValue(documents('v3'));
    list.mockResolvedValueOnce({ items: [accepted('a2', 'v2')], nextCursor: null });
    await render(<Documentos />);

    const accept = await screen.findByRole('button', { name: 'Aceptar versiones vigentes' });
    expect(accept).toBeDisabled();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    await fireEvent.press(boxes[0]);
    await fireEvent.press(boxes[1]);

    create.mockResolvedValue({ acceptance: accepted('a3', 'v3'), replayed: false });
    list.mockResolvedValueOnce({ items: [accepted('a3', 'v3'), accepted('a2', 'v2')], nextCursor: null });
    await fireEvent.press(accept);

    expect(create).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Aceptación registrada')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Entendido' }));
    expect(await screen.findByText('Aceptaste las versiones vigentes.')).toBeOnTheScreen();
  });

  it('si se publicó otra versión durante el flujo, avisa y presenta la nueva sin aceptarla', async () => {
    current.mockResolvedValueOnce(documents('v3'));
    list.mockResolvedValue({ items: [accepted('a2', 'v2')], nextCursor: null });
    await render(<Documentos />);
    for (const box of await screen.findAllByRole('checkbox')) await fireEvent.press(box);

    create.mockRejectedValueOnce(new EconomyError('LEGAL_VERSION_OUTDATED', 409));
    current.mockResolvedValueOnce(documents('v4'));
    await fireEvent.press(screen.getByRole('button', { name: 'Aceptar versiones vigentes' }));

    expect(await screen.findByText('Se publicó una versión nueva')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Revisar' }));
    expect(
      await screen.findByRole('button', { name: /Leer Términos y condiciones, versión v4/ }),
    ).toBeOnTheScreen();
    for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('sin sesión del servidor no inventa documentos ni historial', async () => {
    resetSessionForTests();
    resetLegalDocumentsForTests();
    await render(<Documentos />);

    expect(screen.getByText('Modo demostración')).toBeOnTheScreen();
    expect(current).not.toHaveBeenCalled();
  });
});
