import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOnline, OfflineError, setConnectionProbe, waitForConnection } from '../src/utils/network.js';

afterEach(() => setConnectionProbe(null));

describe('isOnline', () => {
  it('shares one check between the many sites that fail at once', async () => {
    const probe = vi.fn(async () => false);
    setConnectionProbe(probe);
    expect(await Promise.all([isOnline(), isOnline(), isOnline()])).toEqual([false, false, false]);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('treats a failing check as offline', async () => {
    setConnectionProbe(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await isOnline()).toBe(false);
  });
});

describe('waitForConnection', () => {
  it('returns once the connection is back', async () => {
    const answers = [false, false, true];
    setConnectionProbe(async () => answers.shift() ?? true);
    // Each recheck needs a fresh answer, not the cached one.
    vi.useFakeTimers({ toFake: ['Date'] });
    let now = Date.now();
    vi.setSystemTime(now);
    const waiting = waitForConnection(undefined, 24 * 60 * 60_000, 1);
    const tick = setInterval(() => vi.setSystemTime((now += 10_000)), 1);
    await expect(waiting).resolves.toBeUndefined();
    clearInterval(tick);
    vi.useRealTimers();
  });

  it('gives up with OfflineError, and stops when the run is cancelled', async () => {
    setConnectionProbe(async () => false);
    await expect(waitForConnection(undefined, 0, 1)).rejects.toBeInstanceOf(OfflineError);
    const cancel = new AbortController();
    const waiting = waitForConnection(cancel.signal, 60_000, 60_000);
    cancel.abort();
    await expect(waiting).rejects.toThrow(/abort/i);
  });
});
