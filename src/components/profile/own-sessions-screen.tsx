import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertDialog } from '@/components/alert/alert-dialog';
import { DemoNotice, EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import type { OwnSession } from '@/data/account-security-api';
import { economyErrorMessage } from '@/data/economy-api';
import { useIdentityConfirmation } from '@/data/identity-confirmation';
import {
  askRevokeSession,
  cancelRevokeSession,
  confirmRevokeSession,
  listWaitSeconds,
  loadMoreOwnSessions,
  openOwnSessions,
  retryOwnSessions,
  revokeWaitSeconds,
  useOwnSessions,
  type LiveOwnSessions,
} from '@/data/own-sessions-store';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import {
  confirmCopy,
  retryableProblems,
  revokedCopy,
  revokeProblemCopy,
  sessionDate,
} from './own-sessions-messages';

/** Re-renders once `until` passes, so a 429 wait unlocks its button. The timer is always cleared. */
function useRerenderAt(until: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const delay = until - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [until]);
}

/** Sessions of the account, read from the server each time the screen opens. */
export function OwnSessionsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = useOwnSessions();

  useEffect(() => {
    void openOwnSessions();
  }, []);

  const live = state.mode === 'live' ? state : null;
  const showList = live !== null && (live.status === 'ready' || live.items.length > 0);

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          hitSlop={12}
          onPress={() => router.back()}
          style={styles.back}>
          <icons.arrowBack color={colors.textPrimary} />
        </Pressable>
        <Text
          accessibilityRole="header"
          style={[typography.headline, { color: colors.textPrimary }]}>
          Sesiones activas
        </Text>
      </View>
      <FlatList
        data={showList ? live.items : []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.block }]}
        ListHeaderComponent={<ListHeader state={state} />}
        ListFooterComponent={showList ? <ListFooter state={live} /> : undefined}
        renderItem={({ item }) => (
          <SessionRow
            session={item}
            disabled={live?.revoke.status === 'revoking'}
            onRevoke={() => askRevokeSession(item.id)}
          />
        )}
      />
      {live ? <RevokeDialog state={live} /> : null}
    </View>
  );
}

function ListHeader({ state }: { state: ReturnType<typeof useOwnSessions> }) {
  const colors = useColors();
  useRerenderAt(state.mode === 'live' ? state.retryAt : null);
  if (state.mode === 'demo')
    return (
      <DemoNotice message="Las sesiones solo existen con una cuenta del servidor. Conecta la app a la API para verlas." />
    );
  const intro = (
    <Text style={[typography.body, { color: colors.textSecondary }]}>
      Cerrar una sesión quita su acceso a tu cuenta. Solo mostramos lo que el servidor registra:
      cuándo empezó y cuándo vence.
    </Text>
  );
  if (state.status === 'error')
    return (
      <View style={styles.gap}>
        {intro}
        <ErrorState
          message={economyErrorMessage(state.error)}
          retryAfterSeconds={listWaitSeconds(state)}
          cause={state.error}
          onRetry={() => void retryOwnSessions()}
        />
      </View>
    );
  if (state.status !== 'ready' && state.items.length === 0)
    return (
      <View style={styles.gap}>
        {intro}
        <LoadingState label="Cargando sesiones" />
      </View>
    );
  if (state.status === 'ready' && state.items.length === 0)
    return (
      <View style={styles.gap}>
        {intro}
        <EmptyState message="No encontramos sesiones activas." />
      </View>
    );
  return intro;
}

function ListFooter({ state }: { state: LiveOwnSessions }) {
  if (state.status === 'loading') return <LoadingState label="Actualizando sesiones" />;
  if (state.more === 'loading') return <LoadingState label="Cargando más sesiones" />;
  if (state.more === 'error') {
    const invalidCursor = state.moreError?.code === 'INVALID_CURSOR';
    return (
      <ErrorState
        message={economyErrorMessage(state.moreError)}
        retryLabel={invalidCursor ? 'Volver a cargar' : 'Reintentar'}
        retryAfterSeconds={listWaitSeconds(state)}
        cause={state.moreError}
        onRetry={() => void retryOwnSessions()}
      />
    );
  }
  if (state.nextCursor)
    return (
      <PrimaryButton
        label="Cargar más sesiones"
        height={44}
        onPress={() => void loadMoreOwnSessions()}
      />
    );
  return null;
}

function SessionRow({
  session,
  disabled,
  onRevoke,
}: {
  session: OwnSession;
  disabled: boolean;
  onRevoke: () => void;
}) {
  const colors = useColors();
  const started = sessionDate(session.createdAt);
  const expires = sessionDate(session.expiresAt);
  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.shield color={colors.textPrimary} />
      </View>
      <View style={styles.rowText}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          {session.current ? 'Este dispositivo' : 'Otra sesión'}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Iniciada el {started}
        </Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          Vence el {expires}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Cerrar sesión iniciada el ${started}${session.current ? ' (este dispositivo)' : ''}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={8}
        onPress={onRevoke}
        style={[styles.revoke, { borderColor: colors.textSecondary, opacity: disabled ? 0.5 : 1 }]}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>Cerrar</Text>
      </Pressable>
    </View>
  );
}

function RevokeDialog({ state }: { state: LiveOwnSessions }) {
  const { revoke } = state;
  const identity = useIdentityConfirmation();
  useRerenderAt(state.revokeRetryAt);
  const wait = revokeWaitSeconds(state);
  // The identity confirmation has its own dialog; two modals would stack.
  const visible = revoke.status !== 'idle' && identity.status !== 'asking';
  const confirm = () => void confirmRevokeSession();

  if (revoke.status === 'idle') return null;
  if (revoke.status === 'confirming' || revoke.status === 'revoking') {
    const busy = revoke.status === 'revoking';
    return (
      <AlertDialog
        visible={visible}
        {...confirmCopy(revoke.target)}
        primaryLabel={busy ? 'Cerrando…' : wait ? `Espera ${wait} s` : 'Cerrar sesión'}
        primaryDisabled={busy || wait !== undefined}
        onPrimary={confirm}
        secondaryLabel={busy ? undefined : 'Cancelar'}
        onSecondary={busy ? undefined : cancelRevokeSession}
        onRequestClose={busy ? () => undefined : cancelRevokeSession}
      />
    );
  }
  if (revoke.status === 'revoked')
    return (
      <AlertDialog
        visible={visible}
        {...revokedCopy}
        primaryLabel="Entendido"
        onPrimary={cancelRevokeSession}
      />
    );
  const copy = revokeProblemCopy(revoke.problem, wait);
  if (!retryableProblems.has(revoke.problem))
    return (
      <AlertDialog
        visible={visible}
        {...copy}
        primaryLabel="Entendido"
        onPrimary={cancelRevokeSession}
      />
    );
  return (
    <AlertDialog
      visible={visible}
      {...copy}
      primaryLabel={wait ? `Espera ${wait} s` : 'Reintentar'}
      primaryDisabled={wait !== undefined}
      onPrimary={confirm}
      secondaryLabel="Cancelar"
      onSecondary={cancelRevokeSession}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
  },
  back: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  list: {
    gap: spacing.md,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  gap: { gap: spacing.md },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.lg,
    boxShadow: shadows.card,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1 },
  revoke: {
    minHeight: 44,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
