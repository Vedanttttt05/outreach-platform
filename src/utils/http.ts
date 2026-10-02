import { env } from '../config/env.js';
import { createLogger } from './logger.js';
import { withRetry, type RetryOptions } from './retry.js';

const log = createLogger('http');

export const DEFAULT_TIMEOUT_MS = 10_000;

/** Descriptive User-Agent so site owners and API operators can tell who is calling. */
export const USER_AGENT = [
  'cold-email-outreach/0.1',
  `(small-scale internship outreach research tool${env.GITHUB_PROFILE_URL ? `; +${env.GITHUB_PROFILE_URL}` : ''})`,
].join(' ');

export class HttpError extends Error {
  override name = 'HttpError';
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body?: string,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET']);

/** Network failures, timeouts, 429 and 5xx are worth retrying; everything else is permanent. */
export function isTransientHttpError(error: unknown): boolean {
  if (error instanceof HttpError) return TRANSIENT_STATUS.has(error.status);
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  // undici reports network failures as `TypeError: fetch failed` with the real error in `cause`.
  const code = (error.cause as { code?: string } | undefined)?.code;
  return error.message === 'fetch failed' || (code !== undefined && TRANSIENT_CODES.has(code));
}

export interface FetchOptions extends Omit<RequestInit, 'signal'> {
  timeoutMs?: number;
}

/** fetch() with the project User-Agent and a hard timeout. Does not throw on non-2xx. */
export function fetchWithTimeout(url: string | URL, options: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers, ...init } = options;
  return fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** GET/POST returning parsed JSON; throws HttpError on non-2xx and retries transient failures. */
export async function fetchJson<T>(
  url: string | URL,
  options: FetchOptions = {},
  retry: RetryOptions = {},
): Promise<T> {
  return withRetry(
    async () => {
      const res = await fetchWithTimeout(url, {
        ...options,
        headers: { Accept: 'application/json', ...options.headers },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new HttpError(res.status, String(url), body.slice(0, 500));
      }
      return (await res.json()) as T;
    },
    {
      shouldRetry: isTransientHttpError,
      onRetry: (error, attempt, delayMs) =>
        log.warn({ url: String(url), attempt, delayMs, err: String(error) }, 'Transient HTTP error, retrying'),
      ...retry,
    },
  );
}
