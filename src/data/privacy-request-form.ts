import {
  correctionFields,
  type Correction,
  type CorrectionField,
  type PrivacyRequestBody,
  type PrivacyRequestType,
  type PrivacyScope,
} from '@/data/privacy-api';

/** What the person fills in; a correction field present in `corrections` is selected. */
export type PrivacyRequestDraft = {
  type: PrivacyRequestType | null;
  scope: PrivacyScope | null;
  description: string;
  corrections: Partial<Record<CorrectionField, string>>;
  purposeIds: string[];
};

export type DraftField = 'type' | 'scope' | 'description' | 'corrections' | CorrectionField;
export type DraftErrors = Partial<Record<DraftField, string>>;

export const emptyDraft: PrivacyRequestDraft = {
  type: null,
  scope: null,
  description: '',
  corrections: {},
  purposeIds: [],
};

const NAME_MAX = 120;
const EMAIL_MAX = 254;
const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 2000;

const typesWithPurposes = new Set<PrivacyRequestType>(['OPOSICION', 'REVOCACION']);
export const acceptsPurposes = (type: PrivacyRequestType | null) =>
  type !== null && typesWithPurposes.has(type);

/** UTC midnight of a real calendar date, or null. */
function calendarDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

/** Same rule as the backend: the date's UTC midnight must not be after now. */
function birthDateError(value: string): string | null {
  const date = calendarDate(value);
  if (!date) return 'Usa una fecha válida con el formato AAAA-MM-DD.';
  return date.getTime() > Date.now() ? 'La fecha de nacimiento no puede ser futura.' : null;
}

function correctionError(field: CorrectionField, value: string): string | null {
  switch (field) {
    case 'NOMBRE':
    case 'APELLIDOS':
      if (!value) return field === 'NOMBRE' ? 'Escribe el nombre correcto.' : 'Escribe los apellidos correctos.';
      return value.length > NAME_MAX ? `Usa como máximo ${NAME_MAX} caracteres.` : null;
    case 'FECHA_NACIMIENTO':
      return birthDateError(value);
    case 'CORREO':
      return value.length <= EMAIL_MAX && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        ? null
        : 'Escribe un correo válido.';
  }
}

/**
 * Checks the draft with the rules of PrivacyRequestInput and builds the body.
 * Corrections only travel with RECTIFICACION and purposes only with
 * OPOSICION/REVOCACION; the server validates again.
 */
export function validateDraft(
  draft: PrivacyRequestDraft,
): { body: PrivacyRequestBody } | { errors: DraftErrors } {
  const errors: DraftErrors = {};
  const description = draft.description.trim();
  if (!draft.type) errors.type = 'Elige el tipo de solicitud.';
  if (!draft.scope) errors.scope = 'Elige el alcance.';
  if (description.length < DESCRIPTION_MIN)
    errors.description = `Describe tu solicitud con al menos ${DESCRIPTION_MIN} caracteres.`;
  else if (description.length > DESCRIPTION_MAX)
    errors.description = `Usa como máximo ${DESCRIPTION_MAX} caracteres.`;

  const corrections: Correction[] = [];
  if (draft.type === 'RECTIFICACION') {
    for (const field of correctionFields) {
      const raw = draft.corrections[field];
      if (raw === undefined) continue;
      const value = raw.trim();
      const error = correctionError(field, value);
      if (error) errors[field] = error;
      else corrections.push({ campo: field, valor: value });
    }
    if (!correctionFields.some((field) => draft.corrections[field] !== undefined))
      errors.corrections = 'Elige al menos un dato por corregir.';
  }

  if (Object.keys(errors).length > 0 || !draft.type || !draft.scope) return { errors };
  const body: PrivacyRequestBody = { tipo: draft.type, alcance: draft.scope, descripcion: description };
  if (draft.type === 'RECTIFICACION') body.rectificaciones = corrections;
  if (acceptsPurposes(draft.type) && draft.purposeIds.length > 0)
    body.finalidadesIds = [...new Set(draft.purposeIds)];
  return { body };
}
