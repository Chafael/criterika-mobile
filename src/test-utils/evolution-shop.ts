import type { EvolutionPurchase } from '@/data/evolution-shop-api';
import { sampleCard } from '@/test-utils/collection';
import { shopEconomy } from '@/test-utils/life-shop';

/** Card 1 acquired at stage 0: stage 1 (150 gems) is the next one. */
export const evolvableCard = sampleCard(1, { obtenida: true, etapaActual: 0 });

/** Receipt of stage 1 of card 1, with the economy the server confirmed: 300 gems. */
export const sampleEvolutionReceipt: EvolutionPurchase = {
  id: 'e7000000-0000-4000-8000-000000000001',
  cartaId: evolvableCard.id,
  etapa: 1,
  gemasGastadas: 150,
  creadaEn: '2026-11-29T18:00:00Z',
  carta: sampleCard(1, { obtenida: true, etapaActual: 1 }),
  economia: { ...shopEconomy, gemas: 300, calculadaEn: '2026-11-29T18:00:00Z' },
};
