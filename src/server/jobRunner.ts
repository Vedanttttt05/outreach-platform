import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sleep } from '../utils/delay.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('jobs');

const MAX_EVENTS = 400;
const MAX_HISTORY = 25;

export type JobType = 'discover' | 'enrich' | 'recalculate' | 'fitcheck' | 'personalize' | 'send' | 'inbox' | 'contacts' | 'pick' | 'openings';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/**
 * What a job needs to itself. Jobs that share a lane run one after another, in the order they were
 * started; jobs in different lanes run at the same time (scoring one city while the AI checks another,
 * or while emails go out).
 */
export type JobLane = 'web' | 'ai' | 'mail' | 'pick' | 'boards';

export const JOB_LANES: Record<JobType, readonly JobLane[]> = {
  discover: ['web'],
  enrich: ['web'],
  fitcheck: ['ai'],
  personalize: ['ai'],
  send: ['mail'],
  inbox: ['mail'],
  // Changes contacts and scores, as scoring does: one after the other.
  contacts: ['web'],
  // Rewrites every score from the stored breakdowns: not while scoring or AI checks change them.
  recalculate: ['web', 'ai'],
  // A company you just added: a few seconds' work that never waits behind an hour of bulk scoring.
  pick: ['pick'],
  // Reads public job boards: nothing else does.
  openings: ['boards'],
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
  spec: JobSpec | null;
}

/** What it takes to start a job again: the request that started it. */
export interface JobSpec {
  type: JobType;
  label: string;
  body: Record<string, unknown>;
}

/** Where unfinished jobs are written down, so that after a restart they can be resumed. */
export interface JobStore {
  load(): JobSpec[];
  save(specs: readonly JobSpec[]): void;
}

const isSpec = (value: unknown): value is JobSpec =>
  typeof value === 'object' && value !== null && typeof (value as JobSpec).type === 'string' && typeof (value as JobSpec).label === 'string' &&
  typeof (value as JobSpec).body === 'object' && (value as JobSpec).body !== null;

/** A JSON file of unfinished jobs (data/ is local and not committed). */
export function fileJobStore(file: string): JobStore {
  return {
    load() {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8')) as { unfinished?: unknown };
        return Array.isArray(data.unfinished) ? data.unfinished.filter(isSpec) : [];
      } catch {
        return []; // no file yet, or unreadable: nothing to resume
      }
    },
    save(specs) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `${JSON.stringify({ unfinished: specs }, null, 2)}
`);
      } catch (error) {
        log.warn({ reason: errorMessage(error) }, 'Could not write down the unfinished jobs');
      }
    },
  };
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
  /** Jobs that were running or queued when the server last stopped: offered to resume. */
  private interrupted: JobSpec[];
  private stopping = false;

  private awake = false;

  constructor(
    private readonly store: JobStore | null = null,
    /** Told true when the first job starts and false when the last one ends (to keep the PC from sleeping). */
    private readonly keepAwake: ((on: boolean) => void) | null = null,
    /** Runs before each job; when it fails, so does the job (it reads the profile: no email goes out on a stale one). */
    private readonly prepare: (() => Promise<unknown>) | null = null,
  ) {
    this.interrupted = store?.load() ?? [];
  }

  /**
   * Queues a job, which starts at once when its lanes are free. Starting a job that is already waiting
   * (same type and label) returns that one instead of adding a copy. A running one doesn't count: it
   * picked its companies when it started, so the new one still has work to do. `body` is the request
   * that starts it again after a restart.
   */
  start(type: JobType, label: string, run: (ctx: JobContext) => Promise<unknown>, body?: Record<string, unknown>): Job {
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
    this.queue.push({ job, lanes: JOB_LANES[type], controller: new AbortController(), run, spec: body ? { type, label, body } : null });
    this.pump();
    this.persist();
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
    this.syncAwake();
    void (async () => {
      await this.prepare?.();
      return entry.run(ctx);
    })()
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
        if (!this.stopping) this.pump();
        this.syncAwake();
        this.persist();
      });
  }

  private syncAwake(): void {
    const busy = this.running.length > 0;
    if (busy === this.awake) return;
    this.awake = busy;
    this.keepAwake?.(busy);
  }

  /** Writes down what's unfinished: interrupted jobs not dealt with yet, then running and queued ones. */
  private persist(): void {
    if (!this.store || this.stopping) return;
    const unfinished = [...this.running, ...this.queue].flatMap((entry) => (entry.spec ? [entry.spec] : []));
    this.store.save([...this.interrupted, ...unfinished]);
  }

  /** The jobs the last restart stopped, to resume or dismiss. */
  interruptedJobs(): readonly JobSpec[] {
    return this.interrupted;
  }

  /** Hands over the interrupted jobs (to start again) and forgets them. */
  takeInterrupted(): JobSpec[] {
    const specs = this.interrupted;
    this.interrupted = [];
    this.persist();
    return specs;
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
      this.persist();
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

  list(): { running: Job[]; queued: Job[]; history: Job[]; interrupted: Array<Pick<JobSpec, 'type' | 'label'>> } {
    return {
      running: this.running.map((entry) => entry.job),
      queued: this.queue.map((entry) => entry.job),
      history: this.history,
      interrupted: this.interrupted.map(({ type, label }) => ({ type, label })),
    };
  }

  /** Resolves when no job is running, or after `timeoutMs` (a stopping server lets a send finish its step). */
  async waitForRunning(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.running.length > 0 && Date.now() < deadline) await sleep(50);
  }

  /** Stops everything (used on shutdown). What was running or queued stays written down, to resume. */
  abortAll(): void {
    this.stopping = true;
    for (const entry of this.queue) entry.job.status = 'cancelled';
    this.queue = [];
    for (const entry of this.running) entry.controller.abort();
  }
}
