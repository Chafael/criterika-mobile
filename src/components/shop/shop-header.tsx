import { StyleSheet, Text, View } from 'react-native';

import { formatCountdown } from '@/hooks/use-economy';
import { icons } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

/** "Section - Encabezado de Tienda y Balance de Gemas" (Figma 1:587). */
export function ShopHeader({ nextLifeSeconds }: { nextLifeSeconds: number | null }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceCard }]}>
      <View style={styles.titleRow}>
        <View style={[styles.badge, { backgroundColor: colors.gems }]}>
          <icons.tabTienda color={colors.onPrimary} />
        </View>
        <Text
          accessibilityRole="header"
          style={[typography.headline, { color: colors.textPrimary }]}>
          Tienda Ética
        </Text>
      </View>
      {nextLifeSeconds !== null ? (
        <View style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
          <icons.history color={colors.lives} />
          <Text style={[typography.label, { color: colors.lives }]}>
            Próxima vida en {formatCountdown(nextLifeSeconds)} (1 por hora)
          </Text>
        </View>
      ) : null}
      <View style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
        <icons.gems color={colors.gems} />
        <Text style={[typography.body, styles.flex, { color: colors.textPrimary }]}>
          Gana gemas reflexionando y superando dilemas de código. Úsalas solo para recargar tus
          vidas.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, gap: spacing.md, padding: spacing.screen },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  badge: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  flex: { flex: 1 },
});
