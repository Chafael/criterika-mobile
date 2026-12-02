import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking } from 'react-native';

import Perfil from '@/app/(tabs)/perfil';
import Privacidad from '@/app/privacidad';
import PrivacidadNueva from '@/app/privacidad-nueva';
import PrivacidadSolicitud from '@/app/privacidad-solicitud';
import { EconomyError, getEconomy, getProgress } from '@/data/economy-api';
import { resetEconomyForTests } from '@/data/economy-store';
import { getCurrentLegalDocuments } from '@/data/legal-api';
import {
  addMyPrivacyMessage,
  createMyPrivacyRequest,
  getMyPrivacyRequest,
  getPrivacyHelp,
  listMyPrivacyRequests,
  type PrivacyCase,
  type PrivacyHelp,
} from '@/data/privacy-api';
import { resetPrivacyForTests } from '@/data/privacy-store';
import { getProfile } from '@/data/profile-api';
import { resetProfileForTests } from '@/data/profile-store';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession, sampleEconomy, sampleProgress } from '@/test-utils/economy';
import { profileRead, sampleProfile } from '@/test-utils/profile';

let mockKeys = 0;
let mockParams: Record<string, string> = {};
jest.mock('@/data/idempotency-key', () => ({ createIdempotencyKey: () => `key-${++mockKeys}` }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
    useLocalSearchParams: () => mockParams,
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
}));
jest.mock('@/data/privacy-api', () => ({
  ...jest.requireActual('@/data/privacy-api'),
  getPrivacyHelp: jest.fn(),
  listMyPrivacyRequests: jest.fn(),
  getMyPrivacyRequest: jest.fn(),
  createMyPrivacyRequest: jest.fn(),
  addMyPrivacyMessage: jest.fn(),
}));

const getHelp = jest.mocked(getPrivacyHelp);
const list = jest.mocked(listMyPrivacyRequests);
const detail = jest.mocked(getMyPrivacyRequest);
const create = jest.mocked(createMyPrivacyRequest);
const message = jest.mocked(addMyPrivacyMessage);
const NOW = Date.parse('2026-11-29T18:00:00Z');

const help: PrivacyHelp = {
  responsible: 'Responsable del servidor',
  contact: 'privacidad@criterika.test',
  identityInstructions: 'Escribe desde el correo de tu cuenta.',
  retentionPolicyUrl: 'https://criterika.test/retencion',
  noticeVersionId: 'notice-1',
};

function privacyCase(change: Partial<PrivacyCase> = {}): PrivacyCase {
  return {
    id: 'p1',
    folio: 'FOLIO-0001',
    type: 'RECTIFICACION',
    state: 'EN_REVISION',
    scope: 'DATOS_ESPECIFICOS',
    description: 'Corrijan mi nombre registrado.',
    createdAt: '2026-11-15T19:00:00Z',
    responseDueAt: '2026-12-05T19:00:00Z',
    executionDueAt: null,
    identityVerified: false,
    resolution: null,
    completedAt: null,
    version: 1,
    corrections: [{ campo: 'NOMBRE', valor: 'Ana María' }],
    purposeIds: [],
    messages: [{ id: 'm1', createdAt: '2026-11-16T10:00:00Z', text: 'Mensaje previo del trámite' }],
    ...change,
  };
}

