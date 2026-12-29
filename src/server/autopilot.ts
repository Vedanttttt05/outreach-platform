import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { AUTOPILOT_TASKS, type AutopilotTask } from '../config/env.js';
import { sendingPaused, setSendingPaused } from '../services/appSettings.js';
import { AWAITING_REPLY } from '../services/inbox.js';
import { ollamaStatus } from '../services/ollama.js';
import { wakeOutbox } from '../services/outbox.js';
import { outreachStatus } from '../services/outreach.js';
import { sleep } from '../utils/delay.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { formatLocal, inSendWindow, localTime, nextSendWindow, startOfDay, type SendWindow } from '../utils/time.js';
import type { JobBody } from './jobBody.js';
import { JOB_LANES, type Job, type JobLane, type JobRunner } from './jobRunner.js';

const log = createLogger('autopilot');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const TICK_MS = MINUTE;
/**
 * The day's first sending run starts up to this many minutes after the window opens (a different
 * number each day: emails at exactly 10:00 every day look scheduled).
 */
export const MAX_START_DELAY_MINUTES = 25;
/** Another sending run the same day, for emails approved later, waits this long after the last one began. */
const SEND_AGAIN_AFTER_MS = 45 * MINUTE;
/** With nothing to send, the queue is looked at again after this long. */
const SEND_RECHECK_MS = 15 * MINUTE;
const INBOX_EVERY_MS = 2 * HOUR;
/** Inbox checks happen between these hours (local time). */
const INBOX_HOURS = [8, 23] as const;
const UPKEEP_EVERY_MS = 20 * HOUR;
/** Ollama wasn't running: try again after this long. */
const UPKEEP_RECHECK_MS = HOUR;
const REFRESH_EVERY_MS = 7 * DAY;
const OPENINGS_EVERY_MS = 20 * HOUR;
const MAX_EVENTS = 30;

/** What the autopilot remembers across restarts (data/autopilot.json). Times are ISO strings. */
export interface AutopilotState {
  enabled: boolean;
  lastSendAt: string | null;
  lastInboxAt: string | null;
  lastUpkeepAt: string | null;
  lastRefreshAt: string | null;
  lastOpeningsAt: string | null;
}

export const newAutopilotState = (state: Partial<AutopilotState> = {}): AutopilotState => ({
  enabled: true,
  lastSendAt: null,
  lastInboxAt: null,
  lastUpkeepAt: null,
  lastRefreshAt: null,
  lastOpeningsAt: null,
  ...state,
});

export interface AutopilotStore {
  load(): AutopilotState;
  save(state: AutopilotState): void;
}

/** The file's name for each time. */
const FILE_KEYS = {
  lastSendAt: 'last_send_at',
  lastInboxAt: 'last_inbox_at',
  lastUpkeepAt: 'last_upkeep_at',
  lastRefreshAt: 'last_refresh_at',
  lastOpeningsAt: 'last_openings_at',
} as const;

/** A small JSON file in data/ (local, not committed). */
export function fileAutopilotStore(file: string): AutopilotStore {
  return {
    load() {
      const state = newAutopilotState();
      let data: Record<string, unknown> | null;
      try {
        data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
      } catch {
        return state; // no file yet, or unreadable: start fresh
      }
      if (typeof data !== 'object' || data === null) return state;
      state.enabled = data.enabled !== false;
      for (const key of Object.keys(FILE_KEYS) as Array<keyof typeof FILE_KEYS>) {
        const value = data[FILE_KEYS[key]];
        if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) state[key] = value;
      }
      return state;
    },
    save(state) {
      const times = Object.entries(FILE_KEYS).map(([key, name]) => [name, state[key as keyof typeof FILE_KEYS]]);
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `${JSON.stringify({ enabled: state.enabled, ...Object.fromEntries(times) }, null, 2)}\n`);
      } catch (error) {
        log.warn({ reason: errorMessage(error) }, 'Could not save the autopilot state');
      }
    },
  };
}

