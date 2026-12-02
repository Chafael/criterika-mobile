import type { AvatarAction, AvatarProblem } from '@/data/avatar-store';

/** Problems solved by choosing another image, not by retrying the same one. */
export const chooseAgainProblems: AvatarProblem[] = [
  'too-large',
  'dimensions',
  'unsupported',
  'invalid',
];

export function avatarProblemMessage(problem: AvatarProblem, waitSeconds: number): string {
  switch (problem) {
    case 'too-large':
      return 'La imagen pesa más de 5 MB. Elige otra o recórtala.';
    case 'dimensions':
      return 'La imagen mide más de 4096 × 4096 píxeles. Elige otra o recórtala.';
    case 'unsupported':
      return 'Usa una imagen PNG, JPEG o WebP.';
    case 'invalid':
      return 'No pudimos leer la imagen. Elige otra.';
    case 'uncertain':
      return waitSeconds > 0
        ? `No sabemos si se guardó el cambio. Podrás reintentar en ${waitSeconds} s.`
        : 'No sabemos si se guardó el cambio. Reintenta para confirmarlo.';
    case 'rate-limited':
      return waitSeconds > 0
        ? `Hiciste muchos cambios seguidos. Intenta de nuevo en ${waitSeconds} s.`
        : 'Hiciste muchos cambios seguidos. Intenta de nuevo.';
    case 'conflict':
      return 'Tu foto cambió mientras tanto. Revisa la foto actual y vuelve a intentarlo.';
    case 'auth':
      return 'Tu sesión ya no es válida. Cierra sesión y vuelve a entrar.';
    case 'picker':
      return 'No pudimos abrir tus fotos. Intenta de nuevo.';
    default:
      return 'No pudimos completar el cambio. Intenta de nuevo.';
  }
}

/** Whole seconds left before `retryAt`, or 0 when nothing has to be waited for. */
export function avatarWaitSeconds(retryAt: number | null, now = Date.now()): number {
  return retryAt === null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000));
}

export function avatarDoneMessage(action: AvatarAction): string | null {
  if (action.status !== 'done') return null;
  return action.kind === 'upload' ? 'Guardamos tu foto de perfil.' : 'Quitamos tu foto de perfil.';
}
