import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { FILTER_MAX_CODE_POINTS } from '@/data/dictionary-api';
import type { DictionaryFilters as Filters } from '@/data/dictionary-store';
import { radii, spacing, typography, useColors } from '@/theme';

type DictionaryFiltersProps = {
  draft: Filters;
  applied: Filters;
  error: 'TOO_LONG' | 'NUL' | null;
  onChange: (change: Partial<Filters>) => void;
  onSearch: () => void;
  onClear: () => void;
};

/**
 * Name search and exact category. Typing never asks the server: the query
 * runs with the button or the keyboard's search key. There is no global
 * category list in the API, so the category is typed, not picked.
 */
export function DictionaryFilters({
  draft,
  applied,
  error,
  onChange,
  onSearch,
  onClear,
}: DictionaryFiltersProps) {
  const colors = useColors();
  const hasFilters = Boolean(draft.q || draft.categoria || applied.q || applied.categoria);
  const field = [
    styles.input,
    typography.body,
    { backgroundColor: colors.surfaceChip, color: colors.textPrimary },
  ];

  return (
    <View style={styles.root}>
      <View style={styles.field}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>Buscar por nombre</Text>
        <TextInput
          accessibilityLabel="Buscar por nombre"
          value={draft.q}
          onChangeText={(q) => onChange({ q })}
          onSubmitEditing={onSearch}
          placeholder="Ej. sesgo"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          autoCorrect={false}
          style={field}
        />
      </View>
      <View style={styles.field}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          Categoría (opcional, texto exacto)
        </Text>
        <TextInput
          accessibilityLabel="Categoría exacta"
          accessibilityHint="Escribe la categoría tal como aparece en tus términos, con acentos"
          value={draft.categoria}
          onChangeText={(categoria) => onChange({ categoria })}
          onSubmitEditing={onSearch}
          placeholder="Ej. Ética"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          style={field}
        />
      </View>
      {error && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[typography.body, { color: colors.lives }]}>
          Cada filtro admite de 1 a {FILTER_MAX_CODE_POINTS} caracteres, sin caracteres de control.
        </Text>
      )}
      <PrimaryButton label="Buscar" height={44} onPress={onSearch} />
      {hasFilters && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Limpiar filtros"
          onPress={onClear}
          style={styles.clear}>
          <Text style={[typography.textButton, { color: colors.tabActive }]}>Limpiar filtros</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.xl, paddingBottom: spacing.block },
  field: { gap: spacing.sm },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.md,
  },
  clear: { minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 12 },
});
