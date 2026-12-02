import type { AlertContent } from '@/components/alert/alert-card';
import type { OwnSession } from '@/data/account-security-api';
import type { RevokeProblem } from '@/data/own-sessions-store';

export const sessionDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

export function confirmCopy(target: OwnSession): AlertContent {
  return {
    tone: 'danger',
    title: '¿Cerrar esta sesión?',
    message: target.current
      ? 'Saldrás de la app en este dispositivo y tendrás que iniciar sesión de nuevo.'
      : 'Esa sesión dejará de tener acceso a tu cuenta. Puede que te pidamos confirmar tu contraseña.',
  };
}

export const revokedCopy: AlertContent = {
  tone: 'normal',
  title: 'Sesión cerrada',
  message: 'Esa sesión ya no tiene acceso a tu cuenta.',
};

/** Problems the person can try again from the same dialog. */
export const retryableProblems = new Set<RevokeProblem>(['uncertain', 'rate-limited', 'failed']);

export function revokeProblemCopy(problem: RevokeProblem, waitSeconds?: number): AlertContent {
  switch (problem) {
    case 'uncertain':
      return {
        tone: 'danger',
        title: 'No pudimos confirmar el cierre',
        message: 'Puede que la sesión ya se haya cerrado. Reintenta para comprobarlo; no se cerrará dos veces.',
      };
    case 'not-found':
      return {
        tone: 'normal',
        title: 'Esa sesión ya no estaba activa',
        message: 'Venció o ya se había cerrado. Actualizamos la lista.',
      };
    case 'rate-limited':
      return {
        tone: 'danger',
        title: 'Demasiados intentos',
        message: `Espera ${waitSeconds ?? 'unos'} segundos antes de intentarlo de nuevo.`,
      };
    case 'conflict':
      return {
        tone: 'danger',
        title: 'La solicitud ya no es válida',
        message: 'Revisa la lista e intenta cerrar la sesión de nuevo.',
      };
    case 'restricted':
      return {
        tone: 'danger',
        title: 'No puedes cerrar sesiones ahora',
        message: 'Tu cuenta no permite esta operación en este momento.',
      };
    case 'failed':
      return {
        tone: 'danger',
        title: 'No se pudo cerrar la sesión',
        message: 'Inténtalo de nuevo.',
      };
  }
}
