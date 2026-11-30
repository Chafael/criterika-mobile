import type { AccountStatus, NameIssue, UserProfile } from '@/data/profile-api';
import type { SaveState } from '@/data/profile-store';

const months = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** `YYYY-MM-DD` as a calendar date, without moving it through a time zone. */
export function formatBirthDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return `${day} de ${months[month - 1]} de ${year}`;
}

/** An instant as the calendar day where the player is, not the UTC day. */
function formatInstant(value: string) {
  const date = new Date(value);
  return `${date.getDate()} de ${months[date.getMonth()]} de ${date.getFullYear()}`;
}

const statusLabels: Record<AccountStatus, string> = {
  ACTIVA: 'Activa',
  SUSPENDIDA: 'Suspendida',
  BLOQUEADA: 'Bloqueada',
  RESTRINGIDA: 'Restringida',
  CANCELACION_EN_PROCESO: 'Cancelación en proceso',
};

export function accountStatusLabel(profile: UserProfile) {
  const label = statusLabels[profile.estado];
  return profile.estado === 'SUSPENDIDA' && profile.suspensionHasta
    ? `${label} hasta el ${formatInstant(profile.suspensionHasta)}`
    : label;
}

export function memberSince(profile: UserProfile) {
  return formatInstant(profile.creadaEn);
}

/** Neutral avatar: initials of the confirmed names (no image is loaded from `avatarMediaId`). */
export function initials(profile: UserProfile) {
  // NFC first, so a letter and its combining accent count as one character.
  const first = (text: string) => [...text.normalize('NFC').trim()][0]?.toUpperCase() ?? '';
  return `${first(profile.nombre)}${first(profile.apellidos)}`;
}

export function fullName(profile: UserProfile) {
  return `${profile.nombre} ${profile.apellidos}`;
}

export function nameIssueMessage(issue: NameIssue, field: 'nombre' | 'apellidos') {
  switch (issue) {
    case 'EMPTY':
      return field === 'nombre' ? 'Escribe tu nombre.' : 'Escribe tus apellidos.';
    case 'TOO_LONG':
      return 'Usa como máximo 120 caracteres.';
    case 'NUL':
      return 'Contiene un carácter no permitido.';
  }
}

/** Text of the save status. Null when there is nothing to say. */
export function saveMessage(save: SaveState, reconciling: boolean): string | null {
  switch (save.status) {
    case 'saving':
      return save.error
        ? 'Aún no pudimos confirmar el guardado. Lo intentamos de nuevo con la misma solicitud…'
        : 'Guardando tus cambios…';
    case 'uncertain':
      return 'No pudimos confirmar si tus cambios se guardaron. Reintenta para comprobarlo: el cambio no se aplicará dos veces.';
    case 'waiting':
      return save.error.code === 'RATE_LIMITED'
        ? 'Hiciste muchas solicitudes seguidas. Espera un momento para reintentar el mismo guardado.'
        : 'Tu sesión necesita renovarse. Reintenta en un momento; si sigue fallando, cierra sesión y vuelve a entrar.';
    case 'saved':
      return 'Tus datos se guardaron.';
    case 'conflict':
      return reconciling
        ? 'Tu perfil cambió mientras editabas. Consultando la versión actual…'
        : 'Tu perfil cambió mientras editabas. Revisa los datos actuales y confirma si quieres guardar lo que escribiste.';
    case 'reconcile':
      return reconciling
        ? 'No pudimos aplicar este cambio. Consultando tus datos actuales…'
        : 'No pudimos aplicar este cambio porque la solicitud ya no es válida. Revisa tus datos actuales y decide si quieres editar de nuevo.';
    case 'invalid':
      return 'Revisa tu nombre y tus apellidos e intenta de nuevo. No se guardó ningún cambio.';
    case 'rejected':
      return save.error.code === 'FORBIDDEN'
        ? 'Tu cuenta no permite este cambio en este momento.'
        : 'No se pudo guardar el cambio. Intenta más tarde.';
    default:
      return null;
  }
}
