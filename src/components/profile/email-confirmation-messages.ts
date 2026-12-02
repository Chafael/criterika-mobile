import type { EmailConfirmationProblem } from '@/data/email-confirmation';

export const emailConfirmationProblemMessages: Record<EmailConfirmationProblem, string> = {
  malformed:
    'No encontramos un código válido. Pega el código completo del correo o abre de nuevo el enlace.',
  invalid: 'El código no es válido o ya se usó. Revisa que sea el del último correo que recibiste.',
  expired:
    'El código venció. Pide a la persona que atiende tu solicitud que lo envíe de nuevo y vuelve a intentarlo.',
  conflict:
    'No se pudo aplicar el cambio porque esa dirección ya está en uso. Escribe al contacto de privacidad para revisarlo.',
  'rate-limited': 'Hiciste demasiados intentos. Espera un momento y vuelve a intentarlo.',
  uncertain:
    'No sabemos si el cambio se aplicó porque la conexión falló. Vuelve a intentarlo: se envía la misma confirmación.',
  unavailable: 'La confirmación no está disponible ahora. Inténtalo más tarde.',
  failed: 'No se pudo confirmar el correo. Inténtalo de nuevo.',
};
