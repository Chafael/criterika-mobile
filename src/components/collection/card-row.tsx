import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CollectionCard } from '@/data/collection-api';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { CardArt } from './card-art';
import { cardStatus } from './card-status';

type CardRowProps = {
  card: CollectionCard;
  onPress: (id: string) => void;
};

/** One visible card with this account's acquisition and stage, as the server sent them. */
export function CardRow({ card, onPress }: CardRowProps) {
  const colors = useColors();
  const status = cardStatus(card);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.nombre}, ${status}`}
      accessibilityHint="Abre el detalle de la carta"
      onPress={() => onPress(card.id)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: colors.surfaceChip },
        pressed && styles.pressed,
      ]}>
      <CardArt name={card.nombre} mediaId={card.imagenBaseMediaId} size={40} />
      <View style={styles.text}>
        <Text style={[typography.title, { color: colors.textPrimary }]}>{card.nombre}</Text>
        <Text
          style={[
            typography.caption,
            { color: card.obtenida ? colors.textSuccess : colors.textSecondary },
          ]}>
          {status[0].toUpperCase() + status.slice(1)}
        </Text>
      </View>
      <icons.chevronForward color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.screen,
    padding: spacing.screen,
    borderRadius: radii.md,
    boxShadow: shadows.chip,
  },
  pressed: { opacity: 0.85 },
  text: { flex: 1, gap: spacing.xs },
});
