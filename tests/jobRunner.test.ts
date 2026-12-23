import { describe, expect, it } from 'vitest';
import { JobRunner, type JobContext, type JobSpec } from '../src/server/jobRunner.js';

/** A job that runs until `finish()` is called. */
function gate() {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => (finish = resolve));
  return { run: async (_ctx: JobContext) => done, finish };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const statuses = (runner: JobRunner) => {
  const { running, queued } = runner.list();
  return { running: running.map((job) => job.label), queued: queued.map((job) => job.label) };
};

describe('JobRunner', () => {
  it('runs jobs in different lanes side by side and queues jobs in the same lane', async () => {
    const runner = new JobRunner();
    const scoreA = gate();
    const scoreB = gate();
    runner.start('enrich', 'Score · Pune', scoreA.run);
    runner.start('fitcheck', 'AI check · Delhi', gate().run);
    runner.start('send', 'Send', gate().run);
    const queued = runner.start('enrich', 'Score · Delhi', scoreB.run);
    expect(statuses(runner)).toEqual({ running: ['Score · Pune', 'AI check · Delhi', 'Send'], queued: ['Score · Delhi'] });
    expect(queued.status).toBe('queued');
    expect(runner.waitingFor(queued.id)).toEqual(['Score · Pune']);

    scoreA.finish();
    await tick();
    expect(statuses(runner).running).toContain('Score · Delhi');
    expect(runner.list().history.map((job) => [job.label, job.status])).toEqual([['Score · Pune', 'done']]);
  });

  it('keeps the PC awake from the first job starting until the last one ends', async () => {
    const calls: boolean[] = [];
    const runner = new JobRunner(null, (on) => calls.push(on));
    const score = gate();
    const check = gate();
    runner.start('enrich', 'Score · Pune', score.run);
    runner.start('fitcheck', 'AI check · Pune', check.run);
    expect(calls).toEqual([true]);
    score.finish();
    await tick();
    expect(calls).toEqual([true]);
    check.finish();
    await tick();
    expect(calls).toEqual([true, false]);
  });

  it('lets no job pass an earlier one in its lane, and runs recalculation alone', async () => {
    const runner = new JobRunner();
    const score = gate();
    runner.start('enrich', 'Score · Pune', score.run);
    runner.start('recalculate', 'Recalculate', gate().run);
    // The AI lane is free, but the recalculation queued first needs it too.
    runner.start('fitcheck', 'AI check · Pune', gate().run);
    expect(statuses(runner)).toEqual({ running: ['Score · Pune'], queued: ['Recalculate', 'AI check · Pune'] });

    score.finish();
    await tick();
    expect(statuses(runner)).toEqual({ running: ['Recalculate'], queued: ['AI check · Pune'] });
  });

  it("doesn't queue the same job twice, and removes queued jobs on cancel", () => {
    const runner = new JobRunner();
    runner.start('enrich', 'Score · Pune', gate().run);
    const first = runner.start('enrich', 'Score · Delhi', gate().run);
    const again = runner.start('enrich', 'Score · Delhi', gate().run);
    expect(again.id).toBe(first.id);
    // A running job with the same label doesn't count: the new one has work left to do.
    expect(runner.start('enrich', 'Score · Pune', gate().run).status).toBe('queued');

    expect(runner.cancel(first.id)).toBe(true);
    expect(first.status).toBe('cancelled');
    expect(statuses(runner).queued).toEqual(['Score · Pune']);
  });
});

describe('JobRunner across restarts', () => {
  /** An in-memory JobStore that keeps what was last saved. */
  const memoryStore = (initial: JobSpec[] = []) => {
    let saved = initial;
    return { load: () => saved, save: (specs: readonly JobSpec[]) => (saved = [...specs]), get saved() { return saved; } };
  };

  it('writes down running and queued jobs, and forgets them when they finish', async () => {
    const store = memoryStore();
    const runner = new JobRunner(store);
    const score = gate();
    runner.start('enrich', 'Score · Pune', score.run, { type: 'enrich', city: 'Pune' });
    runner.start('enrich', 'Score · Delhi', gate().run, { type: 'enrich', city: 'Delhi' });
    expect(store.saved.map((spec) => spec.label)).toEqual(['Score · Pune', 'Score · Delhi']);

    score.finish();
    await tick();
    expect(store.saved.map((spec) => spec.label)).toEqual(['Score · Delhi']);
  });

  it('keeps them through a shutdown and offers them after the restart', () => {
    const store = memoryStore();
    const before = new JobRunner(store);
    before.start('enrich', 'Score · Pune', gate().run, { type: 'enrich', city: 'Pune' });
    before.start('personalize', 'Opening lines', gate().run, { type: 'personalize' });
    before.abortAll();

    const after = new JobRunner(store);
    expect(after.list().interrupted).toEqual([
      { type: 'enrich', label: 'Score · Pune' },
      { type: 'personalize', label: 'Opening lines' },
    ]);
    // Still offered if the server restarts again before you decide, along with what runs by then.
    after.start('inbox', 'Check inbox', gate().run, { type: 'inbox' });
    expect(new JobRunner(store).list().interrupted.map((job) => job.label)).toEqual(['Score · Pune', 'Opening lines', 'Check inbox']);

    expect(after.takeInterrupted().map((spec) => spec.body)).toEqual([{ type: 'enrich', city: 'Pune' }, { type: 'personalize' }]);
    expect(after.list().interrupted).toEqual([]);
    expect(store.saved.map((spec) => spec.label)).toEqual(['Check inbox']);
  });
});
