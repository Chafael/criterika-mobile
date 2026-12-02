import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import {
  intakeWaitSeconds,
  openExternalStatus,
  usePrivacyIntake,
} from '@/data/privacy-intake-store';
import { spacing, typography, useColors } from '@/theme';

import { EvidenceSection } from './evidence-section';
import { intakeProblemMessages, intakeRequestNotFound } from './privacy-intake-messages';
import { privacyDate, privacyDateTime, requestTypeLabels, stateLabels } from './privacy-messages';
import { privacyStyles, ScreenHeader, useRerenderAt } from './privacy-ui';

/** Minimal state of a case of the verified address; the external channel never shows personal data. */
export function PrivacyIntakeStatusScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = usePrivacyIntake();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  useEffect(() => {
    if (state.stage !== 'verified') router.dismissTo('/privacidad-externa');
    else if (id) void openExternalStatus(id);
  }, [id, state.stage]);

  const { detail } = state;
  useRerenderAt(detail.retryAt);
  const value = detail.requestId === id ? detail.value : null;
  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Solicitud" />
      <ScrollView
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}>
        {value ? (
          <View style={privacyStyles.gap}>
            <Text
              accessibilityRole="header"
              style={[typography.headline, { color: colors.textPrimary }]}>
              {requestTypeLabels[value.type]}
            </Text>
            <Text selectable style={[typography.label, { color: colors.textPrimary }]}>
              Folio {value.folio}
            </Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              Estado: {stateLabels[value.state]}
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              Recibida el {privacyDateTime(value.createdAt)}. Respuesta a más tardar el{' '}
              {privacyDate(value.responseDueAt)}
              {value.executionDueAt
                ? `; ejecución a más tardar el ${privacyDate(value.executionDueAt)}`
                : ''}
              .
            </Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{value.message}</Text>
            <EvidenceSection
              channel="intake"
              requestId={value.id}
              closed={value.state === 'COMPLETADA'}
            />
          </View>
        ) : detail.status === 'error' ? (
          <View style={privacyStyles.gap}>
            <Text
              accessibilityRole="alert"
              style={[typography.body, { color: colors.textPrimary }]}>
              {detail.problem === 'not-found'
                ? intakeRequestNotFound
                : intakeProblemMessages[detail.problem ?? 'failed']}
            </Text>
            {detail.problem !== 'not-found' && id ? (
              <PrimaryButton
                label={
                  intakeWaitSeconds(detail.retryAt) !== undefined
                    ? `Espera ${intakeWaitSeconds(detail.retryAt)} s`
                    : 'Reintentar'
                }
                height={48}
                disabled={intakeWaitSeconds(detail.retryAt) !== undefined}
                onPress={() => void openExternalStatus(id)}
              />
            ) : null}
          </View>
        ) : (
          <LoadingState label="Cargando solicitud" />
        )}
      </ScrollView>
    </View>
  );
}
