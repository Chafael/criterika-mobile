import type { DeletionProblem } from '@/data/account-deletion';

export const deletionProblemMessages: Record<DeletionProblem, string> = {
  cancelled: 'No se confirmó tu identidad, así que no se envió la solicitud.',
  'rate-limited': 'Hiciste demasiados intentos. Espera un momento y vuelve a intentarlo.',
  pending:
    'Ya tienes una solicitud de cancelación total abierta. Consúltala en Perfil, Privacidad; no hace falta enviar otra.',
  invalid: 'No se pudo enviar la confirmación. Inténtalo de nuevo.',
  session: 'Tu sesión terminó. Inicia sesión de nuevo si quieres enviar la solicitud.',
  uncertain:
    'No sabemos si la solicitud se registró porque la conexión falló. Vuelve a intentarlo: se envía la misma confirmación y no se crea una segunda solicitud.',
  'probably-done':
    'Tu sesión terminó al reintentar: es probable que la solicitud sí se haya registrado.',
  failed: 'No se pudo enviar la solicitud. Inténtalo de nuevo.',
};

export const deletionConsequences = [
  'Tu cuenta quedará restringida de inmediato y cerraremos todas tus sesiones, también en este dispositivo.',
  'Se cancelará la partida en curso, si tienes una, sin consumir vidas.',
  'No se borra nada en este momento. Una persona revisará tu solicitud; los datos que la ley o una obligación de conservación exijan mantener se conservan por el tiempo que corresponda y se informa cuáles.',
  'Cuando proceda, tus datos se eliminarán y esto no se puede deshacer: perderás tu progreso, tus cartas y tus gemas.',
  'Para saber cómo va tu solicitud usa el folio que verás al confirmar o consulta con el correo de tu cuenta desde el canal de privacidad.',
  'Esto no es lo mismo que desinstalar la app: desinstalarla no elimina tu cuenta.',
];
