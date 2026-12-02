import { router } from 'expo-router';
import { useEffect } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DemoNotice, EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { economyErrorMessage } from '@/data/economy-api';
import type { PrivacyCase, PrivacyHelp } from '@/data/privacy-api';
import {
  loadMorePrivacyRequests,
  openPrivacyCenter,
  retryPrivacyHelp,
  retryPrivacyRequests,
  usePrivacy,
  waitSeconds,
  type LivePrivacy,
} from '@/data/privacy-store';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { helpErrorMessage, privacyDate, requestTypeLabels, stateLabels } from './privacy-messages';
import { privacyStyles, ScreenHeader, SectionTitle, useRerenderAt } from './privacy-ui';

const openForm = () => router.push('/privacidad-nueva');
const openCase = (id: string) => router.push({ pathname: '/privacidad-solicitud', params: { id } });

/**
 * Privacy help of the deployment and the account's own requests, read from
 * the server each time the screen opens. No contact or text is bundled.
 */
export function PrivacyCenterScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = usePrivacy();

  useEffect(() => {
    void openPrivacyCenter();
  }, []);

  const live = state.mode === 'live' ? state : null;
  const requests = live?.requests;
  const showList = requests !== undefined && (requests.status === 'ready' || requests.items.length > 0);

  return (
    <View style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Privacidad" />
      <FlatList
        data={showList ? requests.items : []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[privacyStyles.list, { paddingBottom: insets.bottom + spacing.block }]}
        ListHeaderComponent={
          live ? (
            <LiveHeader state={live} />
          ) : (
            <DemoNotice message="Tus solicitudes de privacidad se consultan con una cuenta del servidor. Conecta la app a la API para verlas." />
          )
        }
        ListFooterComponent={live && showList ? <ListFooter state={live} /> : undefined}
        renderItem={({ item }) => <CaseRow item={item} />}
      />
    </View>
  );
}

function LiveHeader({ state }: { state: LivePrivacy }) {
  const colors = useColors();
  useRerenderAt(state.help.retryAt);
  useRerenderAt(state.requests.retryAt);
  const { help, requests } = state;
  return (
    <View style={privacyStyles.gap}>
      <SectionTitle>RESPONSABLE Y CONTACTO</SectionTitle>
      {help.value ? (
        <HelpCard help={help.value} />
      ) : help.status === 'error' ? (
        <ErrorState
          message={helpErrorMessage(help.error)}
          retryAfterSeconds={waitSeconds(help.retryAt)}
          cause={help.error}
          onRetry={() => void retryPrivacyHelp()}
        />
      ) : (
        <LoadingState label="Cargando datos de privacidad" />
      )}
      <PrimaryButton label="Nueva solicitud" height={48} onPress={openForm} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Confirmar el correo nuevo de una rectificación"
        onPress={() => router.push('/confirmar-correo')}
        style={styles.link}>
        <Text style={[typography.label, { color: colors.primary }]}>
          Confirmar un correo nuevo con su código
        </Text>
        <icons.chevronForward color={colors.primary} />
      </Pressable>
      <SectionTitle>MIS SOLICITUDES</SectionTitle>
      {requests.status === 'error' ? (
        <ErrorState
          message={economyErrorMessage(requests.error)}
          retryAfterSeconds={waitSeconds(requests.retryAt)}
          cause={requests.error}
          onRetry={() => void retryPrivacyRequests()}
        />
      ) : requests.status !== 'ready' && requests.items.length === 0 ? (
        <LoadingState label="Cargando solicitudes" />
      ) : requests.status === 'ready' && requests.items.length === 0 ? (
        <EmptyState message="Todavía no tienes solicitudes de privacidad." />
      ) : null}
    </View>
  );
}

function HelpCard({ help }: { help: PrivacyHelp }) {
  const colors = useColors();
  return (
    <View style={[privacyStyles.card, styles.raised, { backgroundColor: colors.surfaceRaised }]}>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>Responsable</Text>
      <Text style={[typography.label, { color: colors.textPrimary }]}>{help.responsible}</Text>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>Medio de contacto</Text>
      <Text selectable style={[typography.label, { color: colors.textPrimary }]}>
        {help.contact}
      </Text>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>Cómo acreditar tu identidad</Text>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{help.identityInstructions}</Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Política de conservación"
        onPress={() => void Linking.openURL(help.retentionPolicyUrl)}
        style={styles.link}>
        <Text style={[typography.label, { color: colors.primary }]}>Política de conservación</Text>
        <icons.chevronForward color={colors.primary} />
      </Pressable>
    </View>
  );
}

function CaseRow({ item }: { item: PrivacyCase }) {
  const colors = useColors();
  const title = requestTypeLabels[item.type];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, folio ${item.folio}, ${stateLabels[item.state]}`}
      onPress={() => openCase(item.id)}
      style={[styles.row, styles.raised, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.shield color={colors.textPrimary} />
      </View>
      <View style={privacyStyles.flex}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {stateLabels[item.state]} · recibida el {privacyDate(item.createdAt)}
        </Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>Folio {item.folio}</Text>
      </View>
      <icons.chevronForward color={colors.textSecondary} />
    </Pressable>
  );
}

function ListFooter({ state }: { state: LivePrivacy }) {
  const { requests } = state;
  if (requests.status === 'loading') return <LoadingState label="Actualizando solicitudes" />;
  if (requests.more === 'loading') return <LoadingState label="Cargando más solicitudes" />;
  if (requests.more === 'error') {
    const invalidCursor = requests.moreError?.code === 'INVALID_CURSOR';
    return (
      <ErrorState
        message={economyErrorMessage(requests.moreError)}
        retryLabel={invalidCursor ? 'Volver a cargar' : 'Reintentar'}
        retryAfterSeconds={waitSeconds(requests.retryAt)}
        cause={requests.moreError}
        onRetry={() => void retryPrivacyRequests()}
      />
    );
  }
  if (requests.nextCursor)
    return (
      <PrimaryButton label="Cargar más solicitudes" height={44} onPress={() => void loadMorePrivacyRequests()} />
    );
  return null;
}

const styles = StyleSheet.create({
  raised: { boxShadow: shadows.card },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.lg,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  link: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
});
