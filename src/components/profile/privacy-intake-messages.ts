import type { IntakeProblem } from '@/data/privacy-intake-store';

export const intakeProblemMessages: Record<IntakeProblem, string> = {
  invalid: 'Revisa los datos: el servidor no los aceptó.',
  'rate-limited': 'Hiciste demasiados intentos. Espera un momento y vuelve a intentarlo.',
  'wrong-code': 'El código no es correcto. Tras cinco intentos fallidos hay que pedir uno nuevo.',
  'expired-code': 'El código venció. Pide uno nuevo.',
  'challenge-closed':
    'Este código ya no sirve (se usó, venció o se agotaron los intentos). Pide uno nuevo.',
  pending:
    'Ya hay una cancelación de todos los datos abierta para este correo. Consulta su estado en la lista.',
  uncertain:
    'No sabemos si se recibió porque la conexión falló. Vuelve a intentarlo: se envía lo mismo y no se duplica.',
  unavailable: 'El servicio no está disponible por ahora. Inténtalo más tarde.',
  failed: 'No se pudo completar la operación. Inténtalo de nuevo.',
};

export const tokenExpiredMessage =
  'La verificación de tu correo venció. Pide un código nuevo para seguir.';

export const intakeRequestNotFound = 'No encontramos esta solicitud para tu correo.';
