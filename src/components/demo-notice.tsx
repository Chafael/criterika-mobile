import { StyleSheet, Text, View } from 'react-native';

import { radii, spacing, typography, useColors } from '@/theme';

export function DemoNotice({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View style={[styles.notice, { backgroundColor: colors.surfaceCard }]}>
      <Text style={[typography.label, { color: colors.textPrimary }]}>Demostración</Text>
      <Text style={[typography.body, { color: colors.textSecondary }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: 4, padding: spacing.screen, borderRadius: radii.md },
});
