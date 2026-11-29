import type { Timestamp } from '@/src/core/contracts';

/** Injectable clock and timer interface so engine tests run deterministically without real timers. */
export interface EngineClock {
  now(): Timestamp;
  /** Runs `callback` once after `ms` milliseconds. Returns a cancel function. */
  timeout(callback: () => void, ms: number): () => void;
}

export const systemClock: EngineClock = {
  now: () => Date.now(),
  timeout(callback, ms) {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
};