/** What the decisions depend on, read from the database only when a step is due. */
export interface Facts {
  dryRun: boolean;
  /** Why real sending can't run (setup problems, too many bounces), or null. */
  blocked: string | null;
  /** Gmail is set up, so the inbox can be read. */
  mailReady: boolean;
  readyToSend: number;
  followupsDue: number;
  awaitingReply: number;
  /** First emails to the companies found for you. */
  sentToday: number;
  dailyLimit: number;
  followupsSentToday: number;
  followupsDailyLimit: number;
  /** For those two together: their sum, or less in the warm-up. */
  togetherLimit: number;
  /** Why the AI check can't run (Ollama), or null. */
  aiProblem: string | null;
  /** Paused on the Outreach page (kept in the database: it applies to every computer). */
  sendingPaused: boolean;
  /**
   * Companies you added have their own daily limit for first emails: how many wait (counted in readyToSend too), were
   * sent today, and the limit.
   */
  picksWaiting: number;
  picksSentToday: number;
  picksDailyLimit: number;
}

const foundFull = (facts: Facts) => facts.sentToday >= facts.dailyLimit;
const followupsFull = (facts: Facts) => facts.followupsSentToday >= facts.followupsDailyLimit;
const picksFull = (facts: Facts) => facts.picksSentToday >= facts.picksDailyLimit;
/** The warm-up's limit is used up, or both of the first two are. */
const allFull = (facts: Facts) => facts.sentToday + facts.followupsSentToday >= facts.togetherLimit;
const foundWaiting = (facts: Facts) => facts.readyToSend - facts.picksWaiting;

/** Real emails can go out, and some are waiting within today's limit for them. */
function canSend(facts: Facts): boolean {
  if (facts.sendingPaused || facts.dryRun || facts.blocked) return false;
  const canGo = (foundWaiting(facts) > 0 && !foundFull(facts)) || (facts.followupsDue > 0 && !followupsFull(facts));
  return (canGo && !allFull(facts)) || (facts.picksWaiting > 0 && !picksFull(facts));
}

async function loadFacts(): Promise<Facts> {
  const [status, ollama, paused] = await Promise.all([outreachStatus(), ollamaStatus(), sendingPaused()]);
  wakeOutbox(); // the database is awake now anyway: a good moment to look after the open emails too
  const issues = status.setupIssues;
  return {
    dryRun: status.dryRun,
    blocked: status.outboxPaused ?? status.bounceProblem ?? (issues.length > 0 ? `Fix this first: ${issues.join('; ')}` : null),
    mailReady: status.mailConfigured,
    readyToSend: status.readyToSend,
    followupsDue: status.followupsDue,
    awaitingReply: AWAITING_REPLY.reduce((sum, s) => sum + (status.counts[s] ?? 0), 0),
    sentToday: status.sentToday,
    dailyLimit: status.dailyLimit,
    followupsSentToday: status.followups.sentToday,
    followupsDailyLimit: status.followups.dailyLimit,
    togetherLimit: status.togetherLimit,
    aiProblem: ollama.problem,
    sendingPaused: paused,
    picksWaiting: status.picks.readyToSend,
    picksSentToday: status.picks.sentToday,
    picksDailyLimit: status.picks.dailyLimit,
  };
}

/** "2026-10-19" in `timeZone`. */
const localDay = (date: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);

/** Minutes (in ms) after the window opens for the day's first run: fixed for a day, different across days. */
export function startDelayMs(day: string): number {
  return (createHash('sha1').update(day).digest()[0]! % (MAX_START_DELAY_MINUTES + 1)) * MINUTE;
}

export interface AutopilotOptions {
  jobs: Pick<JobRunner, 'list'>;
  store: AutopilotStore;
  window: () => SendWindow;
  /** What this computer does (AUTOPILOT_TASKS): a server may send while the laptop runs the AI. */
  tasks?: readonly AutopilotTask[];
  facts?: () => Promise<Facts>;
  now?: () => Date;
  savePaused?: (paused: boolean) => Promise<void>;
  /** Whether your field looks for openings, whose job boards are then read once a day (services/watchlist.ts). */
  watchesOpenings?: () => boolean;
}

