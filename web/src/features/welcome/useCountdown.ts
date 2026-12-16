import { useEffect, useState } from 'react';

/** Wait before a resend is offered. */
export const RESEND_AFTER_SECONDS = 30;

/**
 * Seconds left of a countdown that starts at `seconds` and restarts whenever
 * `restartKey` changes. Ticks once a second and stops at 0.
 */
export function useCountdown(seconds: number, restartKey: unknown): number {
  const [left, setLeft] = useState(seconds);

  useEffect(() => {
    setLeft(seconds);
    const started = Date.now();
    const id = window.setInterval(() => {
      const next = Math.max(0, seconds - Math.floor((Date.now() - started) / 1000));
      setLeft(next);
      if (next === 0) window.clearInterval(id);
    }, 250);
    return () => window.clearInterval(id);
  }, [seconds, restartKey]);

  return left;
}

export function resendLabel(secondsLeft: number): string {
  if (secondsLeft <= 0) return 'Resend link';
  const m = Math.floor(secondsLeft / 60);
  const s = String(secondsLeft % 60).padStart(2, '0');
  return `Resend in ${m}:${s}`;
}
