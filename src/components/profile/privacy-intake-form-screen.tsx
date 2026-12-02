import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertDialog } from '@/components/alert/alert-dialog';
import { PrimaryButton } from '@/components/primary-button';
import {
  correctionFields,
  privacyRequestTypes,
  privacyScopes,
  type CorrectionField,
} from '@/data/privacy-api';
import {
  emptyDraft,
  validateDraft,
  type DraftErrors,
  type DraftField,
  type PrivacyRequestDraft,
} from '@/data/privacy-request-form';
import {
  dismissExternalCreate,
  intakeWaitSeconds,
  submitExternalRequest,
  usePrivacyIntake,
} from '@/data/privacy-intake-store';
import { spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import { intakeProblemMessages } from './privacy-intake-messages';
import {
  correctionLabels,
  createdCopy,
  requestTypeHints,
  requestTypeLabels,
  scopeLabels,
} from './privacy-messages';
import {
  Choice,
  PrivacyField,
  privacyStyles,
  ScreenHeader,
  SectionTitle,
  useRerenderAt,
} from './privacy-ui';

const NAME_MAX = 120;

const correctionInput: Record<
  CorrectionField,
  { keyboard: 'default' | 'email-address'; placeholder?: string }
> = {
  NOMBRE: { keyboard: 'default' },
  APELLIDOS: { keyboard: 'default' },
  FECHA_NACIMIENTO: { keyboard: 'default', placeholder: 'AAAA-MM-DD' },
  CORREO: { keyboard: 'email-address' },
};

/** New request with the intake credential: the same rules as an own request plus the requester's name. */
export function PrivacyIntakeFormScreen() {
  const colors = useColors();
  const palette = profilePalette(colors);
  const insets = useSafeAreaInsets();
  const state = usePrivacyIntake();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PrivacyRequestDraft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});

  useEffect(() => {
    dismissExternalCreate();
  }, []);
  useEffect(() => {
    if (state.stage !== 'verified') router.dismissTo('/privacidad-externa');
  }, [state.stage]);

  const create = state.create;
  const submitting = create.status === 'busy';
  useRerenderAt(create.status === 'failed' ? create.retryAt : null);
  const wait = create.status === 'failed' ? intakeWaitSeconds(create.retryAt) : undefined;

  function change(next: Partial<PrivacyRequestDraft>, cleared: DraftField[]) {
    setDraft((current) => ({ ...current, ...next }));
    setErrors((current) => {
      const rest = { ...current };
      cleared.forEach((field) => delete rest[field]);
      return rest;
    });
  }

  function toggleCorrection(field: CorrectionField) {
    const corrections = { ...draft.corrections };
    if (corrections[field] === undefined) corrections[field] = '';
    else delete corrections[field];
    change({ corrections }, [field, 'corrections']);
  }

  function submit() {
    const trimmed = name.trim();
    const result = validateDraft(draft);
    const invalidName = !trimmed || trimmed.length > NAME_MAX;
    setNameError(invalidName ? `Escribe tu nombre (máximo ${NAME_MAX} caracteres).` : null);
    if ('errors' in result) setErrors(result.errors);
    else setErrors({});
    if ('errors' in result || invalidName) return;
    void submitExternalRequest({ ...result.body, nombreSolicitante: trimmed });
  }

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Nueva solicitud" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Se revisará tu identidad o representación antes de entregarte datos. Verificar el correo
          no basta para acceder al perfil de una cuenta.
        </Text>
        <PrivacyField
          label="Nombre de quien solicita"
          value={name}
          editable={!submitting}
          autoCapitalize="words"
          maxLength={NAME_MAX}
          error={nameError}
          onChangeText={(value) => {
            setName(value);
            setNameError(null);
          }}
        />
        <SectionTitle>TIPO DE SOLICITUD</SectionTitle>
        <View accessibilityRole="radiogroup" style={privacyStyles.gap}>
          {privacyRequestTypes.map((type) => (
            <Choice
              key={type}
              kind="radio"
              label={requestTypeLabels[type]}
              hint={requestTypeHints[type]}
              selected={draft.type === type}
              disabled={submitting}
              onPress={() => change({ type }, ['type', 'corrections', ...correctionFields])}
            />
          ))}
        </View>
        <FieldError message={errors.type} />
        <SectionTitle>ALCANCE</SectionTitle>
        <View accessibilityRole="radiogroup" style={privacyStyles.gap}>
          {privacyScopes.map((scope) => (
            <Choice
              key={scope}
              kind="radio"
              label={scopeLabels[scope]}
              selected={draft.scope === scope}
              disabled={submitting}
              onPress={() => change({ scope }, ['scope'])}
            />
          ))}
        </View>
        <FieldError message={errors.scope} />
        {draft.type === 'RECTIFICACION' ? (
          <View style={privacyStyles.gap}>
            <SectionTitle>DATOS POR CORREGIR</SectionTitle>
            {correctionFields.map((field) => (
              <View key={field} style={privacyStyles.gap}>
                <Choice
                  kind="checkbox"
                  label={`Corregir ${correctionLabels[field]}`}
                  selected={draft.corrections[field] !== undefined}
                  disabled={submitting}
                  onPress={() => toggleCorrection(field)}
                />
                {draft.corrections[field] !== undefined ? (
                  <PrivacyField
                    label={`${correctionLabels[field]} correcto`}
                    value={draft.corrections[field]}
                    editable={!submitting}
                    autoCapitalize={field === 'CORREO' ? 'none' : 'words'}
                    keyboardType={correctionInput[field].keyboard}
                    placeholder={correctionInput[field].placeholder}
                    maxLength={field === 'CORREO' ? 254 : 120}
                    error={errors[field]}
                    onChangeText={(value) =>
                      change({ corrections: { ...draft.corrections, [field]: value } }, [field])
                    }
                  />
                ) : null}
              </View>
            ))}
            <FieldError message={errors.corrections} />
          </View>
        ) : null}
        <PrivacyField
          label="Descripción"
          multiline
          maxLength={2000}
          value={draft.description}
          editable={!submitting}
          error={errors.description}
          placeholder="Explica qué necesitas. Para oposición o revocación, indica el tratamiento."
          onChangeText={(description) => change({ description }, ['description'])}
        />
        {create.status === 'failed' ? (
          <Text accessibilityRole="alert" style={[typography.body, { color: palette.danger }]}>
            {intakeProblemMessages[create.problem]}
          </Text>
        ) : null}
        <PrimaryButton
          label={submitting ? 'Enviando…' : wait ? `Espera ${wait} s` : 'Enviar solicitud'}
          accessibilityLabel="Enviar solicitud"
          disabled={submitting || wait !== undefined}
          height={48}
          onPress={submit}
        />
      </ScrollView>
      {state.created ? (
        <AlertDialog
          visible
          {...createdCopy(state.created.folio, state.created.responseDueAt)}
          primaryLabel="Ver mis solicitudes"
          onPrimary={() => {
            dismissExternalCreate();
            router.dismissTo('/privacidad-externa');
          }}
        />
      ) : null}
    </View>
  );
}

function FieldError({ message }: { message?: string }) {
  const colors = useColors();
  if (!message) return null;
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[typography.body, { color: profilePalette(colors).danger }]}>
      {message}
    </Text>
  );
}