/**
 * The daily routine without clicking, while the UI runs (`npm run autostart -- on` starts it with Windows).
 * Every sending day, a few minutes after SEND_HOURS open, it sends due follow-ups and approved emails
 * (DAILY_LIMIT, FOLLOWUP_DAILY_LIMIT, the warm-up and the bounce guard apply as always); every two hours it checks the inbox;
 * once a day it brings AI checks, contacts and opening lines up to date, and reads the job boards of the companies
 * you watch; once a week it looks for new companies, which are then scored, checked and given opening lines. Each
 * step is an ordinary job on the Jobs page.
 *
 * It reads the database only when a step is due, so a hosted database (Neon) can sleep in between.
 */
export class Autopilot {
  private state: AutopilotState;
  private readonly events: Array<{ at: string; message: string }> = [];
  /** Starts a job from its request (bound by the API, which knows how to run each kind). */
  private start: ((body: JobBody) => Pick<Job, 'type'>) | null = null;
  /** Starts the jobs the last restart stopped; returns their labels. */
  private resume: () => string[] = () => [];
  private resumed = false;
  /** Not saved: after a restart, looking once more costs one query. */
  private queueCheckedAt: Date | null = null;
  private ollamaCheckedAt: Date | null = null;
  private readonly facts: () => Promise<Facts>;
  private readonly tasks: readonly AutopilotTask[];
  private readonly now: () => Date;

  constructor(private readonly options: AutopilotOptions) {
    this.facts = options.facts ?? loadFacts;
    this.tasks = options.tasks ?? AUTOPILOT_TASKS;
    this.now = options.now ?? (() => new Date());
    this.state = options.store.load();
  }

  bind(start: (body: JobBody) => Pick<Job, 'type'>, resume: () => string[]): void {
    this.start = start;
    this.resume = resume;
  }

  setEnabled(enabled: boolean): void {
    this.state.enabled = enabled;
    this.options.store.save(this.state);
    this.event(enabled ? 'Autopilot on: it sends, checks the inbox and finds companies on its own.' : 'Autopilot off.');
  }

  /** Pauses or resumes sending on every computer. The inbox checks, AI checks and discovery go on. */
  async setSendingPaused(paused: boolean): Promise<void> {
    await (this.options.savePaused ?? setSendingPaused)(paused);
    wakeOutbox();
    this.queueCheckedAt = null;
    this.event(paused ? 'Sending paused: no email goes out until you resume it.' : 'Sending resumed.');
  }

  /** Something you should know that no step of its own caused, for its activity list. */
  note(message: string): void {
    this.event(message);
  }

  private event(message: string): void {
    this.events.unshift({ at: this.now().toISOString(), message });
    this.events.length = Math.min(this.events.length, MAX_EVENTS);
    log.info(message);
  }

  /** A job using this lane is running or waiting (the autopilot never queues a second one). */
  private busy(lane: JobLane): boolean {
    const { running, queued } = this.options.jobs.list();
    return [...running, ...queued].some((job) => JOB_LANES[job.type].includes(lane));
  }

  // ─── When ─────────────────────────────────────────────────────────────────

  /** When the next sending run may start. */
  nextSendAt(now: Date): Date {
    const window = this.options.window();
    const midnight = startOfDay(now, window.timeZone).getTime();
    const opens = midnight + window.start * HOUR + startDelayMs(localDay(now, window.timeZone));
    const closes = midnight + window.end * HOUR;
    const { weekday } = localTime(now, window.timeZone);
    const sendingDay = window.weekends || (weekday !== 0 && weekday !== 6);
    if (sendingDay && now.getTime() < closes) {
      let candidate = Math.max(opens, now.getTime());
      if (this.state.lastSendAt) candidate = Math.max(candidate, Date.parse(this.state.lastSendAt) + SEND_AGAIN_AFTER_MS);
      if (candidate < closes) return new Date(candidate);
    }
    const following = nextSendWindow(new Date(Math.max(now.getTime(), closes)), window);
    return new Date(following.getTime() + startDelayMs(localDay(following, window.timeZone)));
  }

