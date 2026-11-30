import type { AlertContent } from '@/components/alert/alert-card';
import type { EconomyError } from '@/data/economy-api';
import type { EvolutionPurchase } from '@/data/evolution-shop-api';
import type { EvolutionBalance } from '@/data/evolution-shop-store';

export function evolutionConfirmationCopy(
  stage: { etapa: number; costoGemas: number },
  gems: number | null,
): AlertContent {
  const title = `¿Desbloquear la etapa ${stage.etapa}?`;
  if (gems === null) return { title, message: `Esta evolución cuesta ${stage.costoGemas} gemas.` };
  return {
    title,
    message: `Usarás ${stage.costoGemas} de tus ${gems} gemas. El servidor confirma el cargo.`,
  };
}

/**
 * The receipt says what was bought and spent. The balance is only stated
 * when it comes from a read made after the purchase (`gems`, with `current`):
 * the receipt keeps the economy of the purchase moment, which a replay repeats.
 */
export function evolutionConfirmedCopy(
  receipt: EvolutionPurchase,
  balance: EvolutionBalance,
  gems: number | null,
): AlertContent {
  const bought = `Desbloqueaste la etapa ${receipt.etapa} de ${receipt.carta.nombre} por ${receipt.gemasGastadas} gemas.`;
  const after =
    balance === 'current' && gems !== null
      ? `Ahora tienes ${gems} gemas.`
      : balance === 'failed'
        ? 'La compra está confirmada, pero no pudimos actualizar tu saldo.'
        : 'Estamos actualizando tu saldo.';
  return { title: 'Evolución desbloqueada', message: `${bought} ${after}` };
}

/** `waitSeconds`: what is left of the server's Retry-After before the same request may be sent. */
export function evolutionUncertainCopy(waitSeconds?: number): AlertContent {
  return {
    title: 'Confirmando tu compra',
    message: waitSeconds
      ? `No recibimos la confirmación del servidor. Podrás reintentar en ${waitSeconds} s con la misma solicitud, así que no se te cobrará dos veces.`
      : 'No recibimos la respuesta del servidor. Reintentaremos con la misma solicitud, así que no se te cobrará dos veces.',
  };
}

/** A kept intent the server refused before running it (rate limit, session). */
export function evolutionWaitingCopy(error: EconomyError, waitSeconds?: number): AlertContent {
  if (error.code === 'AUTHENTICATION_REQUIRED') {
    return {
      tone: 'danger',
      title: 'Tu sesión ya no es válida',
      message: 'Vuelve a entrar para terminar la compra.',
    };
  }
  if (error.code === 'RATE_LIMITED') {
    const when = waitSeconds
      ? `Intenta de nuevo en ${waitSeconds} s.`
      : 'Ya puedes intentar de nuevo.';
    return {
      title: 'Demasiados intentos seguidos',
      message: `${when} Usaremos la misma solicitud, así que no se te cobrará dos veces.`,
    };
  }
  return {
    tone: 'danger',
    title: 'No pudimos enviar la compra',
    message: 'La dirección del servidor no es válida. Revisa la configuración de la app.',
  };
}

/** Final answers of the server. Each one closes the intent; nothing was charged. */
export function evolutionRejectedCopy(error: EconomyError): AlertContent {
  switch (error.code) {
    case 'INSUFFICIENT_GEMS':
      return {
        title: 'Te faltan gemas',
        message:
          'Esta evolución cuesta más gemas de las que tienes. Supera niveles para ganar más.',
      };
    case 'EVOLUTION_ALREADY_OWNED':
      return {
        title: 'Ya tienes esta etapa',
        message: 'Actualizamos tu carta con su estado real.',
      };
    case 'EVOLUTION_ORDER_REQUIRED':
      return {
        title: 'Primero la etapa anterior',
        message: 'Las evoluciones se desbloquean en orden.',
      };
    case 'STATE_CONFLICT':
      return {
        title: 'Esta evolución no está disponible',
        message: 'Su estado cambió. Revisa la carta antes de volver a intentarlo.',
      };
    case 'RESOURCE_NOT_FOUND':
      return { title: 'Esta carta ya no está disponible', message: 'Vuelve a tu colección.' };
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
    case 'IDEMPOTENCY_KEY_REUSED':
      return {
        title: 'No pudimos procesar la compra',
        message: 'Vuelve a elegir la evolución para intentarlo de nuevo.',
      };
    default:
      return {
        tone: 'danger',
        title: 'No pudimos procesar la compra',
        message: 'No se hizo ningún cargo. Intenta de nuevo.',
      };
  }
}
