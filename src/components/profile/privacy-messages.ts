import type { AlertContent } from '@/components/alert/alert-card';
import { economyErrorMessage, EconomyError } from '@/data/economy-api';
import type {
  CorrectionField,
  PrivacyRequestType,
  PrivacyResolution,
  PrivacyScope,
  PrivacyState,
} from '@/data/privacy-api';
import type { CreateProblem, MessageProblem } from '@/data/privacy-store';

export const requestTypeLabels: Record<PrivacyRequestType, string> = {
  ACCESO: 'Acceso',
  RECTIFICACION: 'Rectificación',
  CANCELACION: 'Cancelación',
  OPOSICION: 'Oposición',
  REVOCACION: 'Revocación del consentimiento',
};

export const requestTypeHints: Record<PrivacyRequestType, string> = {
  ACCESO: 'Conocer qué datos tuyos tratamos.',
  RECTIFICACION: 'Corregir nombre, apellidos, fecha de nacimiento o correo.',
  CANCELACION: 'Pedir que se eliminen tus datos.',
  OPOSICION: 'Oponerte a un tratamiento concreto.',
  REVOCACION: 'Retirar un consentimiento que diste.',
};

export const scopeLabels: Record<PrivacyScope, string> = {
  TODOS_MIS_DATOS: 'Todos mis datos',
  DATOS_ESPECIFICOS: 'Datos específicos',
};

export const stateLabels: Record<PrivacyState, string> = {
  RECIBIDA: 'Recibida',
  VERIFICANDO_IDENTIDAD: 'Verificando identidad',
  EN_REVISION: 'En revisión',
  RESUELTA: 'Resuelta',
  EN_EJECUCION: 'En ejecución',
  COMPLETADA: 'Completada',
};

export const correctionLabels: Record<CorrectionField, string> = {
  NOMBRE: 'Nombre',
  APELLIDOS: 'Apellidos',
  FECHA_NACIMIENTO: 'Fecha de nacimiento',
  CORREO: 'Correo',
};

export const resultLabels: Record<PrivacyResolution['result'], string> = {
  PROCEDENTE: 'Procedente',
  PARCIAL: 'Procedente en parte',
  IMPROCEDENTE: 'Improcedente',
};

export const privacyDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

export const privacyDateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** A 503 of the help is shown as an unavailable service; its data is never filled locally. */
export function helpErrorMessage(error: EconomyError | null): string {
  if (error?.status === 503)
    return 'El servicio de privacidad no está disponible por ahora. Intenta más tarde.';
  return economyErrorMessage(error);
}

export function detailErrorMessage(error: EconomyError | null): string {
  if (error?.code === 'RESOURCE_NOT_FOUND') return 'No encontramos esta solicitud en tu cuenta.';
  return economyErrorMessage(error);
}

/** Problems the person can try again from the same dialog. */
export const retryableCreateProblems = new Set<CreateProblem>(['uncertain', 'rate-limited', 'failed']);

export function createdCopy(folio: string, due: string): AlertContent {
  return {
    tone: 'normal',
    title: 'Solicitud recibida',
    message: `Tu folio es ${folio}. Debemos responderte a más tardar el ${privacyDate(due)}.`,
  };
}

const rateLimited = (wait?: number): AlertContent => ({
  tone: 'danger',
  title: 'Demasiados intentos',
  message: `Espera ${wait ?? 'unos'} segundos antes de intentarlo de nuevo.`,
});

export function createProblemCopy(problem: CreateProblem, wait?: number): AlertContent {
  switch (problem) {
    case 'invalid':
      return {
        tone: 'danger',
        title: 'Revisa tu solicitud',
        message: 'El servidor no aceptó algunos datos. Corrígelos y vuelve a enviarla.',
      };
    case 'pending':
      return {
        tone: 'danger',
        title: 'Ya tienes una solicitud igual en trámite',
        message: 'Hay una cancelación de todos tus datos abierta. Consulta su seguimiento en tus solicitudes.',
      };
    case 'rate-limited':
      return rateLimited(wait);
    case 'uncertain':
      return {
        tone: 'danger',
        title: 'No pudimos confirmar el envío',
        message: 'Puede que ya se haya recibido. Reintenta para comprobarlo; no se registrará dos veces.',
      };
    case 'conflict':
      return {
        tone: 'danger',
        title: 'La solicitud ya no es válida',
        message: 'Revisa tus solicitudes antes de enviar otra.',
      };
    case 'failed':
      return { tone: 'danger', title: 'No se pudo enviar la solicitud', message: 'Inténtalo de nuevo.' };
  }
}

export function messageProblemCopy(problem: MessageProblem, wait?: number): AlertContent {
  switch (problem) {
    case 'invalid':
      return {
        tone: 'danger',
        title: 'Revisa tu mensaje',
        message: 'Escribe entre 1 y 2000 caracteres.',
      };
    case 'closed':
      return {
        tone: 'normal',
        title: 'La solicitud cambió',
        message: 'No se agregó el mensaje. Revisa el estado actual de la solicitud.',
      };
    case 'not-found':
      return {
        tone: 'danger',
        title: 'Solicitud no disponible',
        message: 'No encontramos esta solicitud en tu cuenta.',
      };
    case 'rate-limited':
      return rateLimited(wait);
    case 'uncertain':
      return {
        tone: 'danger',
        title: 'No pudimos confirmar el mensaje',
        message: 'Puede que ya se haya guardado. Reintenta para comprobarlo; no se enviará dos veces.',
      };
    case 'conflict':
      return {
        tone: 'danger',
        title: 'El mensaje ya no es válido',
        message: 'Vuelve a escribirlo y envíalo de nuevo.',
      };
    case 'failed':
      return { tone: 'danger', title: 'No se pudo enviar el mensaje', message: 'Inténtalo de nuevo.' };
  }
}
