import type { FC } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SvgProps } from 'react-native-svg';

import { ProtectedImage } from '@/components/media/protected-image';
import type { UserProfile } from '@/data/profile-api';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import {
  accountStatusLabel,
  formatBirthDate,
  fullName,
  initials,
  memberSince,
} from './profile-messages';

/** Identity card (Figma 1:2332 light, 119:2318 dark) with the confirmed names. */
export function ProfileCard({ profile }: { profile: UserProfile }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <View style={[styles.card, { backgroundColor: palette.card }]}>
      <View style={styles.avatarFrame}>
        <ProfileAvatar profile={profile} />
        <View style={[styles.badge, { backgroundColor: colors.primary }]}>
          <icons.verified width={14} height={14} color={colors.onPrimary} />
        </View>
      </View>
      <Text accessibilityRole="header" style={[styles.name, { color: colors.textPrimary }]}>
        {fullName(profile)}
      </Text>
      <Text style={[typography.body, styles.center, { color: colors.textSecondary }]}>
        {profile.correo}
      </Text>
      <View style={[styles.motto, { backgroundColor: colors.surfaceChip }]}>
        <icons.lightbulb width={14} height={15} color={colors.textSuccess} />
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          Cada elección cuenta
        </Text>
      </View>
    </View>
  );
}

/**
 * The player's avatar from the protected media route, or the initials when
 * there is none, it is loading, or it cannot be shown.
 */
export function ProfileAvatar({ profile }: { profile: UserProfile }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  const name = fullName(profile);
  return (
    <ProtectedImage
      mediaId={profile.avatarMediaId}
      accessibilityLabel={`Foto de perfil de ${name}`}
      style={styles.avatar}
      fallback={
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Avatar de ${name}`}
          style={[styles.avatar, { backgroundColor: palette.avatar }]}>
          <Text style={[styles.initials, { color: colors.textPrimary }]}>{initials(profile)}</Text>
        </View>
      }
    />
  );
}

type DetailProps = { Icon: FC<SvgProps>; label: string; value: string };

function Detail({ Icon, label, value }: DetailProps) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.detail}>
      <View style={[styles.detailIcon, { backgroundColor: palette.iconCircle }]}>
        <Icon width={16} height={16} color={colors.textSecondary} />
      </View>
      <View style={styles.detailText}>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>{label}</Text>
        <Text style={[typography.label, { color: colors.textPrimary }]}>{value}</Text>
      </View>
    </View>
  );
}

/**
 * Account data that this screen only shows. Email and birth date are
 * rectified through the privacy flow, not here.
 */
export function ProfileDetails({ profile }: { profile: UserProfile }) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <View style={[styles.details, { backgroundColor: palette.card }]}>
      <Detail Icon={icons.mail} label="Correo" value={profile.correo} />
      <Detail
        Icon={icons.calendar}
        label="Fecha de nacimiento"
        value={formatBirthDate(profile.fechaNacimiento)}
      />
      <Detail
        Icon={icons.shieldCheck}
        label="Estado de la cuenta"
        value={accountStatusLabel(profile)}
      />
      <Detail Icon={icons.history} label="Miembro desde" value={memberSince(profile)} />
      <Text style={[typography.caption, { color: colors.textSecondary }]}>
        El correo y la fecha de nacimiento no se cambian aquí: se rectifican con una solicitud en
        Privacidad.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.block,
    boxShadow: shadows.card,
  },
  avatarFrame: { marginBottom: spacing.md },
  avatar: {
    width: 96,
    height: 96,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: shadows.raised,
  },
  initials: { ...typography.headline, fontSize: 32, lineHeight: 44 },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { ...typography.headline, fontSize: 24, lineHeight: 34, textAlign: 'center' },
  center: { textAlign: 'center' },
  motto: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xs,
    borderRadius: radii.full,
  },
  details: {
    gap: spacing.xl,
    borderRadius: radii.lg,
    padding: spacing.screen,
    boxShadow: shadows.card,
  },
  detail: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  detailIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailText: { flex: 1, gap: spacing.xxs },
});
