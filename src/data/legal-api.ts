import { apiRequest, EconomyError, instant, record } from '@/data/economy-api';
import {
  getRegistrationDocuments,
  necessaryPurposeIds,
  RegistrationError,
  type RegistrationAcceptance,
  type RegistrationDocuments,
} from '@/data/registration-api';

/**
 * One acceptance of the account as GET /me/acceptances returns it. The
 * server sets the date and the IP; the IP is null once retention purges it.
 */
export type LegalAcceptance = {
  id: string;
  acceptedAt: string;
  ip: string | null;
  termsVersionId: string;
  noticeVersionId: string;
  purposeIds: string[];
};
export type LegalAcceptancesPage = { items: LegalAcceptance[]; nextCursor: string | null };
/** Same body as the registration acceptance: two checkboxes and the necessary purposes. */
export type AcceptanceBody = RegistrationAcceptance;

function acceptance(value: unknown): LegalAcceptance {
  const item = record(value);
  if (
    typeof item.id !== 'string' ||
    (item.ip !== null && typeof item.ip !== 'string') ||
    typeof item.terminosVersionId !== 'string' ||
    typeof item.avisoVersionId !== 'string' ||
    !Array.isArray(item.consienteFinalidadesIds) ||
    !item.consienteFinalidadesIds.every((id) => typeof id === 'string')
  )
    throw new EconomyError('UNEXPECTED_RESPONSE');
  return {
    id: item.id,
    acceptedAt: instant(item.aceptadaEn),
    ip: item.ip,
    termsVersionId: item.terminosVersionId,
    noticeVersionId: item.avisoVersionId,
    purposeIds: item.consienteFinalidadesIds as string[],
  };
}

/** GET /me/acceptances, newest first. The cursor is opaque and only valid for this query. */
export async function listMyAcceptances(
  token: string,
  page: { limit: number; cursor?: string },
): Promise<LegalAcceptancesPage> {
  const query = new URLSearchParams({ limit: String(page.limit) });
  if (page.cursor) query.set('cursor', page.cursor);
  const { value } = await apiRequest(`/me/acceptances?${query}`, token);
  const { items, nextCursor } = record(value);
  if (!Array.isArray(items) || (nextCursor !== null && typeof nextCursor !== 'string'))
    throw new EconomyError('UNEXPECTED_RESPONSE');
  return { items: items.map(acceptance), nextCursor };
}

/**
 * POST /me/acceptances. Never sends a date or an IP: the server takes them
 * from the connection. The same intent always reuses its key and body.
 */
export async function createMyAcceptance(
  token: string,
  input: { key: string; body: AcceptanceBody },
): Promise<{ acceptance: LegalAcceptance; replayed: boolean }> {
  const { value, headers } = await apiRequest('/me/acceptances', token, {
    method: 'POST',
    idempotencyKey: input.key,
    body: input.body,
  });
  return {
    acceptance: acceptance(value),
    replayed: headers.get('Idempotency-Replayed') === 'true',
  };
}

/**
 * Current Terms and Privacy Notice through the public client of registration.
 * Its errors become the common API error so Perfil shows them the same way.
 */
export async function getCurrentLegalDocuments(): Promise<RegistrationDocuments> {
  try {
    return await getRegistrationDocuments();
  } catch (error) {
    if (error instanceof RegistrationError)
      throw new EconomyError(error.code, undefined, error.retryAfterSeconds);
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
}

/** Body that accepts exactly the documents shown, with the notice's necessary purposes. */
export function acceptanceBody(documents: RegistrationDocuments): AcceptanceBody {
  return {
    terminosVersionId: documents.terminos.id,
    avisoVersionId: documents.avisoPrivacidad.id,
    aceptaTerminos: true,
    reconoceAvisoPresentado: true,
    consienteFinalidadesIds: necessaryPurposeIds(documents),
  };
}
