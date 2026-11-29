import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Lives } from '@/data/economy-api';
import { refreshEconomy } from '@/data/economy-store';

/** Asks the server again each time the screen comes back into view. */
export function useRefreshEconomyOnFocus() {
  useFocusEffect(
    useCallback(() => {
      void refreshEconomy();
    }, []),
  );
}

/**
 * Seconds until the next life, measured with the server clock: the server
 * instant `calculadaEn` is placed at the local time the answer arrived.
 * It only counts down; when it reaches zero it asks the server again, which
 * is the one that grants the life.
 */
export function useNextLifeCountdown(
  lives: Lives | null,
  calculadaEn: string | null,
  receivedAt: number | null,
): number | null {
  const target =
    lives?.proximaRegeneracionEn && calculadaEn && receivedAt !== null
      ? receivedAt + Date.parse(lives.proximaRegeneracionEn) - Date.parse(calculadaEn)
      : null;
  const [now, setNow] = useState(() => Date.now());
  const asked = useRef<number | null>(null);

  useEffect(() => {
    if (target === null) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= target && asked.current !== target) {
        asked.current = target;
        void refreshEconomy({ force: true });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [target]);

  return target === null ? null : Math.max(0, Math.ceil((target - now) / 1000));
}

export function formatCountdown(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}
