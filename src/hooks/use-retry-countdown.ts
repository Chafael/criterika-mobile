import { useEffect, useState } from 'react';

import { retryWaitMs, type PurchaseIntent } from '@/data/life-shop-store';

/**
 * Whole seconds left before the open intent may be retried, updated every
 * second. Only for display: the store enforces the wait on its own.
 * `waitSeconds` is the full Retry-After: until the first tick, the clock read
 * at mount may be old, and the countdown must not show more than that.
 */
export function useRetryCountdown(intent: PurchaseIntent | null, waitSeconds?: number): number {
  const retryAt = intent?.retryAt;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (retryAt === undefined) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);

  const seconds = Math.ceil(retryWaitMs(intent, now) / 1000);
  return waitSeconds === undefined ? seconds : Math.min(seconds, waitSeconds);
}
