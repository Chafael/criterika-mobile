import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { EconomyError } from '@/data/economy-api';
import type { ExternalStatus } from '@/data/privacy-intake-api';
import {
  intakeWaitSeconds,
  leavePrivacyIntake,
  loadExternalStatuses,
  loadMoreExternalStatuses,
  resendIntakeCode,
  restartIntake,
  startIntake,
  usePrivacyIntake,
  verifyIntakeCode,
  type IntakeAction,
  type IntakeState,
} from '@/data/privacy-intake-store';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { intakeProblemMessages, tokenExpiredMessage } from './privacy-intake-messages';
import { privacyDate, requestTypeLabels, stateLabels } from './privacy-messages';
import { profilePalette } from './palette';
import {
  PrivacyField,
  privacyStyles,
  ScreenHeader,
  SectionTitle,
  useRerenderAt,
} from './privacy-ui';

const openForm = () => router.push('/privacidad-externa-nueva');
const openCase = (id: string) =>
  router.push({ pathname: '/privacidad-externa-solicitud', params: { id } });

/**
 * Privacy requests without a player session. The address is verified with a
 * code sent by mail; the resulting 30-minute token lives in memory and is the
 * only credential of these screens. Leaving the channel erases it.
 */
export function PrivacyIntakeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = usePrivacyIntake();

  useEffect(() => () => leavePrivacyIntake(), []);
  useEffect(() => {
    if (state.stage === 'verified') void loadExternalStatuses();
  }, [state.stage]);

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Privacidad sin cuenta" />
      {state.stage === 'verified' ? (
        <Verified state={state} bottom={insets.bottom} />
      ) : (
        <View style={[privacyStyles.list, { paddingBottom: insets.bottom + spacing.block }]}>
          {state.stage === 'email' ? <EmailStep state={state} /> : <CodeStep state={state} />}
        </View>
      )}
    </View>
  );
}

function ActionMessage({ action }: { action: IntakeAction }) {
  const colors = useColors();
  if (action.status !== 'failed') return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[typography.body, { color: profilePalette(colors).danger }]}>
      {intakeProblemMessages[action.problem]}
    </Text>
  );
}

function waitOf(action: IntakeAction): number | undefined {
  return action.status === 'failed' ? intakeWaitSeconds(action.retryAt) : undefined;
}

function EmailStep({ state }: { state: IntakeState }) {
  const colors = useColors();
  const [email, setEmail] = useState(state.email);
  useRerenderAt(state.start.status === 'failed' ? state.start.retryAt : null);
  const wait = waitOf(state.start);
  const busy = state.start.status === 'busy';
  return (
    <View style={privacyStyles.gap}>
      <Text style={[typography.body, { color: colors.textPrimary }]}>
        Si no puedes entrar a tu cuenta, o no tienes una, puedes enviar y consultar solicitudes de
        privacidad con tu correo. Te enviaremos un código de seis dígitos para comprobar que es
        tuyo.
      </Text>
      {state.notice === 'token-expired' ? (
        <Text accessibilityRole="alert" style={[typography.body, { color: colors.textPrimary }]}>
          {tokenExpiredMessage}
        </Text>
      ) : null}
      <PrivacyField
        label="Correo electrónico"
        value={email}
        editable={!busy}
        keyboardType="email-address"
        autoCapitalize="none"
        maxLength={254}
        onChangeText={setEmail}
      />
      <ActionMessage action={state.start} />
      <PrimaryButton
        label={busy ? 'Enviando…' : wait !== undefined ? `Espera ${wait} s` : 'Enviar código'}
        accessibilityLabel="Enviar código"
        height={48}
        disabled={busy || wait !== undefined}
        onPress={() => void startIntake(email)}
      />
    </View>
  );
}

