import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { signOut, useSession } from '@/data/session';
import { spacing, typography, useColors } from '@/theme';

export default function Perfil() {
  const colors = useColors();
  const session = useSession();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(false);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: spacing.screen, padding: spacing.screen },
});
