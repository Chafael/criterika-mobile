import type { CollectionCard, CollectionStage } from '@/data/collection-api';

/** "sin obtener" or "obtenida, etapa N de 3", straight from the server's fields. */
export function cardStatus(card: CollectionCard): string {
  if (!card.obtenida) return 'sin obtener';
  return `obtenida, etapa ${card.etapaActual} de ${card.evoluciones.length}`;
}

/**
 * State of one stage. `disponible` is structural only (it does not check the
 * balance or purchase permission), so it reads "siguiente etapa", never "puedes comprar".
 */
export function stageStatus(stage: CollectionStage): 'obtenida' | 'siguiente etapa' | 'bloqueada' {
  if (stage.obtenida) return 'obtenida';
  return stage.disponible ? 'siguiente etapa' : 'bloqueada';
}
