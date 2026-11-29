import { useDemoProgress } from '@/data/demo-progress';
import { useEconomy } from '@/data/economy-store';
import { useDemoPlayer } from '@/data/level-path';

export type PlayerStats = {
  lives: number;
  gems: number;
  streakDays: number;
};

/**
 * Header counters. With a server session they come from the shared economy
 * state and stay empty (null) until the server answers, never from the demo.
 * `demo` marks values that do not come from the server.
 */
export type PlayerCounters = {
  lives: number | null;
  gems: number | null;
  streakDays: number | null;
  demo: boolean;
};

/** Player counters shown in the header. */
export function usePlayerStats(): PlayerCounters {
  const { lives, gems, streakDays, active } = useDemoProgress(useDemoPlayer());
  const state = useEconomy();
  if (state.mode === 'demo') {
    return { lives: lives - Number(active !== null), gems, streakDays, demo: true };
  }
  const economy = state.economy;
  return {
    lives: economy?.vidas.disponibles ?? null,
    gems: economy?.gemas ?? null,
    streakDays: economy?.racha.dias ?? null,
    demo: false,
  };
}
