import { FlatList, StyleSheet, Text, View } from 'react-native';

import { EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { dictionaryErrorMessage, type DictionaryError } from '@/data/dictionary-api';
import {
  applyFilters,
  clearFilters,
  loadMoreTerms,
  openTerm,
  restartDictionary,
  retryDictionary,
  retryWaitSeconds,
  setDraftFilters,
  type LiveDictionary,
} from '@/data/dictionary-store';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import { DictionaryFilters } from './dictionary-filters';
import { dictionaryPalette } from './palette';
import { TermRow } from './term-row';

type DictionaryListProps = { state: LiveDictionary };

/** Retry button for a failure; an invalid cursor restarts from the first page instead. */
function Failure({
  error,
  wait,
  onRetry,
}: {
  error: DictionaryError;
  /** Seconds the store still refuses requests after a 429. */
  wait: number | undefined;
  onRetry: () => void;
}) {
  const invalidCursor = error.code === 'INVALID_CURSOR';
  return (
    <ErrorState
      message={dictionaryErrorMessage(error)}
      retryLabel={invalidCursor ? 'Volver a cargar desde el inicio' : 'Reintentar'}
      retryAfterSeconds={wait}
      cause={error}
      onRetry={invalidCursor ? () => void restartDictionary() : onRetry}
    />
  );
}

/** List of unlocked terms (Figma 1:2193) with search, filters and paging by cursor. */
export function DictionaryList({ state }: DictionaryListProps) {
  const colors = useColors();
  const filtered = Boolean(state.applied.q || state.applied.categoria);
  const showItems = state.status === 'ready';
  const wait = retryWaitSeconds(state);

  const status = () => {
    if (state.status === 'idle' || state.status === 'loading')
      return <LoadingState label="Cargando términos" />;
    if (state.status === 'error' && state.error)
      return <Failure error={state.error} wait={wait} onRetry={() => void retryDictionary()} />;
    if (state.items.length > 0) return null;
    return filtered ? (
      <EmptyState message="No hay términos desbloqueados que coincidan con tu búsqueda. Revisa el nombre o la categoría exacta." />
    ) : (
      <EmptyState message="Aún no has desbloqueado términos. Resuelve niveles para agregarlos a tu diccionario." />
    );
  };

  const footer = () => {
    if (!showItems) return null;
    if (state.more === 'loading') return <LoadingState label="Cargando más términos" />;
    if (state.more === 'error' && state.moreError)
      return <Failure error={state.moreError} wait={wait} onRetry={() => void retryDictionary()} />;
    if (state.nextCursor)
      return <PrimaryButton label="Cargar más" height={44} onPress={() => void loadMoreTerms()} />;
    return <Aside />;
  };

  return (
    <FlatList
      style={{ backgroundColor: colors.background }}
      data={showItems ? state.items : []}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
              Diccionario
            </Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              Términos éticos y legales desbloqueados en tu aprendizaje
            </Text>
          </View>
          <DictionaryFilters
            draft={state.draft}
            applied={state.applied}
            error={state.draftError}
            onChange={setDraftFilters}
            onSearch={() => void applyFilters()}
            onClear={() => void clearFilters()}
          />
          {status()}
        </View>
      }
      ListFooterComponent={footer() ?? undefined}
      renderItem={({ item }) => <TermRow term={item} onPress={(id) => void openTerm(id)} />}
    />
  );
}

/** "Cada elección cuenta" card under the last page (Figma 1:2269). */
function Aside() {
  const colors = useColors();
  const palette = dictionaryPalette(colors);
  return (
    <View style={[styles.aside, { backgroundColor: palette.aside }]}>
      <View style={[styles.asideIcon, { backgroundColor: palette.asideIcon }]}>
        <icons.lightbulb color={palette.onAsideIcon} />
      </View>
      <View style={styles.asideText}>
        <Text style={[typography.title, { color: colors.textPrimary }]}>Cada elección cuenta</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Resuelve casos éticos en el camino de niveles para incorporar nuevos conceptos clave a tu
          acervo profesional.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.screen,
    paddingHorizontal: spacing.screen,
    paddingBottom: spacing.block * 2,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  heading: { gap: spacing.xs, paddingTop: spacing.screen, paddingBottom: spacing.block },
  title: { ...typography.title, fontSize: 26, lineHeight: 34, letterSpacing: -0.26 },
  subtitle: { ...typography.body, fontSize: 15, lineHeight: 24 },
  aside: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.screen,
    padding: spacing.screen,
    marginTop: spacing.md,
    borderRadius: radii.md,
    boxShadow: shadows.chip,
  },
  asideIcon: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  asideText: { flex: 1 },
});
