import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AutopilotTask } from '../src/config/env.js';
import {
  Autopilot,
  fileAutopilotStore,
  MAX_START_DELAY_MINUTES,
  newAutopilotState,
  startDelayMs,
  type AutopilotState,
  type Facts,
} from '../src/server/autopilot.js';
import type { JobBody } from '../src/server/jobBody.js';
import type { Job } from '../src/server/jobRunner.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WINDOW = { start: 10, end: 17, weekends: false, timeZone: 'Asia/Kolkata' };
const READY: Facts = {
  dryRun: false,
  blocked: null,
  mailReady: true,
  readyToSend: 18,
  followupsDue: 0,
  awaitingReply: 2,
  sentToday: 0,
  dailyLimit: 10,
  followupsSentToday: 0,
  followupsDailyLimit: 20,
  togetherLimit: 30,
  aiProblem: null,
  sendingPaused: false,
  picksWaiting: 0,
  picksSentToday: 0,
  picksDailyLimit: 0,
};

/** A time in October 2026 (the 16th is a Friday, the 19th a Monday), in India. */
const ist = (day: number, hour: number, minute = 0) =>
  new Date(`2026-10-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`);
const later = (date: Date, ms: number) => new Date(date.getTime() + ms);
const runningJob = (type: Job['type']) => ({ type }) as Job;

function harness(start: Date, facts: Facts = READY, state?: AutopilotState, tasks?: readonly AutopilotTask[]) {
  // By default every other step was just done, so a test sees only the step it is about.
  const done = start.toISOString();
  const h = {
    now: start,
    facts,
    factReads: 0,
    running: [] as Job[],
    saved: state ?? newAutopilotState({ lastInboxAt: done, lastUpkeepAt: done, lastRefreshAt: done }),
    started: [] as JobBody[],
    tick: async () => (await pilot.tick()).map((job) => job.type),
  };
  const pilot = new Autopilot({
    jobs: { list: () => ({ running: h.running, queued: [], history: [], interrupted: [] }) },
    store: {
      load: () => ({ ...h.saved }),
      save: (next) => {
        h.saved = { ...next };
      },
    },
    window: () => WINDOW,
    tasks,
    facts: async () => {
      h.factReads++;
      return h.facts;
    },
    now: () => h.now,
    savePaused: async (sendingPaused) => {
      h.facts = { ...h.facts, sendingPaused };
    },
  });
  const startJob = (body: JobBody) => {
    h.started.push(body);
    return { type: body.type };
  };
  pilot.bind(startJob, () => []);
  return Object.assign(h, { pilot, startJob });
}

