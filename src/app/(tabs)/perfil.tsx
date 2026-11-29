import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { EconomyPanel } from '@/components/economy/economy-panel';
import { PrimaryButton } from '@/components/primary-button';
import { signOut, useSession } from '@/data/session';
import { devTools } from '@/dev';
import { useRefreshEconomyOnFocus } from '@/hooks/use-economy';
import { spacing, typography, useColors } from '@/theme';

const DevSessionCloser = devTools?.DevSessionCloser;

export default function Perfil() {
  const colors = useColors();
  const session = useSession();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(false);
  useRefreshEconomyOnFocus();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.root}>
      <Text accessibilityRole="header" style={[typography.headline, { color: colors.textPrimary }]}>
        Perfil
      </Text>
      {session && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>{session.email}</Text>
      )}
      {error && (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.lives }]}>
          No se pudo cerrar la sesión. Comprueba tu conexión e inténtalo de nuevo.
        </Text>
      )}
      <EconomyPanel />
      <PrimaryButton
        label="Cerrar sesión"
        disabled={working}
        onPress={async () => {
          if (working) return;
          setWorking(true);
          setError(false);
          try {
            await signOut();
          } catch {
            setError(true);
          } finally {
            setWorking(false);
          }
        }}
      />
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
