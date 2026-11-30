import { emptyDraft, validateDraft, type PrivacyRequestDraft } from '@/data/privacy-request-form';

const description = 'Solicito corregir mis datos registrados.';

function draft(change: Partial<PrivacyRequestDraft>): PrivacyRequestDraft {
  return { ...emptyDraft, description, ...change };
}

describe('Formulario de solicitud de privacidad', () => {
  it('exige tipo, alcance y una descripción de al menos 10 caracteres útiles', () => {
    expect(validateDraft({ ...emptyDraft, description: '   corto   ' })).toEqual({
      errors: {
        type: 'Elige el tipo de solicitud.',
        scope: 'Elige el alcance.',
        description: 'Describe tu solicitud con al menos 10 caracteres.',
      },
    });
  });

  it('arma el cuerpo de acceso sin rectificaciones ni finalidades', () => {
    expect(
      validateDraft(
        draft({
          type: 'ACCESO',
          scope: 'TODOS_MIS_DATOS',
          description: `  ${description}  `,
          corrections: { NOMBRE: 'Ana' },
          purposeIds: ['cuenta'],
        }),
      ),
    ).toEqual({ body: { tipo: 'ACCESO', alcance: 'TODOS_MIS_DATOS', descripcion: description } });
  });

  it('la rectificación exige al menos un dato y lo envía en el orden del contrato', () => {
    expect(validateDraft(draft({ type: 'RECTIFICACION', scope: 'DATOS_ESPECIFICOS' }))).toEqual({
      errors: { corrections: 'Elige al menos un dato por corregir.' },
    });
    expect(
      validateDraft(
        draft({
          type: 'RECTIFICACION',
          scope: 'DATOS_ESPECIFICOS',
          corrections: { CORREO: ' ana@example.test ', NOMBRE: ' Ana María ' },
        }),
      ),
    ).toEqual({
      body: {
        tipo: 'RECTIFICACION',
        alcance: 'DATOS_ESPECIFICOS',
        descripcion: description,
        rectificaciones: [
          { campo: 'NOMBRE', valor: 'Ana María' },
          { campo: 'CORREO', valor: 'ana@example.test' },
        ],
      },
    });
  });

  it('valida cada dato rectificado por campo', () => {
    expect(
      validateDraft(
        draft({
          type: 'RECTIFICACION',
          scope: 'DATOS_ESPECIFICOS',
          corrections: {
            NOMBRE: ' ',
            APELLIDOS: 'x'.repeat(121),
            FECHA_NACIMIENTO: '2001-02-30',
            CORREO: 'sin-arroba',
          },
        }),
      ),
    ).toEqual({
      errors: {
        NOMBRE: 'Escribe el nombre correcto.',
        APELLIDOS: 'Usa como máximo 120 caracteres.',
        FECHA_NACIMIENTO: 'Usa una fecha válida con el formato AAAA-MM-DD.',
        CORREO: 'Escribe un correo válido.',
      },
    });
  });

  describe('fecha de nacimiento con reloj controlado', () => {
    const NOW = Date.parse('2026-11-29T18:00:00Z');
    const birthDate = (value: string) =>
      validateDraft(
        draft({ type: 'RECTIFICACION', scope: 'DATOS_ESPECIFICOS', corrections: { FECHA_NACIMIENTO: value } }),
      );

    beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
    afterEach(() => jest.restoreAllMocks());

    it('rechaza una fecha que no existe en el calendario', () => {
      expect(birthDate('2001-02-30')).toEqual({
        errors: { FECHA_NACIMIENTO: 'Usa una fecha válida con el formato AAAA-MM-DD.' },
      });
    });

    it('rechaza una fecha futura con el criterio del servidor', () => {
      expect(birthDate('2026-11-30')).toEqual({
        errors: { FECHA_NACIMIENTO: 'La fecha de nacimiento no puede ser futura.' },
      });
    });

    it('acepta una fecha válida anterior, incluido el día actual en UTC', () => {
      expect(birthDate('2001-02-28')).toMatchObject({
        body: { rectificaciones: [{ campo: 'FECHA_NACIMIENTO', valor: '2001-02-28' }] },
      });
      expect(birthDate('2026-11-29')).toMatchObject({
        body: { rectificaciones: [{ campo: 'FECHA_NACIMIENTO', valor: '2026-11-29' }] },
      });
    });
  });

  it('solo oposición y revocación envían finalidades, sin repetirlas', () => {
    expect(
      validateDraft(
        draft({ type: 'OPOSICION', scope: 'DATOS_ESPECIFICOS', purposeIds: ['metricas', 'metricas'] }),
      ),
    ).toEqual({
      body: {
        tipo: 'OPOSICION',
        alcance: 'DATOS_ESPECIFICOS',
        descripcion: description,
        finalidadesIds: ['metricas'],
      },
    });
  });

  it('limita la descripción a 2000 caracteres', () => {
    expect(
      validateDraft(draft({ type: 'ACCESO', scope: 'TODOS_MIS_DATOS', description: 'x'.repeat(2001) })),
    ).toEqual({ errors: { description: 'Usa como máximo 2000 caracteres.' } });
  });
});