describe('Perfil: centro de privacidad', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockKeys = 0;
    mockParams = {};
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    resetSessionForTests();
    resetEconomyForTests();
    resetProfileForTests({ retryDelaysMs: [] });
    jest.mocked(getEconomy).mockResolvedValue(sampleEconomy);
    jest.mocked(getProgress).mockResolvedValue(sampleProgress);
    jest.mocked(getProfile).mockResolvedValue(profileRead(sampleProfile('ana', 3)));
    jest.mocked(getCurrentLegalDocuments).mockRejectedValue(new EconomyError('NETWORK_ERROR'));
    startSessionForTests(liveSession('ana'));
    resetPrivacyForTests();
    getHelp.mockResolvedValue(help);
    list.mockResolvedValue({ items: [], nextCursor: null });
  });
  afterEach(() => jest.restoreAllMocks());

  it('Perfil ofrece la entrada y navega al centro', async () => {
    await render(<Perfil />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Privacidad' }));
    expect(router.push).toHaveBeenCalledWith('/privacidad');
  });

  it('muestra responsable, contacto e instrucciones reales y abre la política de conservación', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<Privacidad />);

    expect(await screen.findByText('Responsable del servidor')).toBeOnTheScreen();
    expect(screen.getByText('privacidad@criterika.test')).toBeOnTheScreen();
    expect(screen.getByText('Escribe desde el correo de tu cuenta.')).toBeOnTheScreen();
    expect(screen.getByText('Todavía no tienes solicitudes de privacidad.')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('link', { name: 'Política de conservación' }));
    expect(open).toHaveBeenCalledWith('https://criterika.test/retencion');
  });

  it('un 503 de la ayuda se muestra como servicio no disponible, sin datos inventados', async () => {
    getHelp.mockRejectedValueOnce(new EconomyError('LEGAL_CONFIGURATION_MISSING', 503));
    await render(<Privacidad />);

    expect(
      await screen.findByText('El servicio de privacidad no está disponible por ahora. Intenta más tarde.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/@/)).toBeNull();

    await fireEvent.press(screen.getAllByRole('button', { name: 'Reintentar' })[0]);
    expect(await screen.findByText('Responsable del servidor')).toBeOnTheScreen();
  });

  it('lista las solicitudes propias y abre su detalle', async () => {
    list.mockResolvedValue({ items: [privacyCase()], nextCursor: null });
    await render(<Privacidad />);

    await fireEvent.press(await screen.findByRole('button', { name: /Rectificación, folio FOLIO-0001/ }));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/privacidad-solicitud', params: { id: 'p1' } });

    await fireEvent.press(screen.getByRole('button', { name: 'Nueva solicitud' }));
    expect(router.push).toHaveBeenCalledWith('/privacidad-nueva');
  });

  it('valida por campo, deja corregir y envía la rectificación sin tocar el perfil', async () => {
    create.mockResolvedValue({
      receipt: {
        id: 'p9',
        folio: 'FOLIO-0009',
        state: 'RECIBIDA',
        createdAt: '2026-11-29T18:00:00Z',
        responseDueAt: '2026-12-19T18:00:00Z',
        message: 'Recibida',
      },
      replayed: false,
    });
    await render(<PrivacidadNueva />);

    await fireEvent.press(screen.getByRole('button', { name: 'Enviar solicitud' }));
    expect(screen.getByText('Elige el tipo de solicitud.')).toBeOnTheScreen();
    expect(create).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('radio', { name: /Rectificación/ }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Datos específicos' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Corregir Correo' }));
    await fireEvent.changeText(screen.getByLabelText('Correo correcto'), 'sin-arroba');
    await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Mi correo registrado es otro.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar solicitud' }));
    expect(screen.getByText('Escribe un correo válido.')).toBeOnTheScreen();
    expect(create).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText('Correo correcto'), 'ana@example.test');
    expect(screen.queryByText('Escribe un correo válido.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar solicitud' }));

    expect(create).toHaveBeenCalledWith('token-ana', {
      key: 'key-1',
      body: {
        tipo: 'RECTIFICACION',
        alcance: 'DATOS_ESPECIFICOS',
        descripcion: 'Mi correo registrado es otro.',
        rectificaciones: [{ campo: 'CORREO', valor: 'ana@example.test' }],
      },
    });
    expect(await screen.findByText(/Tu folio es FOLIO-0009/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Ver solicitud' }));
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/privacidad-solicitud', params: { id: 'p9' } });
  });

  it('una fecha de nacimiento futura se marca junto al campo y conserva el resto', async () => {
    await render(<PrivacidadNueva />);

    await fireEvent.press(screen.getByRole('radio', { name: /Rectificación/ }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Datos específicos' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Corregir Fecha de nacimiento' }));
    await fireEvent.changeText(screen.getByLabelText('Fecha de nacimiento correcto'), '2026-11-30');
    await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Mi fecha registrada es otra.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar solicitud' }));

    expect(screen.getByText('La fecha de nacimiento no puede ser futura.')).toBeOnTheScreen();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Fecha de nacimiento correcto').props.value).toBe('2026-11-30');
    expect(screen.getByLabelText('Descripción').props.value).toBe('Mi fecha registrada es otra.');
    expect(screen.getByRole('radio', { name: /Rectificación/ })).toBeChecked();
  });

  it('un 422 del servidor conserva lo escrito para corregirlo', async () => {
    create.mockRejectedValueOnce(new EconomyError('VALIDATION_FAILED', 422));
    await render(<PrivacidadNueva />);

    await fireEvent.press(screen.getByRole('radio', { name: /Acceso/ }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Todos mis datos' }));
    await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Quiero conocer mis datos.');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar solicitud' }));

    expect(await screen.findByText('Revisa tu solicitud')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Corregir' }));
    expect(screen.getByLabelText('Descripción').props.value).toBe('Quiero conocer mis datos.');
  });

  it('muestra estado, plazos y mensajes y envía una aclaración', async () => {
    mockParams = { id: 'p1' };
    detail.mockResolvedValue(privacyCase());
    message.mockResolvedValue({
      message: { id: 'm2', createdAt: '2026-11-29T18:00:00Z', text: 'Mi aclaración' },
      replayed: false,
    });
    await render(<PrivacidadSolicitud />);

    expect(await screen.findByText('En revisión')).toBeOnTheScreen();
    expect(screen.getByText('Mensaje previo del trámite')).toBeOnTheScreen();
    expect(screen.getByText('Nombre: Ana María')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Mensaje para el responsable'), 'Mi aclaración');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar mensaje' }));

    expect(message).toHaveBeenCalledWith('token-ana', { requestId: 'p1', key: 'key-1', text: 'Mi aclaración' });
    expect(detail).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Mensaje para el responsable').props.value).toBe('');
  });

  it('una solicitud completada muestra la resolución y no admite mensajes', async () => {
    mockParams = { id: 'p1' };
    detail.mockResolvedValue(
      privacyCase({
        state: 'COMPLETADA',
        completedAt: '2026-11-25T10:00:00Z',
        resolution: {
          result: 'PROCEDENTE',
          reason: 'Corregimos tu nombre.',
          basis: 'Derecho de rectificación.',
          approvedCorrections: [],
          affectedPurposeIds: [],
          blockedUntil: null,
          retainedData: [],
        },
      }),
    );
    await render(<PrivacidadSolicitud />);

    expect(await screen.findByText('Corregimos tu nombre.')).toBeOnTheScreen();
    expect(screen.getByText('Procedente')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Mensaje para el responsable')).toBeNull();
  });

  it('un expediente ajeno se muestra como no encontrado', async () => {
    mockParams = { id: 'ajeno' };
    detail.mockRejectedValue(new EconomyError('RESOURCE_NOT_FOUND', 404));
    await render(<PrivacidadSolicitud />);

    expect(await screen.findByText('No encontramos esta solicitud en tu cuenta.')).toBeOnTheScreen();
  });
});
