import type { Economy } from '@/data/economy-api';
import type { LifePackages, LifePurchase } from '@/data/life-shop-api';
import { sampleEconomy } from '@/test-utils/economy';

/** Economy with 2 of 5 lives and 450 gems: VIDAS_5 is over the cap. */
export const shopEconomy: Economy = {
  ...sampleEconomy,
  gemas: 450,
  vidas: { totales: 2, disponibles: 2, reservadas: 0, maximo: 5, proximaRegeneracionEn: null },
};

export const samplePackages: LifePackages = {
  paquetes: [
    { id: 'VIDA_1', vidas: 1, costoGemas: 100, disponible: true, motivosBloqueo: [] },
    { id: 'VIDAS_3', vidas: 3, costoGemas: 150, disponible: true, motivosBloqueo: [] },
    {
      id: 'VIDAS_5',
      vidas: 5,
      costoGemas: 250,
      disponible: false,
      motivosBloqueo: ['LIMITE_VIDAS'],
    },
  ],
  economia: shopEconomy,
};

/** Receipt of VIDA_1 with the economy the server confirmed: 350 gems, 3 lives. */
export const sampleReceipt: LifePurchase = {
  id: 'c0000000-0000-4000-8000-000000000001',
  paqueteId: 'VIDA_1',
  vidasAgregadas: 1,
  gemasGastadas: 100,
  creadaEn: '2026-11-15T19:10:00Z',
  economia: {
    ...shopEconomy,
    gemas: 350,
    vidas: { totales: 3, disponibles: 3, reservadas: 0, maximo: 5, proximaRegeneracionEn: null },
    calculadaEn: '2026-11-15T19:10:00Z',
  },
};
