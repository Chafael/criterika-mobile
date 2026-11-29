import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { DemoNotice, ErrorState, LoadingState } from '@/components/economy/load-states';
import {
  EconomyStats,
  ProgressCard,
  type EconomySummaryData,
} from '@/components/economy/economy-summary';
import { useDemoProgress } from '@/data/demo-progress';
import { economyErrorMessage } from '@/data/economy-api';
import { refreshEconomy, useEconomy } from '@/data/economy-store';
import { useDemoPlayer } from '@/data/level-path';
import { useNextLifeCountdown } from '@/hooks/use-economy';
import { spacing } from '@/theme';

const openMovements = () => router.push('/movimientos');

/**
 * Economy and progress of the profile (Figma 1:2351 and 35:717), fed by the
 * shared economy state. With a demo session it says so and shows the demo
 * values; with a server session it never falls back to them.
 */
export function EconomyPanel() {
  const state = useEconomy();
  const demo = useDemoProgress(useDemoPlayer());
  const live = state.mode === 'live' ? state : null;
  const demoNext = state.mode === 'demo' ? demo.nextLifeAt : null;
  const nextInSeconds = useNextLifeCountdown(
    live?.economy?.vidas ??
      (demoNext === null
        ? null
        : {
            totales: demo.lives,
            disponibles: demo.lives,
            reservadas: 0,
            maximo: 5,
            proximaRegeneracionEn: new Date(demoNext).toISOString(),
          }),
    live ? (live.economy?.calculadaEn ?? null) : new Date(0).toISOString(),
    live ? live.receivedAt : 0,
  );

  if (state.mode === 'demo') {
    const reserved = Number(demo.active !== null);
    const data: EconomySummaryData = {
      xp: demo.xp,
      gems: demo.gems,
      streakDays: demo.streakDays,
      lives: { available: demo.lives - reserved, reserved, max: 5, nextInSeconds },
      levelsCompleted: demo.completed.length,
      unitsCompleted: null,
      collection: null,
    };
    return (
      <View style={styles.root}>
        <DemoNotice message="La app no está conectada a la API: estos datos no vienen del servidor y solo duran mientras la app está abierta." />
        <EconomyStats {...data} />
        <ProgressCard {...data} onOpenMovements={openMovements} />
      </View>
    );
  }

  const { economy, progress, error, status } = state;
  const retry = () => void refreshEconomy({ force: true });
  const failure = error && (
    <ErrorState
      message={economyErrorMessage(error)}
      retryAfterSeconds={error.retryAfterSeconds}
      cause={error}
      onRetry={retry}
    />
  );

  if (!economy || !progress) {
    return (
      <View style={styles.root}>{failure ?? <LoadingState label="Cargando tu progreso" />}</View>
    );
  }

  const data: EconomySummaryData = {
    xp: economy.xp,
    gems: economy.gemas,
    streakDays: economy.racha.dias,
    lives: {
      available: economy.vidas.disponibles,
      reserved: economy.vidas.reservadas,
      max: economy.vidas.maximo,
      nextInSeconds,
    },
    levelsCompleted: progress.nivelesCompletados,
    unitsCompleted: progress.unidadesCompletadas,
    collection: {
      cards: progress.cartasObtenidas,
      evolutions: progress.evolucionesObtenidas,
      terms: progress.terminosDesbloqueados,
    },
  };
  return (
    <View style={styles.root} accessibilityState={{ busy: status === 'loading' }}>
      {failure}
      <EconomyStats {...data} />
      <ProgressCard {...data} onOpenMovements={openMovements} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.block },
});
