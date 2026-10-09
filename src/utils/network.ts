import { Resolver } from 'node:dns/promises';
import { sleep } from './delay.js';
import { UserError } from './errors.js';

/** Sites that are always up: when none of them resolves, the problem is this machine's connection. */
const PROBE_HOSTS = ['cloudflare.com', 'wikipedia.org', 'microsoft.com'];
const PROBE_TIMEOUT_MS = 3_000;
/** Many sites fail at once when the connection drops; they share one check. */
const CACHE_MS = 5_000;
const RECHECK_MS = 15_000;
/** How long a run waits for the connection to come back before it stops. */
export const MAX_OFFLINE_WAIT_MS = 15 * 60_000;

/** The connection stayed down: stop the run instead of recording every site as unreachable. */
export class OfflineError extends UserError {
  override name = 'OfflineError';
}

export type ConnectionProbe = () => Promise<boolean>;

/** DNS answers for well-known sites, straight from the configured DNS servers (not the OS cache). */
const probeDns: ConnectionProbe = async () => {
  const resolver = new Resolver({ timeout: PROBE_TIMEOUT_MS, tries: 1 });
  const answers = await Promise.allSettled(PROBE_HOSTS.map((host) => resolver.resolve4(host)));
  return answers.some((answer) => answer.status === 'fulfilled' && answer.value.length > 0);
};

let probe: ConnectionProbe = probeDns;
let last: { at: number; online: Promise<boolean> } | null = null;

/** For tests: replaces the DNS check (and clears the cached answer). */
export function setConnectionProbe(next: ConnectionProbe | null): void {
  probe = next ?? probeDns;
  last = null;
}

/** Whether this machine can reach the internet; answers are reused for a few seconds. */
export function isOnline(): Promise<boolean> {
  const now = Date.now();
  if (!last || now - last.at > CACHE_MS) last = { at: now, online: probe().catch(() => false) };
  return last.online;
}

/**
 * Resolves once the connection is back (checking every 15 s). Throws OfflineError after `maxWaitMs`,
 * or rejects when `signal` aborts.
 */
export async function waitForConnection(signal?: AbortSignal, maxWaitMs = MAX_OFFLINE_WAIT_MS, recheckMs = RECHECK_MS): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while (!(await isOnline())) {
    if (Date.now() >= deadline) {
      throw new OfflineError(
        `No internet connection for ${Math.round(maxWaitMs / 60_000)} minutes, so the run stopped. Companies not scored yet are picked up by the next run.`,
      );
    }
    await sleep(recheckMs, signal);
  }
}
