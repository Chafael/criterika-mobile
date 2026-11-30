import { ScrollView, StyleSheet } from 'react-native';

import { EconomyPanel } from '@/components/economy/economy-panel';
import { ProfileEditor } from '@/components/profile/profile-editor';
import { ProfileOverview } from '@/components/profile/profile-overview';
import { SignOutButton } from '@/components/profile/sign-out-button';
import { useProfile } from '@/data/profile-store';
import { devTools } from '@/dev';
import { useRefreshEconomyOnFocus } from '@/hooks/use-economy';
import { useProfileOnFocus } from '@/hooks/use-profile';
import { spacing, useColors } from '@/theme';

const DevSessionCloser = devTools?.DevSessionCloser;

/** Profile tab (Figma 1:2328 / 119:2314): confirmed profile, economy and sign-out. */
export default function Perfil() {
  const colors = useColors();
  const profile = useProfile();
  useRefreshEconomyOnFocus();
  useProfileOnFocus();

  if (profile.mode === 'live' && profile.editing) return <ProfileEditor state={profile} />;

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.root}>
      <ProfileOverview state={profile} />
      <EconomyPanel />
      <SignOutButton />
      {DevSessionCloser ? <DevSessionCloser /> : null}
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
});
