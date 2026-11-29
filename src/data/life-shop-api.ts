import {
  apiRequest,
  count,
  EconomyError,
  instant,
  parseEconomy,
  record,
  text,
  type Economy,
} from '@/data/economy-api';

export const lifePackageIds = ['VIDA_1', 'VIDAS_3', 'VIDAS_5'] as const;
export type LifePackageId = (typeof lifePackageIds)[number];

export const lifePackageBlocks = [
  'SALDO_INSUFICIENTE',
  'LIMITE_VIDAS',
  'SANCION',
  'ACEPTACION_REQUERIDA',
  'PRIVACIDAD',
  'EDAD_NO_ADMITIDA',
] as const;
export type LifePackageBlock = (typeof lifePackageBlocks)[number];

/** `LifePackage` of the contract: price, availability and why it is blocked. */
export type LifePackage = {
  id: LifePackageId;
  vidas: number;
  costoGemas: number;
  disponible: boolean;
  motivosBloqueo: LifePackageBlock[];
};
export type LifePackages = { paquetes: LifePackage[]; economia: Economy };

/** `LifePurchase`: the receipt, with the economy confirmed at purchase time. */
export type LifePurchase = {
  id: string;
  paqueteId: LifePackageId;
  vidasAgregadas: number;
  gemasGastadas: number;
  creadaEn: string;
  economia: Economy;
};

function packageId(value: unknown): LifePackageId {
  if (!lifePackageIds.includes(value as LifePackageId)) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return value as LifePackageId;
}

function lifePackage(value: unknown): LifePackage {
  const { id, vidas, costoGemas, disponible, motivosBloqueo } = record(value);
  if (
    typeof disponible !== 'boolean' ||
    !Array.isArray(motivosBloqueo) ||
    !motivosBloqueo.every((block) => lifePackageBlocks.includes(block as LifePackageBlock))
  ) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return {
    id: packageId(id),
    vidas: count(vidas, 5),
    costoGemas: count(costoGemas),
    disponible,
    motivosBloqueo: motivosBloqueo as LifePackageBlock[],
  };
}

function lifePurchase(value: unknown): LifePurchase {
  const { id, paqueteId, vidasAgregadas, gemasGastadas, creadaEn, economia } = record(value);
  return {
    id: text(id),
    paqueteId: packageId(paqueteId),
    vidasAgregadas: count(vidasAgregadas, 5),
    gemasGastadas: count(gemasGastadas),
    creadaEn: instant(creadaEn),
    economia: parseEconomy(economia),
  };
}

/** GET /shop/life-packages: the three packages with availability and the current economy. */
export async function getLifePackages(token: string): Promise<LifePackages> {
  const { paquetes, economia } = record((await apiRequest('/shop/life-packages', token)).value);
  if (!Array.isArray(paquetes)) throw new EconomyError('UNEXPECTED_RESPONSE');
  return { paquetes: paquetes.map(lifePackage), economia: parseEconomy(economia) };
}

/**
 * POST /me/life-purchases. `key` identifies one purchase intent: every retry
 * of that intent sends the same key, and the server answers a replay with the
 * original receipt (`replayed: true`) instead of charging again.
 */
export async function purchaseLives(
  token: string,
  paqueteId: LifePackageId,
  key: string,
): Promise<{ receipt: LifePurchase; replayed: boolean }> {
  const response = await apiRequest('/me/life-purchases', token, {
    method: 'POST',
    body: { paqueteId },
    idempotencyKey: key,
  });
  if (response.status !== 201) throw new EconomyError('UNEXPECTED_RESPONSE');
  return {
    receipt: lifePurchase(response.value),
    replayed: response.headers.get('Idempotency-Replayed') === 'true',
  };
}

/** GET /me/life-purchases/{purchaseId}: a receipt of the signed-in player. */
export async function getLifePurchase(token: string, purchaseId: string): Promise<LifePurchase> {
  return lifePurchase(
    (await apiRequest(`/me/life-purchases/${encodeURIComponent(purchaseId)}`, token)).value,
  );
}

/**
 * What a failed purchase attempt means for its intent:
 * - `uncertain`: the server may have charged (timeout, network, 5xx, in progress,
 *   an unreadable 2xx). Retry with the same key; never report a failure.
 * - `waiting`: the request was refused before the purchase ran (rate limit,
 *   session, configuration). Keep the intent and retry later with the same key.
 * - `rejected`: a final answer. The intent is closed.
 */
export type PurchaseFailure = 'uncertain' | 'waiting' | 'rejected';

export function classifyPurchaseFailure(error: EconomyError): PurchaseFailure {
  switch (error.code) {
    case 'NETWORK_ERROR':
    case 'REQUEST_IN_PROGRESS':
    case 'UNEXPECTED_RESPONSE':
    case 'INTERNAL_ERROR':
    case 'SERVER_UNAVAILABLE':
      return 'uncertain';
    case 'RATE_LIMITED':
    case 'AUTHENTICATION_REQUIRED':
    case 'API_CONFIGURATION_INVALID':
      return 'waiting';
    default:
      return error.status !== undefined && error.status >= 500 ? 'uncertain' : 'rejected';
  }
}
