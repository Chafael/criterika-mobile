import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DemoNotice, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import {
  cancelAvatarSelection,
  confirmAvatar,
  dismissAvatarResult,
  pickAvatar,
  removeAvatar,
  useAvatar,
  type LiveAvatar,
} from '@/data/avatar-store';
import type { UserProfile } from '@/data/profile-api';
import { useProfile } from '@/data/profile-store';
import { useProfileOnFocus } from '@/hooks/use-profile';
import { radii, spacing, typography, useColors } from '@/theme';

import {
  avatarDoneMessage,
  avatarProblemMessage,
  avatarWaitSeconds,
  chooseAgainProblems,
} from './avatar-messages';
import { profilePalette } from './palette';
import { privacyStyles, ScreenHeader, useRerenderAt } from './privacy-ui';
import { ProfileAvatar } from './profile-card';

const pick = () => void pickAvatar();
const save = () => void confirmAvatar();
const remove = () => void removeAvatar();

/**
 * Optional profile picture. The player picks from the photo library (no
 * camera, no face required), sees a preview, and saves or cancels. Without a
 * picture the initials stay. The server validates and strips the image.
 */
export function AvatarScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const profile = useProfile();
  const avatar = useAvatar();
  useProfileOnFocus();

  const confirmed = profile.mode === 'live' ? profile.profile : null;

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Foto de perfil" />
      <ScrollView
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}>
        {avatar.mode !== 'live' || profile.mode !== 'live' ? (
          <DemoNotice message="Tu foto de perfil se guarda con una cuenta del servidor. Conecta la app a la API para elegirla." />
        ) : confirmed ? (
          <AvatarEditor profile={confirmed} state={avatar} />
        ) : (
          <LoadingState label="Cargando tu perfil" />
        )}
      </ScrollView>
    </View>
  );
}

function AvatarEditor({ profile, state }: { profile: UserProfile; state: LiveAvatar }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  const { selection, action } = state;
  useRerenderAt(state.retryAt.upload);
  useRerenderAt(state.retryAt.remove);
  const uploadWait = avatarWaitSeconds(state.retryAt.upload);
  const removeWait = avatarWaitSeconds(state.retryAt.remove);
  const wait = action.status === 'failed' ? avatarWaitSeconds(action.retryAt) : 0;
  const busy = action.status === 'busy';
  const failed = action.status === 'failed' ? action : null;
  const chooseAgain = failed !== null && chooseAgainProblems.includes(failed.problem);
  const done = avatarDoneMessage(action);

  return (
    <View style={styles.editor}>
      <View style={styles.center}>
        {selection ? (
          <Image
            accessible
            accessibilityRole="image"
            accessibilityLabel="Vista previa de tu nueva foto"
            source={{ uri: selection.uri }}
            style={[styles.preview, { backgroundColor: palette.avatar }]}
          />
        ) : (
          <ProfileAvatar profile={profile} />
        )}
      </View>
      <Text style={[typography.body, styles.centerText, { color: colors.textSecondary }]}>
        Opcional. Elige una imagen PNG, JPEG o WebP de hasta 5 MB. Quitamos sus metadatos (como la
        ubicación) antes de guardarla.
      </Text>

      {done ? (
        <Pressable
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityHint="Toca para ocultar el aviso"
          onPress={dismissAvatarResult}
          style={[styles.notice, { backgroundColor: colors.successContainer }]}>
          <Text style={[typography.label, { color: colors.onSuccessContainer }]}>{done}</Text>
        </Pressable>
      ) : null}
      {failed ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[typography.body, { color: colors.textPrimary }]}>
          {avatarProblemMessage(failed.problem, wait)}
        </Text>
      ) : null}
      {busy ? (
        <LoadingState label={action.kind === 'upload' ? 'Guardando tu foto' : 'Quitando tu foto'} />
      ) : null}

      {selection && !chooseAgain ? (
        <>
          <PrimaryButton
            label={
              failed?.problem === 'uncertain' && failed.kind === 'upload'
                ? 'Reintentar'
                : 'Guardar foto'
            }
            accessibilityHint="Sube la foto elegida como tu foto de perfil"
            disabled={busy || uploadWait > 0}
            onPress={save}
          />
          <TextButton label="Cancelar" disabled={busy} onPress={cancelAvatarSelection} />
        </>
      ) : (
        <>
          <PrimaryButton
            label={
              chooseAgain
                ? 'Elegir otra foto'
                : profile.avatarMediaId
                  ? 'Cambiar foto'
                  : 'Elegir foto'
            }
            accessibilityHint="Abre tus fotos para elegir una imagen"
            disabled={busy}
            onPress={pick}
          />
          {profile.avatarMediaId ||
          (failed?.kind === 'remove' && failed.problem === 'uncertain') ? (
            <TextButton
              label={
                failed?.kind === 'remove' && failed.problem === 'uncertain'
                  ? 'Reintentar'
                  : 'Quitar foto'
              }
              hint="Quita tu foto; se mostrarán tus iniciales"
              disabled={busy || removeWait > 0}
              onPress={remove}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

type TextButtonProps = { label: string; hint?: string; disabled?: boolean; onPress: () => void };

function TextButton({ label, hint, disabled = false, onPress }: TextButtonProps) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={[styles.textButton, disabled && styles.dim]}>
      <Text style={[typography.label, { color: colors.textPrimary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  editor: { gap: spacing.xl },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  preview: { width: 96, height: 96, borderRadius: radii.full },
  notice: { borderRadius: radii.md, padding: spacing.xl },
  textButton: { alignItems: 'center', paddingVertical: spacing.md },
  dim: { opacity: 0.55 },
});
