import { randomUUID } from 'node:crypto';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('jobs');

const MAX_EVENTS = 400;
const MAX_HISTORY = 25;

export type JobType = 'discover' | 'enrich' | 'recalculate' | 'fitcheck' | 'personalize' | 'send' | 'inbox';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/**
 * What a job needs to itself. Jobs that share a lane run one after another, in the order they were
 * started; jobs in different lanes run at the same time (scoring one city while the AI checks another,
 * or while emails go out).
 */
export type JobLane = 'web' | 'ai' | 'mail';

export const JOB_LANES: Record<JobType, readonly JobLane[]> = {
  discover: ['web'],
  enrich: ['web'],
  fitcheck: ['ai'],
  personalize: ['ai'],
  send: ['mail'],
  inbox: ['mail'],
  // Rewrites every score from the stored breakdowns: not while scoring or AI checks change them.
  recalculate: ['web', 'ai'],
};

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
  queuedAt: string;
  startedAt: string | null;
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

interface Entry {
  job: Job;
  lanes: readonly JobLane[];
  controller: AbortController;
  run: (ctx: JobContext) => Promise<unknown>;
}

const now = () => new Date().toISOString();

function addEvent(job: Job, message: string, level: JobEvent['level'] = 'info'): void {
  job.events.push({ at: now(), level, message });
  if (job.events.length > MAX_EVENTS) job.events.splice(0, job.events.length - MAX_EVENTS);
}

/**
 * Runs long tasks (discovery, scoring, AI checks, sending) in the background: queued per lane, with
 * progress and a bounded event log for the UI to poll.
 */
export class JobRunner {
  private queue: Entry[] = [];
  private running: Entry[] = [];
  private history: Job[] = [];

  /**
   * Queues a job, which starts at once when its lanes are free. Starting a job that is already waiting
   * (same type and label) returns that one instead of adding a copy. A running one doesn't count: it
   * picked its companies when it started, so the new one still has work to do.
   */
  start(type: JobType, label: string, run: (ctx: JobContext) => Promise<unknown>): Job {
    const same = this.queue.find((entry) => entry.job.type === type && entry.job.label === label);
    if (same) return same.job;
    const job: Job = {
      id: randomUUID(),
      type,
      label,
      status: 'queued',
      queuedAt: now(),
      startedAt: null,
      finishedAt: null,
      progress: { done: 0, total: 0 },
      events: [],
      result: null,
      error: null,
    };
    this.queue.push({ job, lanes: JOB_LANES[type], controller: new AbortController(), run });
    this.pump();
    if (job.status === 'queued') addEvent(job, `Queued behind: ${this.waitingFor(job.id).join(', ')}`);
    return job;
  }

  /** Labels of the jobs this queued job waits for (running or earlier in the queue, sharing a lane). */
  waitingFor(id: string): string[] {
    const index = this.queue.findIndex((entry) => entry.job.id === id);
    if (index < 0) return [];
    const lanes = new Set(this.queue[index]!.lanes);
    return [...this.running, ...this.queue.slice(0, index)]
      .filter((entry) => entry.lanes.some((lane) => lanes.has(lane)))
      .map((entry) => entry.job.label);
  }

  /** Starts every queued job whose lanes are free, without letting it pass an earlier job on a lane. */
  private pump(): void {
    const taken = new Set(this.running.flatMap((entry) => entry.lanes));
    for (const entry of [...this.queue]) {
      const free = entry.lanes.every((lane) => !taken.has(lane));
      for (const lane of entry.lanes) taken.add(lane);
      if (free) this.launch(entry);
    }
  }

  private launch(entry: Entry): void {
    this.queue.splice(this.queue.indexOf(entry), 1);
    this.running.push(entry);
    const { job, controller } = entry;
    job.status = 'running';
    job.startedAt = now();

    const ctx: JobContext = {
      signal: controller.signal,
      log: (message, level = 'info') => addEvent(job, message, level),
      progress: (done, total) => {
        job.progress = { done, total };
      },
    };

    log.info(`Job started: ${job.label}`);
    ctx.log(`Started: ${job.label}`);
    void entry
      .run(ctx)
      .then((result) => {
        job.result = result;
        job.status = controller.signal.aborted ? 'cancelled' : 'done';
        ctx.log(controller.signal.aborted ? 'Cancelled' : 'Finished');
      })
      .catch((error: unknown) => {
        job.status = controller.signal.aborted ? 'cancelled' : 'failed';
        job.error = errorMessage(error);
        ctx.log(`${job.status === 'cancelled' ? 'Cancelled' : 'Failed'}: ${job.error}`, 'error');
        if (job.status === 'failed') log.error({ reason: job.error }, `Job failed: ${job.label}`);
      })
      .finally(() => {
        job.finishedAt = now();
        this.running.splice(this.running.indexOf(entry), 1);
        this.remember(job);
        this.pump();
      });
  }

  private remember(job: Job): void {
    this.history.unshift(job);
    this.history.length = Math.min(this.history.length, MAX_HISTORY);
  }

  /** Removes a queued job, or stops a running one after its current step. */
  cancel(id: string): boolean {
    const queued = this.queue.find((entry) => entry.job.id === id);
    if (queued) {
      this.queue.splice(this.queue.indexOf(queued), 1);
      queued.job.status = 'cancelled';
      queued.job.finishedAt = now();
      addEvent(queued.job, 'Removed from the queue', 'warn');
      this.remember(queued.job);
      this.pump();
      return true;
    }
    const running = this.running.find((entry) => entry.job.id === id);
    if (!running) return false;
    running.controller.abort();
    addEvent(running.job, 'Cancelling after the current step...', 'warn');
    return true;
  }

  get(id: string): Job | undefined {
    return [...this.running, ...this.queue].find((entry) => entry.job.id === id)?.job ?? this.history.find((job) => job.id === id);
  }

  list(): { running: Job[]; queued: Job[]; history: Job[] } {
    return {
      running: this.running.map((entry) => entry.job),
      queued: this.queue.map((entry) => entry.job),
      history: this.history,
    };
  }

  /** Stops everything (used on shutdown). */
  abortAll(): void {
    for (const entry of this.queue) entry.job.status = 'cancelled';
    this.queue = [];
    for (const entry of this.running) entry.controller.abort();
  }
}
