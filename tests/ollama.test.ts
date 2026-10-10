import { describe, expect, it } from 'vitest';
import { waitForOllama } from '../src/services/ollama.js';

describe('waitForOllama', () => {
  const signal = () => new AbortController().signal;

  it('returns as soon as Ollama answers again', async () => {
    let checks = 0;
    const back = await waitForOllama(signal(), { maxWaitMs: 1_000, recheckMs: 5, isReady: async () => ++checks >= 3 });
    expect(back).toBe(true);
    expect(checks).toBe(3);
  });

  it('gives up when Ollama stays away', async () => {
    expect(await waitForOllama(signal(), { maxWaitMs: 30, recheckMs: 10, isReady: async () => false })).toBe(false);
  });

  it('stops waiting when the job is cancelled', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const started = Date.now();
    expect(await waitForOllama(controller.signal, { maxWaitMs: 10_000, recheckMs: 5_000, isReady: async () => false })).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