function CodeStep({ state }: { state: IntakeState }) {
  const colors = useColors();
  const [code, setCode] = useState('');
  useRerenderAt(state.verify.status === 'failed' ? state.verify.retryAt : null);
  const resendAt = state.challenge ? Date.parse(state.challenge.resendAvailableAt) : null;
  useRerenderAt(resendAt);
  const wait = waitOf(state.verify);
  const resendWait = intakeWaitSeconds(resendAt);
  const busy = state.verify.status === 'busy';
  const closed = state.verify.status === 'failed' && state.verify.problem === 'challenge-closed';
  return (
    <View style={privacyStyles.gap}>
      <Text style={[typography.body, { color: colors.textPrimary }]}>
        Si el correo puede recibir mensajes, te llegará un código de seis dígitos. Vence en diez
        minutos y tienes cinco intentos.
      </Text>
      <PrivacyField
        label="Código de seis dígitos"
        value={code}
        editable={!busy}
        keyboardType="number-pad"
        maxLength={6}
        onChangeText={(value) => setCode(value.replace(/\D/g, ''))}
      />
      <ActionMessage action={state.verify} />
      <PrimaryButton
        label={busy ? 'Verificando…' : wait !== undefined ? `Espera ${wait} s` : 'Verificar'}
        accessibilityLabel="Verificar"
        height={48}
        disabled={busy || wait !== undefined || closed}
        onPress={() => void verifyIntakeCode(code)}
      />
      <PrimaryButton
        label={
          resendWait !== undefined ? `Pedir otro código en ${resendWait} s` : 'Pedir otro código'
        }
        accessibilityLabel="Pedir otro código"
        height={48}
        disabled={busy || resendWait !== undefined || wait !== undefined}
        palette={{
          face: colors.surfaceChip,
          shadow: colors.surfaceChip,
          label: colors.textPrimary,
        }}
        onPress={() => void resendIntakeCode()}
      />
      <Pressable accessibilityRole="button" onPress={restartIntake} style={styles.link}>
        <Text style={[typography.label, { color: colors.primary }]}>Usar otro correo</Text>
      </Pressable>
    </View>
  );
}

function Verified({ state, bottom }: { state: IntakeState; bottom: number }) {
  const { list } = state;
  useRerenderAt(list.retryAt);
  const showList = list.status === 'ready' || list.items.length > 0;
  return (
    <FlatList
      data={showList ? list.items : []}
      keyExtractor={(item) => item.id}
      contentContainerStyle={[privacyStyles.list, { paddingBottom: bottom + spacing.block }]}
      ListHeaderComponent={
        <View style={privacyStyles.gap}>
          <Text style={[typography.body]}>Verificado: {state.email}</Text>
          <PrimaryButton label="Nueva solicitud" height={48} onPress={openForm} />
          <SectionTitle>SOLICITUDES DE ESTE CORREO</SectionTitle>
          {list.status === 'error' ? (
            <ErrorState
              message={intakeProblemMessages[list.problem ?? 'failed']}
              retryAfterSeconds={intakeWaitSeconds(list.retryAt)}
              cause={new EconomyError(list.problem ?? 'failed')}
              onRetry={() => void loadExternalStatuses()}
            />
          ) : !showList ? (
            <LoadingState label="Cargando solicitudes" />
          ) : list.items.length === 0 ? (
            <EmptyState message="Este correo todavía no tiene solicitudes." />
          ) : null}
        </View>
      }
      ListFooterComponent={
        list.nextCursor ? (
          <PrimaryButton
            label={list.more === 'loading' ? 'Cargando…' : 'Cargar más'}
            height={48}
            disabled={list.more === 'loading'}
            onPress={() => void loadMoreExternalStatuses()}
          />
        ) : undefined
      }
      renderItem={({ item }) => <StatusRow item={item} />}
    />
  );
}

function StatusRow({ item }: { item: ExternalStatus }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${requestTypeLabels[item.type]}, folio ${item.folio}, ${stateLabels[item.state]}`}
      onPress={() => openCase(item.id)}
      style={[styles.row, { backgroundColor: colors.surfaceRaised, boxShadow: shadows.card }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.shield color={colors.textPrimary} />
      </View>
      <View style={privacyStyles.flex}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          {requestTypeLabels[item.type]}
        </Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          Folio {item.folio} · {stateLabels[item.state]} · {privacyDate(item.createdAt)}
        </Text>
      </View>
      <icons.chevronForward color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 44, justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
