import { sleep } from './delay.js';

const CONNECTION_CODES = new Set(['P1001', 'P1002', 'P1017', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED']);
const CONNECTION_MESSAGE = /server has closed the connection|connection terminated|connection reset|can't reach database server|socket hang up/i;

/** The database connection dropped (the hosted database closed it, Wi-Fi blipped), not a bad query. */
export function isConnectionError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return (typeof code === 'string' && CONNECTION_CODES.has(code)) || (typeof message === 'string' && CONNECTION_MESSAGE.test(message));
}

/**
 * Runs `fn`, and once more after a short pause if the database connection dropped. Only for work
 * that is safe to repeat (a failed transaction was rolled back).
 */
export async function withDbRetry<T>(fn: () => Promise<T>, pauseMs = 1_000): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    await sleep(pauseMs);
    return fn();
  }
}
