import { setTimeout as sleepTimer } from 'node:timers/promises';

/** Resolves after `ms` milliseconds; rejects early with an AbortError if `signal` aborts. */
export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  sleepTimer(ms, undefined, signal ? { signal } : undefined);

/** Uniform random integer in [min, max] (inclusive). */
export function randomInt(min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/** Random delay in milliseconds between `minSec` and `maxSec` seconds. */
export const randomDelayMs = (minSec: number, maxSec: number): number =>
  randomInt(minSec * 1000, maxSec * 1000);
