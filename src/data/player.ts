import { useDemoProgress } from '@/data/demo-progress';
import { useDemoPlayer } from '@/data/level-path';
import { useSession } from '@/data/session';

export type PlayerStats = {
  lives: number;
  gems: number;
  streakDays: number;
};

/** Player counters shown in the header. */
export function usePlayerStats(): PlayerStats | null {
  const session = useSession();
  const { lives, gems, streakDays, active } = useDemoProgress(useDemoPlayer());
  if (session?.backend) return null;
  return { lives: lives - Number(active !== null), gems, streakDays };
}
