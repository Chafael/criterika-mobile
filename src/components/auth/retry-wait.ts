import { useRef, useState } from 'react';

import { RegistrationError } from '@/data/registration-api';
import { type RetryWindow, useRetryCountdown } from '@/hooks/use-retry-countdown';

/** Used when the server limits a request without saying for how long. */
const DEFAULT_LIMIT_SECONDS = 60;

/**
 * Seconds the server asked to wait: its Retry-After, or a fixed minimum for a
 * rate limit that came without one. Zero when the error asks for no wait.
 */
export function retryWaitSeconds(error: unknown): number {
  if (!(error instanceof RegistrationError)) return 0;
  if (error.retryAfterSeconds) return error.retryAfterSeconds;
  return error.code === 'RATE_LIMITED' ? DEFAULT_LIMIT_SECONDS : 0;
}

/**
 * A local deadline before which a request must not be sent again. `active()`
 * reads the clock, so a handler can refuse a press that the screen has not
 * re-rendered yet; `left` drives the label and the disabled state through the
 * shared retry countdown, which stops its timer when the screen unmounts.
 * Editing a field never clears it.
 */
export function useRetryWait() {
  const until = useRef(0);
  const [window, setWindow] = useState<RetryWindow | null>(null);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const left = useRetryCountdown(window, total);
  return {
    left,
    active: () => Date.now() < until.current,
    start: (seconds: number) => {
      until.current = Date.now() + seconds * 1000;
      setTotal(seconds);
      setWindow({ retryAt: until.current });
    },
  };
}
