import type { AlertContent } from '@/components/alert/alert-card';
import { RegistrationError } from '@/data/registration-api';

export function passwordRecoveryAlert(
  error: unknown,
  operation: 'request' | 'reset',
): AlertContent {
  const code = error instanceof RegistrationError ? error.code : undefined;
  switch (code) {
    case 'RATE_LIMITED':
      return {
        tone: 'danger',
        title: 'Espera un momento',
        message: 'Podrás intentarlo de nuevo cuando termine el tiempo de espera.',
      };
    case 'REQUEST_IN_PROGRESS':
      return {
        tone: 'danger',
        title: 'Solicitud en proceso',
        message: 'Espera un momento y vuelve a intentarlo.',
      };
    case 'CODE_INVALID':
      return {
        tone: 'danger',
        title: 'El código no es válido o venció',
        message: 'Solicita un nuevo código de recuperación.',
      };
    case 'VALIDATION_FAILED':
    case 'INVALID_REQUEST':
      return {
        tone: 'danger',
        title: 'Revisa los datos',
        message:
          operation === 'request'
            ? 'Comprueba el correo electrónico e inténtalo de nuevo.'
            : 'Comprueba el código y los requisitos de la nueva contraseña.',
      };
    default:
      return {
        tone: 'danger',
        title:
          operation === 'request'
            ? 'No se pudo enviar la solicitud'
            : 'No se pudo guardar la contraseña',
        message: 'Comprueba tu conexión e inténtalo de nuevo.',
      };
  }
}
