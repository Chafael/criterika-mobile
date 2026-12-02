import type { AlertContent } from '@/components/alert/alert-card';
import type { SignInNotice } from '@/data/session';
import type { PasswordProblem, PasswordServerProblem } from '@/hooks/use-password-change';

/** Error under the field the problem belongs to. */
export const passwordProblemCopy: Record<PasswordProblem, string> = {
  'current-empty': 'Escribe tu contraseña actual.',
  weak: 'La nueva contraseña debe cumplir los 4 requisitos.',
  same: 'La nueva contraseña debe ser distinta de la actual.',
  mismatch: 'Las contraseñas no coinciden.',
};

export function passwordServerCopy(problem: PasswordServerProblem, waitSeconds: number): string {
  switch (problem) {
    case 'invalid-current':
      return 'La contraseña actual no es correcta.';
    case 'rejected':
      return 'El servidor no aceptó la nueva contraseña. Revisa los requisitos y que sea distinta de la actual.';
    case 'rate-limited':
      return `Demasiados intentos. Espera ${waitSeconds || 'unos'} segundos antes de intentarlo de nuevo.`;
    case 'restricted':
      return 'Tu cuenta no permite este cambio en este momento.';
    case 'session':
      return 'No pudimos confirmar tu sesión. Revisa tu conexión e inténtalo de nuevo.';
    case 'failed':
      return 'No se pudo cambiar la contraseña. Inténtalo de nuevo.';
  }
}

export const uncertainCopy = {
  title: 'No pudimos confirmar el cambio',
  message:
    'Si se aplicó, todas tus sesiones se cerraron. Inicia sesión con tu nueva contraseña; si no funciona, usa la anterior o recupérala por correo.',
};

/** Banner of the sign-in screen after a password change. */
export const signInNoticeAlerts: Record<SignInNotice, AlertContent> = {
  'password-changed': {
    tone: 'normal',
    title: 'Contraseña actualizada',
    message: 'Cerramos todas tus sesiones. Inicia sesión con tu nueva contraseña.',
  },
  'password-unconfirmed': {
    tone: 'danger',
    title: uncertainCopy.title,
    message: 'Inicia sesión con tu nueva contraseña. Si no funciona, usa la anterior o recupérala por correo.',
  },
  'password-conflict': {
    tone: 'danger',
    title: 'Tu contraseña cambió en otra solicitud',
    message: 'Inicia sesión de nuevo. Si no reconoces el cambio, recupera tu contraseña por correo.',
  },
  'session-revoked': {
    tone: 'normal',
    title: 'Sesión cerrada',
    message: 'Cerraste la sesión de este dispositivo. Inicia sesión de nuevo para seguir jugando.',
  },
  'deletion-requested': {
    tone: 'normal',
    title: 'Solicitud de eliminación recibida',
    message:
      'Tu cuenta quedó restringida y se cerraron tus sesiones. La eliminación no es inmediata: una persona revisará tu solicitud.',
  },
  'deletion-unconfirmed': {
    tone: 'danger',
    title: 'No pudimos confirmar tu solicitud',
    message:
      'No sabemos si se registró. Si tu cuenta ya no te deja entrar, se registró; si puedes iniciar sesión, pídela de nuevo desde Perfil.',
  },
};
