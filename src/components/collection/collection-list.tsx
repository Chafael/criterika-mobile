import { FlatList, StyleSheet, Text, View } from 'react-native';

import { EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { collectionErrorMessage, type CollectionError } from '@/data/collection-api';
import {
  loadMoreCards,
  openCard,
  restartCollection,
  retryCollection,
  retryWaitSeconds,
  type LiveCollection,
} from '@/data/collection-store';
import { spacing, typography, useColors } from '@/theme';

import { CardRow } from './card-row';

/** Retry button for a failure; an invalid cursor restarts from the first page instead. */
function Failure({ error, wait }: { error: CollectionError; wait: number | undefined }) {
  const invalidCursor = error.code === 'INVALID_CURSOR';
  return (
    <ErrorState
      message={collectionErrorMessage(error)}
      retryLabel={invalidCursor ? 'Volver a cargar desde el inicio' : 'Reintentar'}
      retryAfterSeconds={wait}
      cause={error}
      onRetry={() => void (invalidCursor ? restartCollection() : retryCollection())}
    />
  );
}

/** Visible catalog with this account's state, paged by the server's cursor. */
export function CollectionList({ state }: { state: LiveCollection }) {
  const colors = useColors();
  const showItems = state.status === 'ready';
  const wait = retryWaitSeconds(state);

  const status = () => {
    if (state.status === 'idle' || state.status === 'loading')
      return <LoadingState label="Cargando colección" />;
    if (state.status === 'error' && state.error) return <Failure error={state.error} wait={wait} />;
    if (state.items.length > 0) return null;
    return (
      <EmptyState message="Aún no hay cartas publicadas para tu cuenta. Completa unidades en el camino de niveles para obtenerlas." />
    );
  };

  const footer = () => {
    if (!showItems) return null;
    if (state.more === 'loading') return <LoadingState label="Cargando más cartas" />;
    if (state.more === 'error' && state.moreError)
      return <Failure error={state.moreError} wait={wait} />;
    if (state.nextCursor)
      return <PrimaryButton label="Cargar más" height={44} onPress={() => void loadMoreCards()} />;
    return null;
  };

  return (
    <FlatList
      style={{ backgroundColor: colors.background }}
      data={showItems ? state.items : []}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
              Mi colección
            </Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              Cartas obtenidas al completar unidades y sus evoluciones
            </Text>
          </View>
          {status()}
        </View>
      }
      ListFooterComponent={footer() ?? undefined}
      renderItem={({ item }) => <CardRow card={item} onPress={(id) => void openCard(id)} />}
    />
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
});
