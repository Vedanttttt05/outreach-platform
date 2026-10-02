import { sleep } from './delay.js';

/**
 * Enforces a minimum interval between operations sharing the same key (e.g. a domain or an API).
 * Slots are reserved synchronously, so concurrent callers are queued in call order
 * instead of all firing once the interval elapses.
 */
export class RateLimiter {
  private readonly nextSlotAt = new Map<string, number>();

  constructor(private readonly intervalMs: number) {}

  async acquire(key = 'default'): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlotAt.get(key) ?? 0);
    this.nextSlotAt.set(key, slot + this.intervalMs);
    if (slot > now) await sleep(slot - now);
  }

  /** Runs `task` once a slot for `key` is available. */
  async schedule<T>(key: string, task: () => Promise<T>): Promise<T> {
    await this.acquire(key);
    return task();
  }
}
