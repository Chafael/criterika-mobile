import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/primary-button';
import {
  discardEmailConfirmation,
  receiveConfirmationToken,
  submitEmailConfirmation,
  useEmailConfirmation,
} from '@/data/email-confirmation';
import { waitSeconds } from '@/data/privacy-store';
import { currentSession, leaveEndedSession, signOut } from '@/data/session';
import { spacing, typography, useColors } from '@/theme';

import { emailConfirmationProblemMessages } from './email-confirmation-messages';
import { PrivacyField, privacyStyles, ScreenHeader, useRerenderAt } from './privacy-ui';

/**
 * Confirms the new address of an approved rectification. It opens from the
 * link of the mail (the token is read from the route and removed from it) or
 * by pasting the code. It works with or without a session: confirming closes
 * the earlier sessions.
 */
export function EmailConfirmationScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = useEmailConfirmation();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const [typed, setTyped] = useState('');
  const linked = Array.isArray(params.token) ? params.token[0] : params.token;

  useEffect(() => {
    if (linked === undefined) return;
    receiveConfirmationToken(linked);
    router.setParams({ token: undefined });
  }, [linked]);

  useEffect(() => () => discardEmailConfirmation(), []);

  const retryAt = state.status === 'failed' ? state.retryAt : null;
  useRerenderAt(retryAt);
  const waiting = waitSeconds(retryAt) !== undefined;
  const confirming = state.status === 'confirming';

  const confirm = () => {
    if (state.status === 'idle' || (state.status === 'failed' && state.problem === 'malformed')) {
      if (!receiveConfirmationToken(typed)) return;
      setTyped('');
    }
    void submitEmailConfirmation();
  };

  const finish = async () => {
    const open = currentSession();
    discardEmailConfirmation();
    if (open?.backend) await leaveEndedSession(open.backend.sessionId, 'session-revoked');
    else if (open) await signOut();
    router.replace('/inicio-sesion');
  };

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Confirmar correo" />
      <ScrollView
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}
        keyboardShouldPersistTaps="handled">
        {state.status === 'confirmed' ? (
          <View style={privacyStyles.gap}>
            <Text
              accessibilityRole="header"
              style={[typography.headline, { color: colors.textPrimary }]}>
              Correo confirmado
            </Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              Tu cuenta ya usa la nueva dirección. Por seguridad se cerraron tus sesiones
              anteriores: inicia sesión de nuevo con el correo nuevo.
            </Text>
            <PrimaryButton label="Iniciar sesión" height={48} onPress={() => void finish()} />
          </View>
        ) : (
          <View style={privacyStyles.gap}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              Confirma la nueva dirección de tu cuenta con el código del correo que recibiste. Hasta
              que lo confirmes, tu correo actual no cambia. El código vence a los 10 minutos y solo
              se usa una vez.
            </Text>
            {state.status === 'idle' ||
            (state.status === 'failed' && state.problem === 'malformed') ? (
              <PrivacyField
                label="Código del correo"
                value={typed}
                onChangeText={setTyped}
                autoCapitalize="none"
                maxLength={4200}
                editable
                placeholder="Pega aquí el código o el enlace"
              />
            ) : null}
            {state.status === 'failed' ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[typography.body, styles.problem, { color: colors.textPrimary }]}>
                {emailConfirmationProblemMessages[state.problem]}
              </Text>
            ) : null}
            <PrimaryButton
              label={confirming ? 'Confirmando…' : 'Confirmar correo'}
              height={48}
              disabled={
                confirming || waiting || (state.status === 'failed' && !canSend(state.problem))
              }
              onPress={confirm}
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/** A definitive answer needs a new code; only a limit or an unknown outcome can resend. */
function canSend(problem: string) {
  return problem === 'rate-limited' || problem === 'uncertain' || problem === 'malformed';
}

const styles = StyleSheet.create({
  problem: { paddingVertical: spacing.sm },
});
