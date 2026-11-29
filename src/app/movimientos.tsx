import { router } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DemoNotice, EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { economyErrorMessage, type GemMovement } from '@/data/economy-api';
import { useGemMovements } from '@/data/gem-movements';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

const typeLabels: Record<GemMovement['tipo'], string> = {
  RECOMPENSA_NIVEL: 'Recompensa de nivel',
  COMPRA_VIDAS: 'Compra de vidas',
  EVOLUCION: 'Evolución',
  AJUSTE_ADMIN: 'Ajuste',
};

const amount = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

/** Gem movements of the player, newest first, paged by cursor. */
export default function Movimientos() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { state, demo, loadMore, retry, reload } = useGemMovements();
  const invalidCursor = state.error?.code === 'INVALID_CURSOR';

  const footer = () => {
    if (state.loading === 'more') return <LoadingState label="Cargando más movimientos" />;
    if (state.error && state.loaded)
      return (
        <ErrorState
          message={economyErrorMessage(state.error)}
          retryLabel={invalidCursor ? 'Volver a cargar' : 'Reintentar'}
          retryAfterSeconds={state.error.retryAfterSeconds}
          cause={state.error}
          onRetry={invalidCursor ? reload : retry}
        />
      );
    if (state.nextCursor)
      return <PrimaryButton label="Cargar más movimientos" height={44} onPress={loadMore} />;
    return null;
  };

  const body = () => {
    if (demo)
      return (
        <DemoNotice message="Los movimientos de gemas solo existen con una cuenta del servidor. Conecta la app a la API para verlos." />
      );
    if (!state.loaded) {
      if (state.error)
        return (
          <ErrorState
            message={economyErrorMessage(state.error)}
            retryAfterSeconds={state.error.retryAfterSeconds}
            cause={state.error}
            onRetry={retry}
          />
        );
      return <LoadingState label="Cargando movimientos" />;
    }
    if (state.items.length === 0)
      return <EmptyState message="Aún no tienes movimientos de gemas." />;
    return null;
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          hitSlop={12}
          onPress={() => router.back()}
          style={styles.back}>
          <icons.arrowBack color={colors.textPrimary} />
        </Pressable>
        <Text
          accessibilityRole="header"
          style={[typography.headline, { color: colors.textPrimary }]}>
          Movimientos de gemas
        </Text>
      </View>
      <FlatList
        data={demo || !state.loaded ? [] : state.items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.block }]}
        ListHeaderComponent={body() ?? undefined}
        ListFooterComponent={(demo || !state.loaded ? null : footer()) ?? undefined}
        renderItem={({ item }) => <MovementRow movement={item} />}
      />
    </View>
  );
}

function MovementRow({ movement }: { movement: GemMovement }) {
  const colors = useColors();
  const label = typeLabels[movement.tipo];
  const value = amount(movement.cantidad);
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value} gemas, saldo ${movement.saldoPosterior}`}
      style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.gems color={colors.gems} />
      </View>
      <View style={styles.rowText}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          {movement.descripcion || label}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {label} · {date(movement.creadoEn)}
        </Text>
      </View>
      <View style={styles.amount}>
        <Text
          style={[
            typography.label,
            { color: movement.cantidad >= 0 ? colors.textSuccess : colors.textPrimary },
          ]}>
          {value}
        </Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          Saldo {movement.saldoPosterior}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
  },
  back: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  list: {
    gap: spacing.md,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.lg,
    boxShadow: shadows.card,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1 },
  amount: { alignItems: 'flex-end' },
});
