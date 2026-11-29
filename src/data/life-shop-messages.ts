import type { AlertContent } from '@/components/alert/alert-card';
import type { EconomyError } from '@/data/economy-api';
import type { LifePackageBlock, LifePackageId, LifePurchase } from '@/data/life-shop-api';
import { images } from '@/media';

/** Names and taglines of "13. Tienda (Móvil)" (Figma 1:630). */
export const lifePackageCopy: Record<
  LifePackageId,
  { title: string; tagline: string; badge?: string }
> = {
  VIDA_1: { title: '1 Vida', tagline: 'Recuperación táctica puntual' },
  VIDAS_3: { title: '3 Vidas', tagline: 'Margen para casos complejos' },
  VIDAS_5: { title: 'Recarga total', tagline: 'Restaura tu medidor al 100%', badge: '5 Vidas' },
};

export function livesText(count: number) {
  return count === 1 ? '1 vida' : `${count} vidas`;
}

/** The block the disabled button names; the others go in its hint. */
const blockOrder: LifePackageBlock[] = [
  'SANCION',
  'ACEPTACION_REQUERIDA',
  'PRIVACIDAD',
  'EDAD_NO_ADMITIDA',
  'LIMITE_VIDAS',
  'SALDO_INSUFICIENTE',
];

export function blockText(block: LifePackageBlock, maxLives: number) {
  switch (block) {
    case 'LIMITE_VIDAS':
      return `Superarías el máximo de ${maxLives} vidas`;
    case 'SALDO_INSUFICIENTE':
      return 'Te faltan gemas';
    case 'SANCION':
      return 'Tu cuenta no puede comprar ahora';
    case 'ACEPTACION_REQUERIDA':
      return 'Acepta los documentos vigentes';
    case 'PRIVACIDAD':
      return 'No disponible por tu solicitud de privacidad';
    case 'EDAD_NO_ADMITIDA':
      return 'No disponible para tu cuenta';
  }
}

export function sortedBlocks(blocks: LifePackageBlock[]) {
  return [...blocks].sort((a, b) => blockOrder.indexOf(a) - blockOrder.indexOf(b));
}

/** "19.02 Alerta: Comprar paquete" (37:848). A preview: the server decides the result. */
export function confirmationCopy(
  pack: { vidas: number; costoGemas: number },
  economy: { gemas: number; vidas: { disponibles: number; maximo: number } } | null,
): AlertContent {
  const title = `¿Comprar ${livesText(pack.vidas)}?`;
  if (!economy) return { title, message: `El paquete cuesta ${pack.costoGemas} gemas.` };
  const lives = Math.min(economy.vidas.maximo, economy.vidas.disponibles + pack.vidas);
  return {
    title,
    message: `Usarás ${pack.costoGemas} de tus ${economy.gemas} gemas y te quedarán ${
      economy.gemas - pack.costoGemas
    }. Tendrás ${lives} de ${economy.vidas.maximo} vidas.`,
  };
}

/** Banner after the server confirmed the purchase, with the receipt's economy. */
export function confirmedCopy(receipt: LifePurchase): AlertContent {
  const { vidas, gemas } = receipt.economia;
  return {
    title: 'Compra confirmada',
    message: `Sumaste ${livesText(receipt.vidasAgregadas)}. Ahora tienes ${vidas.disponibles} de ${vidas.maximo} vidas y ${gemas} gemas.`,
  };
}

/** "19.12 Resultado pendiente" (37:2425), adapted: the outcome is not known yet. */
export const uncertainCopy: AlertContent = {
  title: 'Confirmando tu compra',
  message:
    'Se perdió la conexión con el servidor. Estamos consultando si tu compra quedó registrada. No se te cobrará dos veces.',
  mascot: images.mascotaConsultando,
};

/**
 * Kept intent that the server refused before running it (rate limit, session).
 * `waitSeconds` is what is left of Retry-After; it defaults to the full wait.
 */
export function waitingCopy(error: EconomyError, waitSeconds?: number): AlertContent {
  switch (error.code) {
    case 'AUTHENTICATION_REQUIRED':
      return {
        tone: 'danger',
        title: 'Tu sesión ya no es válida',
        message: 'Vuelve a entrar para terminar la compra.',
      };
    case 'RATE_LIMITED': {
      const seconds = waitSeconds ?? error.retryAfterSeconds;
      const when = seconds
        ? `Intenta de nuevo en ${seconds} s.`
        : error.retryAfterSeconds
          ? 'Ya puedes intentar de nuevo.'
          : 'Intenta de nuevo en un momento.';
      return {
        title: 'Demasiados intentos seguidos',
        message: `${when} Usaremos la misma solicitud, así que no se te cobrará dos veces.`,
      };
    }
    default:
      return {
        tone: 'danger',
        title: 'No pudimos enviar la compra',
        message: 'La dirección del servidor no es válida. Revisa la configuración de la app.',
      };
  }
}

/** Final answers of the server. Each one closes the intent. */
export function rejectedCopy(error: EconomyError): AlertContent {
  switch (error.code) {
    case 'INSUFFICIENT_GEMS':
      // "19.05 Alerta: Gemas insuficientes" (37:1376).
      return {
        title: 'Te faltan gemas',
        message:
          'Este paquete cuesta más gemas de las que tienes. Supera niveles nuevos para ganar más.',
      };
    case 'LIFE_CAP_EXCEEDED':
      // "19.06 Alerta: Paquete excede el máximo" (37:1523).
      return {
        title: 'Superarías el máximo de 5 vidas',
        message: 'Tu vida reservada también cuenta. Elige un paquete más pequeño.',
      };
    case 'ACCOUNT_RESTRICTED':
      return {
        tone: 'danger',
        title: 'Tu cuenta no puede comprar',
        message: 'Tu cuenta tiene una restricción vigente y por ahora no puede gastar gemas.',
      };
    case 'ACCEPTANCE_REQUIRED':
      return {
        title: 'Acepta los documentos vigentes',
        message: 'Para comprar necesitas aceptar los términos y el aviso de privacidad vigentes.',
      };
    case 'STATE_CONFLICT':
      return {
        title: 'No pudimos confirmar la compra',
        message:
          'Pasó demasiado tiempo para confirmarla. Revisa tu saldo y tus movimientos antes de volver a comprar.',
      };
    case 'IDEMPOTENCY_KEY_REUSED':
      return {
        title: 'No pudimos procesar la compra',
        message: 'Vuelve a elegir el paquete para intentarlo de nuevo.',
      };
    case 'RESOURCE_NOT_FOUND':
      return { title: 'No encontramos ese recibo', message: 'Revisa tus movimientos de gemas.' };
    default:
      return {
        tone: 'danger',
        title: 'No pudimos procesar la compra',
        message: 'No se hizo ningún cargo. Intenta de nuevo.',
      };
  }
}
