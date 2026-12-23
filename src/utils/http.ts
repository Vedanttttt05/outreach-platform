import { env } from '../config/env.js';
import { createLogger } from './logger.js';
import { withRetry, type RetryOptions } from './retry.js';

const log = createLogger('http');

export const DEFAULT_TIMEOUT_MS = 10_000;

/** Server-requested waits longer than this are not worth blocking on; the error is raised instead. */
const MAX_RETRY_AFTER_MS = 60_000;

/** Descriptive User-Agent so site owners and API operators can tell who is calling. */
export const USER_AGENT = [
  'cold-email-outreach/0.1',
  `(small-scale internship outreach research tool${env.GITHUB_PROFILE_URL ? `; +${env.GITHUB_PROFILE_URL}` : ''})`,
].join(' ');

const SECRET_PARAM = /key|token|secret|password|auth/i;

/** URL safe for logs and error messages: credential-looking query params are masked. */
export function redactUrl(url: string | URL): string {
  try {
    const copy = new URL(String(url));
    for (const name of [...copy.searchParams.keys()]) {
      if (SECRET_PARAM.test(name)) copy.searchParams.set(name, '***');
    }
    return copy.toString();
  } catch {
    return String(url);
  }
}

export class HttpError extends Error {
  override name = 'HttpError';
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body?: string,
    /** Wait requested by the server (Retry-After or an exhausted rate-limit window). */
    readonly retryAfterMs?: number,
  ) {
    super(`HTTP ${status} for ${redactUrl(url)}`);
  }
}

/** Reads Retry-After (seconds or HTTP date) or, for GitHub-style APIs, an exhausted X-RateLimit window. */
function parseRetryAfterMs(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  if (headers.get('x-ratelimit-remaining') === '0') {
    const resetEpochSec = Number(headers.get('x-ratelimit-reset'));
    if (Number.isFinite(resetEpochSec) && resetEpochSec > 0) return Math.max(0, resetEpochSec * 1000 - Date.now());
  }
  return undefined;
}

const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
/** Statuses that signal rate limiting (GitHub uses 403 for an exhausted quota). */
const RATE_LIMIT_STATUS = new Set([403, 429, 503]);
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET']);

/**
 * Network failures, timeouts, 429 and 5xx are worth retrying; everything else is permanent.
 * A rate-limit response is retried only if the server asks for a short wait.
 */
export function isTransientHttpError(error: unknown): boolean {
  if (error instanceof HttpError) {
    if (error.retryAfterMs !== undefined && RATE_LIMIT_STATUS.has(error.status)) {
      return error.retryAfterMs <= MAX_RETRY_AFTER_MS;
    }
    return TRANSIENT_STATUS.has(error.status);
  }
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

/**
 * JSON.parse that also takes raw control characters inside strings, which some APIs (Wikidata's SPARQL
 * endpoint) leave unescaped. Valid JSON is parsed as it is.
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // Outside strings only whitespace controls are legal, so escaping within string literals is enough.
    const escaped = text.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (literal) =>
      literal.replace(/[\u0000-\u001f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`),
    );
    if (escaped === text) throw error;
    return JSON.parse(escaped);
  }
}

export interface JsonResponse<T> {
  data: T;
  headers: Headers;
}

/** Request returning parsed JSON plus headers; throws HttpError on non-2xx and retries transient failures. */
export async function requestJson<T>(
  url: string | URL,
  options: FetchOptions = {},
  retry: RetryOptions = {},
): Promise<JsonResponse<T>> {
  return withRetry(
    async () => {
      const res = await fetchWithTimeout(url, {
        ...options,
        headers: { Accept: 'application/json', ...options.headers },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new HttpError(res.status, String(url), body.slice(0, 500), parseRetryAfterMs(res.headers));
      }
      return { data: parseJson(await res.text()) as T, headers: res.headers };
    },
    {
      shouldRetry: isTransientHttpError,
      minDelayMs: (error) => (error instanceof HttpError ? error.retryAfterMs : undefined),
      onRetry: (error, attempt, delayMs) =>
        log.warn(
          { url: redactUrl(url), attempt, delayMs, reason: error instanceof Error ? error.message : String(error) },
          'Transient HTTP error, retrying',
        ),
      ...retry,
    },
  );
}

export async function fetchJson<T>(url: string | URL, options: FetchOptions = {}, retry: RetryOptions = {}): Promise<T> {
  return (await requestJson<T>(url, options, retry)).data;
}

/** URL of the rel="next" entry in an RFC 8288 Link header, if any. */
export function nextLinkFromHeader(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (match?.[1]) return match[1];
  }
  return null;
}
