import { sleep } from './delay.js';

export interface RetryOptions {
  /** Retries after the first attempt. Default 3. */
  retries?: number;
  /** Delay before the first retry; doubles each time. Default 1000ms. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Return false for permanent errors (bad credentials, 404...) to fail immediately. */
  shouldRetry?: (error: unknown) => boolean;
  /** Lower bound for the next delay, e.g. from a Retry-After header. */
  minDelayMs?: (error: unknown) => number | undefined;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

/** Runs `operation`, retrying transient failures with exponential backoff and jitter. */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    retries = 3,
    baseDelayMs = 1000,
    maxDelayMs = 30_000,
    shouldRetry = () => true,
    minDelayMs,
    onRetry,
  } = options;

  for (let attempt = 0; ; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) throw error;
      const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jittered = Math.round(backoff * (0.8 + Math.random() * 0.4));
      const delayMs = Math.max(jittered, minDelayMs?.(error) ?? 0);
      onRetry?.(error, attempt + 1, delayMs);
      await sleep(delayMs);
    }
  }
}
