import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { DictionaryTerm } from '@/data/dictionary-api';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { dictionaryPalette } from './palette';

type TermRowProps = {
  term: DictionaryTerm;
  onPress: (id: string) => void;
};

/**
 * One unlocked term ("Button - Item", Figma 35:915). The design shows a
 * topic icon per term, but the API has no icon, so every row uses the
 * dictionary icon. Name and category wrap instead of being cut.
 */
export function TermRow({ term, onPress }: TermRowProps) {
  const colors = useColors();
  const palette = dictionaryPalette(colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${term.nombre}, ${term.categoria}`}
      accessibilityHint="Abre la definición del término"
      onPress={() => onPress(term.id)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: colors.surfaceChip },
        pressed && styles.pressed,
      ]}>
      <View style={[styles.icon, { backgroundColor: palette.rowIcon }]}>
        <icons.tabDiccionario color={colors.tabActive} width={18} height={13} />
      </View>
      <View style={styles.text}>
        <Text style={[typography.title, { color: colors.textPrimary }]}>{term.nombre}</Text>
        <Text style={[typography.caption, { color: colors.textSuccess }]}>{term.categoria}</Text>
      </View>
      <icons.chevronForward color={palette.chevron} />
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
  icon: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1 },
});
