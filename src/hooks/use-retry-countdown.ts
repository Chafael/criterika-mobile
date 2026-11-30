import { useEffect, useState } from 'react';

/** Anything with the local time before which it may not be sent again (an open intent). */
export type RetryWindow = { retryAt?: number };

/**
 * Whole seconds left before the open intent may be retried, updated every
 * second. Only for display: each store enforces the wait on its own.
 * `waitSeconds` is the full Retry-After: until the first tick, the clock read
 * at mount may be old, and the countdown must not show more than that.
 */
export function useRetryCountdown(intent: RetryWindow | null, waitSeconds?: number): number {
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

  const seconds = retryAt === undefined ? 0 : Math.ceil(Math.max(0, retryAt - now) / 1000);
  return waitSeconds === undefined ? seconds : Math.min(seconds, waitSeconds);
}