  /** Whether `ms` have passed since `last` (or it never happened). */
  private passed(last: string | Date | null, ms: number, now: Date): boolean {
    return last === null || now.getTime() - new Date(last).getTime() >= ms;
  }

  private sendDue(now: Date): boolean {
    if (!inSendWindow(now, this.options.window()) || now < this.nextSendAt(now)) return false;
    return this.passed(this.queueCheckedAt, SEND_RECHECK_MS, now) && !this.busy('mail');
  }

  private inboxDue(now: Date): boolean {
    const { hour } = localTime(now, this.options.window().timeZone);
    return hour >= INBOX_HOURS[0] && hour < INBOX_HOURS[1] && this.passed(this.state.lastInboxAt, INBOX_EVERY_MS, now) && !this.busy('mail');
  }

  private upkeepDue(now: Date): boolean {
    return this.passed(this.state.lastUpkeepAt, UPKEEP_EVERY_MS, now) && this.passed(this.ollamaCheckedAt, UPKEEP_RECHECK_MS, now) && !this.busy('ai');
  }

  private refreshDue(now: Date): boolean {
    return this.passed(this.state.lastRefreshAt, REFRESH_EVERY_MS, now) && !this.busy('web');
  }

  private openingsDue(now: Date): boolean {
    return (this.options.watchesOpenings?.() ?? false) && this.passed(this.state.lastOpeningsAt, OPENINGS_EVERY_MS, now) && !this.busy('boards');
  }

  // ─── What ─────────────────────────────────────────────────────────────────

  /** Starts whatever is due now. Returns the jobs it started. */
  async tick(): Promise<Array<Pick<Job, 'type'>>> {
    const { start } = this;
    if (!this.state.enabled || !start) return [];
    const now = this.now();
    const started: Array<Pick<Job, 'type'>> = [];
    if (!this.resumed) {
      this.resumed = true;
      const resumed = this.resume();
      if (resumed.length > 0) this.event(`Picked up where the restart stopped: ${resumed.join(', ')}`);
    }

    const does = (task: AutopilotTask) => this.tasks.includes(task);
    const due = {
      send: does('send') && this.sendDue(now),
      inbox: does('inbox') && this.inboxDue(now),
      upkeep: does('upkeep') && this.upkeepDue(now),
      refresh: does('discovery') && this.refreshDue(now),
      openings: does('discovery') && this.openingsDue(now),
    };
    if (!Object.values(due).some(Boolean)) return started;
    const facts = due.send || due.inbox || due.upkeep ? await this.facts() : null;
    const at = now.toISOString();

    let sending = false;
    if (due.send && facts) {
      if (canSend(facts)) {
        started.push(start({ type: 'send' }));
        sending = true; // a sending run checks the inbox first
        this.state.lastSendAt = at;
        this.state.lastInboxAt = at;
        const yours = facts.picksWaiting || facts.picksSentToday ? `; ${facts.picksSentToday} of ${facts.picksDailyLimit} to companies you added` : '';
        this.event(
          `Sending: ${facts.followupsDue} follow-ups due (${facts.followupsSentToday} of today's ${facts.followupsDailyLimit} sent so far) and ` +
            `${facts.readyToSend} approved emails (${facts.sentToday} of today's ${facts.dailyLimit}${yours}).`,
        );
      } else {
        this.queueCheckedAt = now;
      }
    }

    if (due.inbox && facts && !sending) {
      this.state.lastInboxAt = at;
      if (facts.mailReady && facts.awaitingReply > 0) started.push(start({ type: 'inbox' }));
    }

    if (due.upkeep && facts) {
      if (facts.aiProblem) {
        this.ollamaCheckedAt = now;
      } else {
        this.state.lastUpkeepAt = at;
        // Contacts last: it checks mailboxes and finds the people companies name, then queues opening
        // lines for whoever it found.
        started.push(start({ type: 'fitcheck' }), start({ type: 'personalize', redoFallback: true }), start({ type: 'contacts' }));
      }
    }

    if (due.refresh) {
      started.push(start({ type: 'discover' }));
      this.state.lastRefreshAt = at;
      this.event('Weekly look for new companies in your cities (scoring, AI checks and lines follow).');
    }

    if (due.openings) {
      started.push(start({ type: 'openings' }));
      this.state.lastOpeningsAt = at;
    }

    this.options.store.save(this.state);
    return started;
  }

