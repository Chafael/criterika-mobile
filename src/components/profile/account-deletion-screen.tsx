import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/primary-button';
import {
  attachAccountDeletion,
  dismissAccountDeletion,
  finishAccountDeletion,
  getAccountDeletion,
  submitAccountDeletion,
  useAccountDeletion,
} from '@/data/account-deletion';
import { waitSeconds } from '@/data/privacy-store';
import { spacing, typography, useColors } from '@/theme';

import { deletionConsequences, deletionProblemMessages } from './account-deletion-messages';
import { profilePalette } from './palette';
import { Choice, privacyStyles, ScreenHeader, SectionTitle, useRerenderAt } from './privacy-ui';

/**
 * "Eliminar mi cuenta": explains what happens, asks for an explicit
 * acknowledgment and, through the reusable confirmation, for the password.
 * The request is accepted, not executed: the account is restricted and the
 * sessions are closed, and the erasure follows the review and retention rules.
 */
export function AccountDeletionScreen() {
  const colors = useColors();
  const palette = profilePalette(colors);
  const insets = useSafeAreaInsets();
  const state = useAccountDeletion();
  const [understood, setUnderstood] = useState(false);

  useEffect(() => {
    attachAccountDeletion();
    return () => {
      if (getAccountDeletion().status === 'done') void finishAccountDeletion();
      else dismissAccountDeletion();
    };
  }, []);

  const retryAt = state.status === 'failed' ? state.retryAt : null;
  useRerenderAt(retryAt);
  const wait = waitSeconds(retryAt);
  const submitting = state.status === 'submitting';

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Eliminar mi cuenta" />
      <ScrollView
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}
        keyboardShouldPersistTaps="handled">
        {state.status === 'done' ? (
          <View style={privacyStyles.gap}>
            <Text
              accessibilityRole="header"
              style={[typography.headline, { color: colors.textPrimary }]}>
              Solicitud recibida
            </Text>
            <Text selectable style={[typography.label, { color: colors.textPrimary }]}>
              Folio {state.receipt.request.folio}
            </Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              {state.receipt.message}
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {state.receipt.request.message}
            </Text>
            <PrimaryButton
              label="Continuar"
              height={48}
              onPress={() => void finishAccountDeletion()}
            />
          </View>
        ) : (
          <View style={privacyStyles.gap}>
            <SectionTitle>QUÉ PASA SI LA ELIMINAS</SectionTitle>
            {deletionConsequences.map((line) => (
              <Text key={line} style={[typography.body, { color: colors.textPrimary }]}>
                {`• ${line}`}
              </Text>
            ))}
            <Choice
              kind="checkbox"
              label="Entiendo lo que implica y quiero enviar la solicitud"
              selected={understood}
              disabled={submitting}
              onPress={() => setUnderstood((value) => !value)}
            />
            {state.status === 'failed' ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[typography.body, { color: palette.danger }]}>
                {deletionProblemMessages[state.problem]}
              </Text>
            ) : null}
            <PrimaryButton
              label={
                submitting
                  ? 'Enviando…'
                  : wait !== undefined
                    ? `Disponible en ${wait} s`
                    : 'Eliminar mi cuenta'
              }
              height={48}
              disabled={!understood || submitting || wait !== undefined}
              accessibilityHint="Te pediremos tu contraseña antes de enviar la solicitud"
              palette={{ face: palette.danger, shadow: palette.danger, label: '#FFFFFF' }}
              onPress={() => void submitAccountDeletion()}
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}
