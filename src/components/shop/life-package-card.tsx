import { StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { icons } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

type LifePackageCardProps = {
  title: string;
  tagline: string;
  badge?: string;
  lives: number;
  cost: number;
  /** Why it cannot be bought, most important first. Empty when available. */
  blocks: string[];
  /** A purchase is in flight or unresolved: every package waits. */
  busy?: boolean;
  /** This package is the one being bought. */
  buying?: boolean;
  onSelect: () => void;
};

/** "Article - Paquete" of "13. Tienda (Móvil)" (Figma 1:639, 1:661, 1:688). */
export function LifePackageCard({
  title,
  tagline,
  badge,
  lives,
  cost,
  blocks,
  busy = false,
  buying = false,
  onSelect,
}: LifePackageCardProps) {
  const colors = useColors();
  const blocked = blocks.length > 0;
  const muted = blocked ? colors.textDisabled : colors.textPrimary;
  const name = `${lives === 1 ? '1 vida' : `${lives} vidas`} por ${cost} gemas`;
  const label = buying ? 'Comprando…' : blocked ? blocks[0] : 'Seleccionar';
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
      <View style={styles.row}>
        <View style={[styles.tile, { backgroundColor: colors.surfaceChip }]}>
          <icons.lives color={blocked ? colors.textDisabled : colors.lives} />
        </View>
        <View style={styles.text}>
          <View style={styles.titleRow}>
            <Text style={[typography.title, { color: muted }]}>{title}</Text>
            {badge ? (
              <Text
                style={[
                  typography.caption,
                  styles.badge,
                  { backgroundColor: colors.successContainer, color: colors.onSuccessContainer },
                ]}>
                {badge}
              </Text>
            ) : null}
          </View>
          <Text style={[typography.caption, { color: colors.textSecondary }]}>{tagline}</Text>
        </View>
        <View
          accessible
          accessibilityLabel={`Precio: ${cost} gemas`}
          style={[styles.price, { backgroundColor: colors.surfaceChip }]}>
          <icons.gems color={blocked ? colors.textDisabled : colors.gems} />
          <Text style={[typography.title, { color: muted }]}>{cost}</Text>
        </View>
      </View>
      <PrimaryButton
        label={label}
        accessibilityLabel={buying ? `Comprando ${name}` : `Seleccionar ${name}`}
        accessibilityHint={blocked ? `No disponible: ${blocks.join('. ')}.` : undefined}
        height={52}
        disabled={blocked || busy}
        palette={
          blocked
            ? {
                face: colors.surfaceLocked,
                shadow: colors.surfaceLocked,
                label: colors.textPrimary,
              }
            : undefined
        }
        style={blocked ? styles.blockedButton : undefined}
        trailing={blocked || buying ? undefined : <icons.arrowForward color={colors.onPrimary} />}
        onPress={onSelect}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, gap: spacing.md, padding: spacing.screen },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  tile: {
    width: 48,
    height: 48,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: spacing.xxs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  blockedButton: { opacity: 1 },
  badge: {
    borderRadius: radii.full,
    overflow: 'hidden',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  price: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
