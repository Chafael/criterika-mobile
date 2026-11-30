import { parseCollectionCard, type CollectionCard } from '@/data/collection-api';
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

export { classifyPurchaseFailure, type PurchaseFailure } from '@/data/life-shop-api';

/** `EvolutionPurchase`: the receipt, with the card and economy confirmed at purchase time. */
export type EvolutionPurchase = {
  id: string;
  cartaId: string;
  etapa: number;
  gemasGastadas: number;
  creadaEn: string;
  carta: CollectionCard;
  economia: Economy;
};

function stageNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return value;
}

function evolutionPurchase(value: unknown): EvolutionPurchase {
  const { id, cartaId, etapa, gemasGastadas, creadaEn, carta, economia } = record(value);
  let card: CollectionCard;
  try {
    card = parseCollectionCard(carta);
  } catch {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  const receipt = {
    id: text(id),
    cartaId: text(cartaId),
    etapa: stageNumber(etapa),
    gemasGastadas: count(gemasGastadas, 500),
    creadaEn: instant(creadaEn),
    carta: card,
    economia: parseEconomy(economia),
  };
  if (card.id !== receipt.cartaId) throw new EconomyError('UNEXPECTED_RESPONSE');
  return receipt;
}

/**
 * POST /collection/cards/{cardId}/evolutions. `key` identifies one purchase
 * intent: every retry sends the same key and the server answers a replay with
 * the original receipt. A receipt for another card or stage is not a
 * confirmation of this intent.
 */
export async function purchaseEvolution(
  token: string,
  cardId: string,
  etapa: number,
  key: string,
): Promise<{ receipt: EvolutionPurchase; replayed: boolean }> {
  const response = await apiRequest(
    `/collection/cards/${encodeURIComponent(cardId)}/evolutions`,
    token,
    { method: 'POST', body: { etapa }, idempotencyKey: key },
  );
  if (response.status !== 201) throw new EconomyError('UNEXPECTED_RESPONSE');
  const receipt = evolutionPurchase(response.value);
  if (receipt.cartaId !== cardId || receipt.etapa !== etapa) {
    throw new EconomyError('UNEXPECTED_RESPONSE');
  }
  return { receipt, replayed: response.headers.get('Idempotency-Replayed') === 'true' };
}

/** GET /me/evolution-purchases/{purchaseId}: a receipt of the signed-in player (404 otherwise). */
export async function getEvolutionPurchase(
  token: string,
  purchaseId: string,
): Promise<EvolutionPurchase> {
  return evolutionPurchase(
    (await apiRequest(`/me/evolution-purchases/${encodeURIComponent(purchaseId)}`, token)).value,
  );
}
