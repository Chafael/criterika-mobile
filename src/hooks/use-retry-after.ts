import { useEffect, useRef, useState } from 'react';

/** A server-directed delay. It never sends requests or retries automatically. */
export function useRetryAfter() {
  const until = useRef(0);
  const [deadline, setDeadline] = useState(0);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(left);
      if (!left) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline]);

  function wait(delay: number | undefined) {
    if (delay === undefined || !Number.isFinite(delay) || delay <= 0) return;
    const duration = Math.min(Math.ceil(delay), 86400);
    until.current = Date.now() + duration * 1000;
    setSeconds(duration);
    setDeadline(until.current);
  }

  return { seconds, wait, isWaiting: () => Date.now() < until.current };
}