describe('Autopilot sending', () => {
  const mondayRun = later(ist(19, 10), startDelayMs('2026-10-19'));

  it("sends once the window opens plus the day's delay, and not before", async () => {
    const h = harness(later(mondayRun, -MINUTE));
    expect(await h.tick()).toEqual([]);
    h.now = mondayRun;
    expect(await h.tick()).toEqual(['send']);
    // A sending run checks the inbox itself, so no inbox job alongside it.
    expect(h.saved.lastSendAt).toBe(mondayRun.toISOString());
    expect(h.saved.lastInboxAt).toBe(h.saved.lastSendAt);
  });

  it('never runs two at once, and runs again later for emails approved since', async () => {
    const h = harness(ist(19, 11));
    expect(await h.tick()).toEqual(['send']);
    h.running = [runningJob('send')];
    h.now = later(h.now, HOUR);
    expect(await h.tick()).toEqual([]);
    h.running = [];
    expect(await h.tick()).toEqual(['send']);
  });

  it('leaves it with nothing to send, a dry run, problems or the limit reached', async () => {
    for (const change of [{ readyToSend: 0 }, { dryRun: true }, { blocked: 'Too many bounces' }, { sentToday: 10 }]) {
      const h = harness(ist(19, 11), { ...READY, ...change });
      expect(await h.tick()).toEqual([]);
      expect(h.saved.lastSendAt).toBeNull();
    }
  });

  it('looks at an empty queue again only every 15 minutes', async () => {
    const h = harness(ist(19, 11), { ...READY, readyToSend: 0 });
    await h.tick();
    h.now = later(h.now, 5 * MINUTE);
    await h.tick();
    expect(h.factReads).toBe(1);
    h.now = later(h.now, 11 * MINUTE);
    h.facts = READY;
    expect(await h.tick()).toEqual(['send']);
  });

  it('starts no run while sending is paused, but goes on with the other steps', async () => {
    const now = ist(19, 11);
    const h = harness(now, READY, newAutopilotState({ lastUpkeepAt: now.toISOString(), lastRefreshAt: now.toISOString() }));
    await h.pilot.setSendingPaused(true);
    expect(await h.tick()).toEqual(['inbox']);
    expect(h.saved.lastSendAt).toBeNull();
    expect((await h.pilot.status()).send.problem).toMatch(/^Sending is paused/);
    await h.pilot.setSendingPaused(false);
    expect(await h.tick()).toEqual(['send']);
  });

  it('gives companies you added their own limit', async () => {
    const run = (facts: Partial<Facts>) => harness(ist(19, 11), { ...READY, ...facts }).tick();
    // The 10 found are sent, but 3 emails to companies you added wait and have room: send.
    expect(await run({ sentToday: 10, picksWaiting: 3, picksDailyLimit: 5 })).toEqual(['send']);
    // Both limits reached: nothing.
    expect(await run({ sentToday: 10, picksWaiting: 3, picksSentToday: 5, picksDailyLimit: 5 })).toEqual([]);
    // Only your companies wait, and their limit is reached, while the others have room: nothing.
    expect(await run({ readyToSend: 3, picksWaiting: 3, picksSentToday: 5, picksDailyLimit: 5 })).toEqual([]);
  });

  it('gives follow-ups their own limit', async () => {
    const at = (facts: Partial<Facts>) => harness(ist(19, 11), { ...READY, ...facts });
    const note = async (facts: Partial<Facts>) => (await at(facts).pilot.status()).send.note;
    // One is used up, the other has room and emails waiting: send.
    expect(await at({ sentToday: 10, followupsDue: 5 }).tick()).toEqual(['send']);
    expect(await at({ followupsDue: 5, followupsSentToday: 20 }).tick()).toEqual(['send']);
    expect(await note({ followupsDue: 5, followupsSentToday: 20 })).toMatch(/^Today's 20 follow-ups are sent;/);
    // Room only for the kind that nobody waits for: nothing.
    expect(await at({ sentToday: 10, followupsDue: 0 }).tick()).toEqual([]);
    expect(await at({ readyToSend: 0, followupsDue: 5, followupsSentToday: 20 }).tick()).toEqual([]);
    // Both used up.
    expect(await at({ sentToday: 10, followupsDue: 5, followupsSentToday: 20 }).tick()).toEqual([]);
    expect(await note({ sentToday: 10, followupsDue: 5, followupsSentToday: 20 })).toMatch(/^Today's 10 first emails and 20 follow-ups are sent;/);
    // The warm-up counts them together.
    expect(await at({ sentToday: 6, followupsDue: 5, followupsSentToday: 4, togetherLimit: 10 }).tick()).toEqual([]);
    expect(await note({ sentToday: 6, followupsDue: 5, followupsSentToday: 4, togetherLimit: 10 })).toMatch(/^Today's 10 emails are sent;/);
  });

  it('runs only the tasks of this computer', async () => {
    const server = harness(ist(19, 11), READY, newAutopilotState(), ['send', 'inbox']);
    expect(await server.tick()).toEqual(['send']);
    const laptop = harness(ist(19, 11), READY, newAutopilotState(), ['upkeep', 'discovery']);
    expect(await laptop.tick()).toEqual(['fitcheck', 'personalize', 'contacts', 'discover']);
    expect((await laptop.pilot.status()).send.problem).toMatch(/^This computer doesn't send/);
  });

  it('waits for Monday after Friday evening', async () => {
    const h = harness(ist(16, 18));
    expect(await h.tick()).toEqual([]);
    expect(h.pilot.nextSendAt(h.now)).toEqual(mondayRun);
  });
});

describe('Autopilot, the other steps', () => {
  it('checks the inbox every two hours during the day when someone may reply', async () => {
    const unchecked = (now: Date) => newAutopilotState({ lastUpkeepAt: now.toISOString(), lastRefreshAt: now.toISOString() });
    const saturday = ist(17, 9); // no sending
    const h = harness(saturday, READY, unchecked(saturday));
    expect(await h.tick()).toEqual(['inbox']);
    h.now = later(h.now, HOUR);
    expect(await h.tick()).toEqual([]);
    h.now = later(h.now, HOUR);
    expect(await h.tick()).toEqual(['inbox']);

    const night = ist(17, 23, 30);
    expect(await harness(night, READY, unchecked(night)).tick()).toEqual([]);
    const nobody = harness(saturday, { ...READY, awaitingReply: 0 }, unchecked(saturday));
    expect(await nobody.tick()).toEqual([]);
    expect(nobody.saved.lastInboxAt).not.toBeNull();
  });

  it('brings AI checks and lines up to date daily, when Ollama runs', async () => {
    const start = ist(17, 9);
    const state = newAutopilotState({ lastInboxAt: start.toISOString(), lastRefreshAt: start.toISOString() });
    const h = harness(start, { ...READY, aiProblem: "Ollama isn't reachable" }, state);
    expect(await h.tick()).toEqual([]);
    h.facts = READY;
    h.now = later(h.now, 30 * MINUTE);
    expect(await h.tick()).toEqual([]); // Ollama is looked for again after an hour
    h.now = later(h.now, 31 * MINUTE);
    expect(await h.tick()).toEqual(['fitcheck', 'personalize', 'contacts']);
    expect(h.started).toContainEqual({ type: 'personalize', redoFallback: true });
    h.now = later(h.now, 19 * HOUR);
    expect(await h.tick()).toEqual([]);
    h.now = later(h.now, HOUR);
    expect(await h.tick()).toEqual(['fitcheck', 'personalize', 'contacts']);
  });

  it('looks for new companies weekly, without reading the database', async () => {
    const start = ist(17, 2);
    const recent = ist(17, 1).toISOString();
    const h = harness(start, READY, newAutopilotState({ lastInboxAt: recent, lastUpkeepAt: recent }));
    expect(await h.tick()).toEqual(['discover']);
    expect(h.factReads).toBe(0);
    const inSixDays = later(start, 6 * 24 * HOUR);
    const done = inSixDays.toISOString();
    const next = harness(inSixDays, READY, { ...h.saved, lastInboxAt: done, lastUpkeepAt: done });
    expect(await next.tick()).toEqual([]);
    next.now = later(inSixDays, 24 * HOUR + MINUTE);
    expect(await next.tick()).toContain('discover');
  });

  it('does nothing switched off, and resumes once what a restart stopped when on', async () => {
    const h = harness(ist(19, 11));
    h.pilot.setEnabled(false);
    expect(await h.tick()).toEqual([]);
    expect(h.saved.enabled).toBe(false);
    let resumed = 0;
    h.pilot.bind(h.startJob, () => {
      resumed++;
      return ['Score · Pune'];
    });
    h.pilot.setEnabled(true);
    await h.tick();
    await h.tick();
    expect(resumed).toBe(1);
  });
});

it('the start delay is fixed for a day and varies across days', () => {
  const days = Array.from({ length: 28 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`);
  const delays = days.map(startDelayMs);
  expect(delays.every((ms) => ms >= 0 && ms <= MAX_START_DELAY_MINUTES * MINUTE)).toBe(true);
  expect(new Set(delays).size).toBeGreaterThan(5);
  expect(days.map(startDelayMs)).toEqual(delays);
});

it('the file store round-trips and survives a broken file', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'cold-email-pilot-')), 'autopilot.json');
  const store = fileAutopilotStore(file);
  expect(store.load()).toEqual(newAutopilotState());
  const state = newAutopilotState({ enabled: false, lastSendAt: '2026-10-19T04:40:00.000Z' });
  store.save(state);
  expect(store.load()).toEqual(state);
  writeFileSync(file, '{not json');
  expect(store.load()).toEqual(newAutopilotState());
});
