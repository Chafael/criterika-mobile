import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { profileErrorMessage } from '@/data/profile-api';
import { dismissSaved, loadProfile, startEditing, type ProfileState } from '@/data/profile-store';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import { ProfileCard, ProfileDetails } from './profile-card';
import { saveMessage } from './profile-messages';

const refresh = () => void loadProfile({ force: true });
const openPasswordChange = () => router.push('/cambiar-contrasena');
const openSessions = () => router.push('/sesiones');
const openLegalDocuments = () => router.push('/documentos');
const openPrivacy = () => router.push('/privacidad');
const openExport = () => router.push('/exportar-datos');
const openAccountDeletion = () => router.push('/eliminar-cuenta');
const openAvatar = () => router.push('/avatar');

/**
 * Profile summary of the tab: identity, read-only data and the entry to the
 * name editor. With a server session it shows only confirmed data: while it
 * loads or fails there is no placeholder profile.
 */
export function ProfileOverview({ state }: { state: ProfileState }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  const live = state.mode === 'live' ? state : null;
  const wait = useRetryCountdown(
    live?.retryAt == null ? null : { retryAt: live.retryAt },
    live?.error?.retryAfterSeconds,
  );

  if (!live) {
    return (
      <EmptyState message="Tu perfil solo se consulta con una cuenta del servidor. Conecta la app a la API para verlo y editarlo." />
    );
  }
  const { profile, status, error, save, reconciling } = live;

  if (!profile) {
    if (status === 'error') {
      return (
        <ErrorState
          message={profileErrorMessage(error)}
          retryAfterSeconds={wait || undefined}
          cause={error}
          onRetry={refresh}
        />
      );
    }
    return <LoadingState label="Cargando tu perfil" />;
  }

  const notice = save.status === 'saved' ? saveMessage(save, reconciling) : null;

  return (
    <View style={styles.root}>
      <ProfileCard profile={profile} />
      {notice ? (
        <Pressable
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityHint="Toca para ocultar el aviso"
          onPress={dismissSaved}
          style={[styles.notice, { backgroundColor: colors.successContainer }]}>
          <icons.check width={16} height={16} color={palette.success} />
          <Text style={[typography.label, styles.flex, { color: colors.onSuccessContainer }]}>
            {notice}
          </Text>
        </Pressable>
      ) : null}
      {status === 'error' ? (
        <Text accessibilityRole="alert" style={[typography.body, { color: colors.textSecondary }]}>
          No pudimos actualizar tu perfil; mostramos los últimos datos confirmados.{' '}
          {profileErrorMessage(error)}
        </Text>
      ) : null}
      <ProfileDetails profile={profile} />
      <Text
        accessibilityRole="header"
        style={[typography.overline, { color: colors.textSecondary }]}>
        CONFIGURACIÓN DE CUENTA
      </Text>
      <ActionItem
        Icon={icons.person}
        title="Editar perfil"
        subtitle="Nombre y apellidos"
        onPress={startEditing}
      />
      <ActionItem
        Icon={icons.personCheck}
        title="Foto de perfil"
        subtitle={
          profile.avatarMediaId ? 'Cámbiala o quítala' : 'Opcional; si no hay, usamos tus iniciales'
        }
        onPress={openAvatar}
      />
      <ActionItem
        Icon={icons.lockReset}
        title="Cambiar contraseña"
        subtitle="Cierra todas tus sesiones al guardarla"
        onPress={openPasswordChange}
      />
      <ActionItem
        Icon={icons.shield}
        title="Sesiones activas"
        subtitle="Revisa y cierra tus sesiones"
        onPress={openSessions}
      />
      <ActionItem
        Icon={icons.clipboard}
        title="Documentos legales"
        subtitle="Términos, Aviso de privacidad y tus aceptaciones"
        onPress={openLegalDocuments}
      />
      <ActionItem
        Icon={icons.shieldCheck}
        title="Privacidad"
        subtitle="Solicitudes de acceso, rectificación y más"
        onPress={openPrivacy}
      />
      <ActionItem
        Icon={icons.history}
        title="Exportar mis datos"
        subtitle="Descarga un archivo con tus datos"
        onPress={openExport}
      />
      <ActionItem
        Icon={icons.lockReset}
        title="Eliminar mi cuenta"
        subtitle="Solicita la eliminación de tu cuenta y tus datos"
        onPress={openAccountDeletion}
      />
      <ActionItem
        Icon={icons.refresh}
        title={status === 'loading' ? 'Actualizando…' : 'Actualizar perfil'}
        subtitle={wait > 0 ? `Disponible en ${wait} s` : 'Consultar los datos del servidor'}
        disabled={status === 'loading' || wait > 0}
        onPress={refresh}
      />
    </View>
  );
}

type ActionItemProps = {
  Icon: typeof icons.person;
  title: string;
  subtitle: string;
  onPress: () => void;
  disabled?: boolean;
};

/** Settings row ("Edit Profile Action Item", Figma 35:746). */
function ActionItem({ Icon, title, subtitle, onPress, disabled = false }: ActionItemProps) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.item, { backgroundColor: palette.card }, disabled && styles.dim]}>
      <View style={[styles.itemIcon, { backgroundColor: palette.iconCircle }]}>
        <Icon width={18} height={18} color={colors.textPrimary} />
      </View>
      <View style={styles.flex}>
        <Text style={[typography.title, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>{subtitle}</Text>
      </View>
      <icons.chevronForward color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.screen },
  flex: { flex: 1 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radii.md,
    padding: spacing.xl,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    minHeight: 72,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
    boxShadow: shadows.card,
  },
  itemIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dim: { opacity: 0.55 },
});