  /** Ticks every minute until `signal` aborts. */
  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.tick();
      } catch (error) {
        log.warn({ reason: errorMessage(error) }, 'Autopilot step failed');
      }
      await sleep(TICK_MS, signal).catch(() => undefined); // aborted: the loop ends
    }
  }

  // ─── For the UI ───────────────────────────────────────────────────────────

  /** Why nothing is sent on its own, or null. */
  private sendProblem(facts: Facts): string | null {
    if (facts.sendingPaused) return 'Sending is paused: no email goes out until you resume it on the Outreach page.';
    if (!this.tasks.includes('send')) return "This computer doesn't send (AUTOPILOT_TASKS in .env): your server does, in the same hours.";
    if (!this.state.enabled) return 'Autopilot is off: nothing goes out unless you press Send.';
    if (facts.dryRun) return 'Dry run is on: the autopilot only sends once real sending is switched on, on the Setup page.';
    return facts.blocked;
  }

  private sendNote(facts: Facts): string | null {
    if (facts.readyToSend + facts.followupsDue === 0) {
      return 'Nothing approved to send: approve emails on the Review page and they go out on the next run.';
    }
    const full = [
      ...(foundWaiting(facts) > 0 && foundFull(facts) ? [`${facts.dailyLimit} first emails`] : []),
      ...(facts.followupsDue > 0 && followupsFull(facts) ? [`${facts.followupsDailyLimit} follow-ups`] : []),
    ];
    // The warm-up allows fewer than both limits together.
    if (full.length === 0 && allFull(facts) && foundWaiting(facts) + facts.followupsDue > 0) full.push(`${facts.togetherLimit} emails`);
    if (full.length === 0) return null;
    return `Today's ${full.join(' and ')} are sent; the rest go out on the next sending day.`;
  }

  async status() {
    const now = this.now();
    const facts = await this.facts();
    const nextSend = this.nextSendAt(now);
    const problem = this.sendProblem(facts);
    const after = (last: string | null, ms: number) => (last ? new Date(Date.parse(last) + ms) : now);
    return {
      enabled: this.state.enabled,
      sendingPaused: facts.sendingPaused,
      tasks: [...this.tasks].sort(),
      send: {
        nextAt: nextSend,
        nextLabel: formatLocal(nextSend, this.options.window().timeZone),
        problem,
        note: problem ? null : this.sendNote(facts),
        readyToSend: facts.readyToSend,
        followupsDue: facts.followupsDue,
        sentToday: facts.sentToday,
        dailyLimit: facts.dailyLimit,
        followupsSentToday: facts.followupsSentToday,
        followupsDailyLimit: facts.followupsDailyLimit,
        picksWaiting: facts.picksWaiting,
        picksSentToday: facts.picksSentToday,
        picksDailyLimit: facts.picksDailyLimit,
        lastAt: this.state.lastSendAt,
      },
      inbox: {
        lastAt: this.state.lastInboxAt,
        nextAt: after(this.state.lastInboxAt, INBOX_EVERY_MS),
        everyHours: INBOX_EVERY_MS / HOUR,
        awaitingReply: facts.awaitingReply,
        mailReady: facts.mailReady,
      },
      upkeep: { lastAt: this.state.lastUpkeepAt, problem: facts.aiProblem },
      refresh: { lastAt: this.state.lastRefreshAt, nextAt: after(this.state.lastRefreshAt, REFRESH_EVERY_MS) },
      events: this.events.slice(0, 10),
    };
  }
}
