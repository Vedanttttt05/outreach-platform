import { randomUUID } from 'node:crypto';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('jobs');

const MAX_EVENTS = 400;
const MAX_HISTORY = 25;

export type JobType = 'discover' | 'enrich' | 'recalculate' | 'fitcheck' | 'personalize' | 'send' | 'inbox';
export type JobStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface JobEvent {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface Job {
  id: string;
  type: JobType;
  label: string;
  status: JobStatus;
  startedAt: string;
  finishedAt: string | null;
  progress: { done: number; total: number };
  events: JobEvent[];
  result: unknown;
  error: string | null;
}

export interface JobContext {
  signal: AbortSignal;
  log(message: string, level?: JobEvent['level']): void;
  progress(done: number, total: number): void;
}

export class JobConflictError extends Error {
  override name = 'JobConflictError';
}

/**
 * Runs one long task (discovery, enrichment) at a time in the background and keeps its progress
 * and a bounded event log for the UI to poll.
 */
export class JobRunner {
  private running: { job: Job; controller: AbortController } | null = null;
  private history: Job[] = [];

  start(type: JobType, label: string, run: (ctx: JobContext) => Promise<unknown>): Job {
    if (this.running) {
      throw new JobConflictError(`"${this.running.job.label}" is still running. Wait for it or cancel it first.`);
    }
    const job: Job = {
      id: randomUUID(),
      type,
      label,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      progress: { done: 0, total: 0 },
      events: [],
      result: null,
      error: null,
    };
    const controller = new AbortController();
    this.running = { job, controller };

    const ctx: JobContext = {
      signal: controller.signal,
      log: (message, level = 'info') => {
        job.events.push({ at: new Date().toISOString(), level, message });
        if (job.events.length > MAX_EVENTS) job.events.splice(0, job.events.length - MAX_EVENTS);
      },
      progress: (done, total) => {
        job.progress = { done, total };
      },
    };

    log.info(`Job started: ${label}`);
    ctx.log(`Started: ${label}`);
    void run(ctx)
      .then((result) => {
        job.result = result;
        job.status = controller.signal.aborted ? 'cancelled' : 'done';
        ctx.log(controller.signal.aborted ? 'Cancelled' : 'Finished');
      })
      .catch((error: unknown) => {
        job.status = 'failed';
        job.error = errorMessage(error);
        ctx.log(`Failed: ${job.error}`, 'error');
        log.error({ reason: job.error }, `Job failed: ${label}`);
      })
      .finally(() => {
        job.finishedAt = new Date().toISOString();
        this.history.unshift(job);
        this.history.length = Math.min(this.history.length, MAX_HISTORY);
        this.running = null;
      });
    return job;
  }

  cancel(id: string): boolean {
    if (this.running?.job.id !== id) return false;
    this.running.controller.abort();
    this.running.job.events.push({ at: new Date().toISOString(), level: 'warn', message: 'Cancelling after the current step...' });
    return true;
  }

  get(id: string): Job | undefined {
    return this.running?.job.id === id ? this.running.job : this.history.find((job) => job.id === id);
  }

  list(): { current: Job | null; history: Job[] } {
    return { current: this.running?.job ?? null, history: this.history };
  }

  /** Aborts the running job (used on shutdown). */
  abortAll(): void {
    this.running?.controller.abort();
  }
}
