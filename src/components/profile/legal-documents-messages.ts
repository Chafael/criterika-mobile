import type { AlertContent } from '@/components/alert/alert-card';
import type { AcceptProblem } from '@/data/legal-documents-store';

export const legalDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

export const legalDateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export const acceptedCopy: AlertContent = {
  tone: 'normal',
  title: 'Aceptación registrada',
  message: 'Guardamos tu aceptación de las versiones vigentes. La fecha y la IP las registra el servidor.',
};

/** Problems the person can try again from the same dialog. */
export const retryableAcceptProblems = new Set<AcceptProblem>(['uncertain', 'rate-limited', 'failed']);

export function acceptProblemCopy(problem: AcceptProblem, waitSeconds?: number): AlertContent {
  switch (problem) {
    case 'outdated':
      return {
        tone: 'normal',
        title: 'Se publicó una versión nueva',
        message: 'Los documentos cambiaron mientras los revisabas. Lee la versión vigente y vuelve a marcar las casillas.',
      };
    case 'uncertain':
      return {
        tone: 'danger',
        title: 'No pudimos confirmar la aceptación',
        message: 'Puede que ya se haya registrado. Reintenta para comprobarlo; no se registrará dos veces.',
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
        message: 'Revisa los documentos vigentes y vuelve a aceptarlos.',
      };
    case 'restricted':
      return {
        tone: 'danger',
        title: 'No puedes aceptar ahora',
        message: 'Tu cuenta no permite esta operación en este momento.',
      };
    case 'failed':
      return {
        tone: 'danger',
        title: 'No se pudo registrar la aceptación',
        message: 'Inténtalo de nuevo.',
      };
  }
}
