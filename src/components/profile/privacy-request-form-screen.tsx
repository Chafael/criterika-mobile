import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertDialog } from '@/components/alert/alert-dialog';
import { DemoNotice } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import {
  correctionFields,
  privacyRequestTypes,
  privacyScopes,
  type CorrectionField,
} from '@/data/privacy-api';
import {
  acceptsPurposes,
  emptyDraft,
  validateDraft,
  type DraftErrors,
  type DraftField,
  type PrivacyRequestDraft,
} from '@/data/privacy-request-form';
import {
  dismissPrivacySubmission,
  openPrivacyForm,
  submitPrivacyRequest,
  usePrivacy,
  waitSeconds,
  type CreateState,
  type LivePrivacy,
} from '@/data/privacy-store';
import { spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import {
  correctionLabels,
  createdCopy,
  createProblemCopy,
  requestTypeHints,
  requestTypeLabels,
  retryableCreateProblems,
  scopeLabels,
} from './privacy-messages';
import { Choice, PrivacyField, privacyStyles, ScreenHeader, SectionTitle, useRerenderAt } from './privacy-ui';

const correctionInput: Record<CorrectionField, { keyboard: 'default' | 'email-address'; placeholder?: string }> = {
  NOMBRE: { keyboard: 'default' },
  APELLIDOS: { keyboard: 'default' },
  FECHA_NACIMIENTO: { keyboard: 'default', placeholder: 'AAAA-MM-DD' },
  CORREO: { keyboard: 'email-address' },
};

/**
 * New privacy request by type and scope. Corrections are requested here and
 * resolved by the controller: the basic editor never changes email or birth date.
 */
export function PrivacyRequestFormScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = usePrivacy();
  const [draft, setDraft] = useState<PrivacyRequestDraft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});

  useEffect(() => {
    void openPrivacyForm();
    // A result left by an earlier visit is not shown again.
    dismissPrivacySubmission();
  }, []);

  const live = state.mode === 'live' ? state : null;
  const submitting = live?.create.status === 'submitting';
  useRerenderAt(live?.createRetryAt ?? null);
  const wait = waitSeconds(live?.createRetryAt ?? null);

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

  function togglePurpose(id: string) {
    const purposeIds = draft.purposeIds.includes(id)
      ? draft.purposeIds.filter((item) => item !== id)
      : [...draft.purposeIds, id];
    change({ purposeIds }, []);
  }

  function submit() {
    const result = validateDraft(draft);
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void submitPrivacyRequest(result.body);
  }

  if (!live)
    return (
      <View style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <ScreenHeader title="Nueva solicitud" />
        <View style={privacyStyles.list}>
          <DemoNotice message="Las solicitudes de privacidad se envían con una cuenta del servidor." />
        </View>
      </View>
    );

  return (
    <View style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Nueva solicitud" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[privacyStyles.list, { paddingBottom: insets.bottom + spacing.block }]}>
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
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              Tu perfil no cambia al enviar la solicitud: el responsable revisa y aplica la corrección.
            </Text>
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

        {acceptsPurposes(draft.type) ? <PurposePicker state={live} draft={draft} onToggle={togglePurpose} /> : null}

        <PrivacyField
          label="Descripción"
          multiline
          maxLength={2000}
          value={draft.description}
          editable={!submitting}
          error={errors.description}
          placeholder="Explica qué necesitas"
          onChangeText={(description) => change({ description }, ['description'])}
        />
        <PrimaryButton
          label={submitting ? 'Enviando…' : wait ? `Espera ${wait} s` : 'Enviar solicitud'}
          accessibilityLabel="Enviar solicitud"
          disabled={submitting || wait !== undefined}
          height={48}
          onPress={submit}
        />
      </ScrollView>
      <CreateDialog create={live.create} onRetry={submit} />
    </View>
  );
}

function FieldError({ message }: { message?: string }) {
  const colors = useColors();
  if (!message) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[typography.body, { color: profilePalette(colors).danger }]}>
      {message}
    </Text>
  );
}

/** Purposes of the notice in force. If they cannot be read, the description is enough. */
function PurposePicker({
  state,
  draft,
  onToggle,
}: {
  state: LivePrivacy;
  draft: PrivacyRequestDraft;
  onToggle: (id: string) => void;
}) {
  const colors = useColors();
  const purposes = state.purposes.value;
  return (
    <View style={privacyStyles.gap}>
      <SectionTitle>FINALIDADES</SectionTitle>
      {purposes && purposes.length > 0 ? (
        purposes.map((purpose) => (
          <Choice
            key={purpose.id}
            kind="checkbox"
            label={purpose.descripcion}
            selected={draft.purposeIds.includes(purpose.id)}
            disabled={state.create.status === 'submitting'}
            onPress={() => onToggle(purpose.id)}
          />
        ))
      ) : (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {state.purposes.status === 'loading'
            ? 'Cargando finalidades del Aviso de privacidad…'
            : 'Indica en la descripción a qué tratamiento te refieres.'}
        </Text>
      )}
    </View>
  );
}

function CreateDialog({ create, onRetry }: { create: CreateState; onRetry: () => void }) {
  useRerenderAt(create.status === 'failed' ? create.retryAt : null);
  if (create.status === 'idle' || create.status === 'submitting') return null;
  if (create.status === 'created') {
    const { receipt } = create;
    return (
      <AlertDialog
        visible
        {...createdCopy(receipt.folio, receipt.responseDueAt)}
        primaryLabel="Ver solicitud"
        onPrimary={() => {
          dismissPrivacySubmission();
          router.replace({ pathname: '/privacidad-solicitud', params: { id: receipt.id } });
        }}
      />
    );
  }
  const wait = waitSeconds(create.retryAt);
  const copy = createProblemCopy(create.problem, wait);
  if (!retryableCreateProblems.has(create.problem))
    return (
      <AlertDialog
        visible
        {...copy}
        primaryLabel={create.problem === 'invalid' ? 'Corregir' : 'Entendido'}
        onPrimary={dismissPrivacySubmission}
      />
    );
  return (
    <AlertDialog
      visible
      {...copy}
      primaryLabel={wait ? `Espera ${wait} s` : 'Reintentar'}
      primaryDisabled={wait !== undefined}
      onPrimary={onRetry}
      secondaryLabel="Cancelar"
      onSecondary={dismissPrivacySubmission}
    />
  );
}
