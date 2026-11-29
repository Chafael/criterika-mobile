import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextInputInstance,
} from 'react-native';

import { ErrorState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { profileChanges, profileErrorMessage } from '@/data/profile-api';
import {
  acknowledgeReconcile,
  cancelEditing,
  loadProfile,
  openIntent,
  resumeSave,
  saveProfile,
  setDraftField,
  type LiveProfile,
} from '@/data/profile-store';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { icons } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import { fullName, nameIssueMessage, saveMessage } from './profile-messages';
import { ProfileNameField } from './profile-name-field';
import { SignOutButton } from './sign-out-button';

type Action = { label: string; onPress: () => void; disabled: boolean };

/**
 * "Editar perfil" (Figma 35:791): names only. The draft lives in the store,
 * apart from the confirmed profile, so leaving the tab keeps it.
 */
export function ProfileEditor({ state }: { state: LiveProfile }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  const lastNameRef = useRef<TextInputInstance>(null);
  const { save, draft, draftErrors, profile, reconciling } = state;
  const intent = openIntent(save);
  const locked = intent !== null;
  const waitSeconds = useRetryCountdown(
    intent,
    save.status === 'waiting' || save.status === 'uncertain'
      ? save.error.retryAfterSeconds
      : undefined,
  );
  const queryWait = useRetryCountdown(
    state.retryAt === null ? null : { retryAt: state.retryAt },
    state.error?.retryAfterSeconds,
  );
  // Same comparison as the save: against the version the draft was written on.
  const hasChanges = state.base !== null && profileChanges(state.base.profile, draft) !== null;
  const message = saveMessage(save, reconciling);
  // A 401 the renewal could not fix keeps the intent open, so Volver and
  // Cancelar stay locked. Signing out is the explicit way out: it uses the
  // existing flow and the store drops this session's intent and late answers.
  const authPending = save.status === 'waiting' && save.error.code === 'AUTHENTICATION_REQUIRED';

  // Android back closes the editor like "Cancelar", but never while a save is
  // open. Only while the tab is focused: other tabs keep their own back.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!locked) cancelEditing();
        return true;
      });
      return () => subscription.remove();
    }, [locked]),
  );

  const action = (): Action => {
    if (save.status === 'saving') {
      return { label: 'Guardando…', onPress: () => undefined, disabled: true };
    }
    if (save.status === 'uncertain' || save.status === 'waiting') {
      return {
        label: waitSeconds > 0 ? `Reintentar en ${waitSeconds} s` : 'Reintentar guardado',
        onPress: () => void resumeSave(),
        disabled: waitSeconds > 0,
      };
    }
    if (save.status === 'reconcile') {
      return { label: 'Editar de nuevo', onPress: acknowledgeReconcile, disabled: reconciling };
    }
    return {
      label: save.status === 'conflict' ? 'Confirmar y guardar' : 'Guardar cambios',
      onPress: () => void saveProfile(),
      disabled: reconciling || !hasChanges,
    };
  };
  const { label, onPress, disabled } = action();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.root}
      keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver al perfil"
          accessibilityState={{ disabled: locked }}
          disabled={locked}
          hitSlop={8}
          onPress={cancelEditing}
          style={[styles.back, { backgroundColor: palette.iconCircle }, locked && styles.dim]}>
          <icons.arrowBackLine color={colors.textPrimary} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
          Editar perfil
        </Text>
      </View>

      <ProfileNameField
        label="Nombre"
        value={draft.nombre}
        onChangeText={(value) => setDraftField('nombre', value)}
        editable={!locked}
        autoComplete="given-name"
        returnKeyType="next"
        onSubmitEditing={() => lastNameRef.current?.focus()}
        error={draftErrors.nombre ? nameIssueMessage(draftErrors.nombre, 'nombre') : null}
      />
      <ProfileNameField
        ref={lastNameRef}
        label="Apellidos"
        value={draft.apellidos}
        onChangeText={(value) => setDraftField('apellidos', value)}
        editable={!locked}
        autoComplete="family-name"
        returnKeyType="done"
        onSubmitEditing={() => void saveProfile()}
        error={draftErrors.apellidos ? nameIssueMessage(draftErrors.apellidos, 'apellidos') : null}
      />

      {save.status === 'conflict' && profile && !reconciling ? (
        <View
          accessible
          style={[
            styles.current,
            { backgroundColor: palette.card, borderColor: palette.fieldBorder },
          ]}>
          <Text style={[typography.caption, { color: colors.textSecondary }]}>Datos actuales</Text>
          <Text style={[typography.label, { color: colors.textPrimary }]}>{fullName(profile)}</Text>
        </View>
      ) : null}

      {message ? (
        <Text
          accessibilityRole={save.status === 'saving' ? undefined : 'alert'}
          accessibilityLiveRegion="polite"
          style={[
            typography.body,
            {
              color: ['invalid', 'rejected'].includes(save.status)
                ? palette.danger
                : colors.textPrimary,
            },
          ]}>
          {message}
        </Text>
      ) : null}

      {reconciling && state.status === 'error' ? (
        <ErrorState
          message={profileErrorMessage(state.error)}
          retryLabel="Consultar de nuevo"
          retryAfterSeconds={queryWait || undefined}
          cause={state.error}
          onRetry={() => void loadProfile({ force: true })}
        />
      ) : null}

      <PrimaryButton
        label={label}
        disabled={disabled}
        onPress={onPress}
        leading={<icons.personCheck width={20} height={20} color={colors.onPrimary} />}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: locked }}
        disabled={locked}
        onPress={cancelEditing}
        style={[styles.cancel, locked && styles.dim]}>
        <Text style={[typography.textButton, { color: colors.textSecondary }]}>Cancelar</Text>
      </Pressable>
      {authPending ? <SignOutButton /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
    gap: spacing.screen,
    padding: spacing.screen,
    paddingBottom: spacing.block,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  back: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...typography.headline, flexShrink: 1 },
  current: { gap: spacing.xs, borderWidth: 1, borderRadius: radii.md, padding: spacing.screen },
  cancel: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  dim: { opacity: 0.5 },
});
