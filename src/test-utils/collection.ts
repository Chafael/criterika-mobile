import type { CollectionCard, CollectionStage } from '@/data/collection-api';

export { deferred } from '@/test-utils/dictionary';

const COSTS = [150, 300, 500];

function mediaId(prefix: string, n: number) {
  return `${prefix.padEnd(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/**
 * Fictitious card shaped like the `CardView` schema. An acquired card starts
 * at stage 0 (base image); `etapaActual` decides
 * which stages are acquired; only acquired cards and stages carry media ids.
 */
export function sampleCard(
  n: number,
  { obtenida = false, etapaActual = 0, ...overrides }: Partial<CollectionCard> = {},
): CollectionCard {
  const evoluciones = COSTS.map(
    (costoGemas, index): CollectionStage => {
      const etapa = index + 1;
      const owned = obtenida && etapa <= etapaActual;
      return {
        etapa,
        costoGemas,
        obtenida: owned,
        disponible: obtenida && etapa === etapaActual + 1,
        imagenMediaId: owned ? mediaId(`e${etapa}`, n) : null,
      };
    },
  );
  return {
    id: `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    unidadId: `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    nombre: `Carta ${n}`,
    descripcion: `Descripción de prueba ${n}.`,
    obtenida,
    imagenBaseMediaId: obtenida ? mediaId('b', n) : null,
    etapaActual,
    evoluciones,
    ...overrides,
  };
}

/** A page as `GET /collection/cards` returns it. */
export function samplePage(items: CollectionCard[], nextCursor: string | null = null) {
  return { items, nextCursor };
}
