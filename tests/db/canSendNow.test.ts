import { describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { BOUNCE_GUARD } from '../../src/config/sending.js';
import { prisma } from '../../src/db/client.js';
import { setSendingPaused, takeEmailTurn } from '../../src/services/appSettings.js';
import { openEmails } from '../../src/services/outbox.js';
import { localTime } from '../../src/utils/time.js';
import { change, rulesTest } from './canSend.js';
import { approved, emailedBefore, leftBehind, tendUntil } from './sending.js';

// When no email goes out, whoever it's for.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

/** Sending hours that this isn't in. */
function otherHours(): { start: number; end: number } {
  const { hour } = localTime(new Date(), env.TIMEZONE);
  return hour < 12 ? { start: hour + 1, end: 24 } : { start: 0, end: hour };
}
/** A moment on a coming Saturday. */
function saturday(): Date {
  const day = new Date();
  while (localTime(day, env.TIMEZONE).weekday !== 6) day.setDate(day.getDate() + 1);
  return day;
}
/** Contacts whose first email bounced lately, although their mail server had confirmed the mailbox. */
const bounced = async () => {
  for (let i = 0; i < BOUNCE_GUARD.minBounces; i++) await emailedBefore(`Bounced ${i}`, { status: 'BOUNCED' });
};

describe('no email goes out', async () => {
  const { server, holds } = await rulesTest();

  holds('outside sending hours', { hold: () => change({ SEND_HOURS: otherHours() }), because: 'SEND_HOURS', lift: () => change({ SEND_HOURS: { start: 0, end: 24 } }) }, 'waits in the queue');
  holds('at the weekend', {
    hold: () => {
      vi.useFakeTimers({ toFake: ['Date'], now: saturday(), shouldAdvanceTime: true });
      change({ SEND_WEEKENDS: false });
    },
    because: 'SEND_WEEKENDS',
    lift: () => vi.useRealTimers(),
  }, 'waits in the queue');
  holds('while you paused sending', { hold: () => setSendingPaused(true), because: 'Sending is paused', lift: () => setSendingPaused(false) }, 'waits in the queue');
  holds('in a dry run', { hold: () => change({ DRY_RUN: true }), because: 'Real sending is off', lift: () => change({ DRY_RUN: false }) }, 'waits in the queue');
  holds('from a computer without the send task', { hold: () => change({ AUTOPILOT_TASKS: ['inbox'] }), because: "doesn't send", lift: () => change({ AUTOPILOT_TASKS: ['send', 'inbox'] }) }, 'waits in the queue');
  holds('while too many confirmed mailboxes bounced', {
    hold: bounced,
    because: 'to mailboxes their server had confirmed bounced',
    lift: () => prisma.lead.updateMany({ where: { status: 'BOUNCED' }, data: { status: 'FOLLOWUP_2' } }),
  }, 'waits in the queue');

  it('during the pause after the last one, which outlasts a restart', async () => {
    change({ MIN_DELAY_SEC: 2, MAX_DELAY_SEC: 2 });
    const [first, second] = [await approved('First'), await approved('Second')];
    // One email a moment ago, by an app that isn't running any more.
    expect(await takeEmailTurn(2000, 2000)).toBe(true);
    const turn = Date.now();
    await leftBehind(first);
    await leftBehind(second);
    await tendUntil(async () => expect(await openEmails()).toEqual([]));
    expect(server.accepted.map((email) => email.to)).toEqual([first.email, second.email]);
    const waited = server.accepted.map((email) => email.at.getTime() - turn);
    expect(waited[0]).toBeGreaterThan(1900);
    expect(waited[1]! - waited[0]!).toBeGreaterThan(1900);
  });

  it('twice in the same turn, however many computers send', async () => {
    const turns = await Promise.all(Array.from({ length: 5 }, () => takeEmailTurn(60_000, 60_000)));
    expect(turns.filter(Boolean)).toHaveLength(1);
    expect(await takeEmailTurn(60_000, 60_000)).toBe(false);
    // Unless you made the pause shorter since.
    expect(await takeEmailTurn(1000, 1000)).toBe(true);
  });

  it('to one who asked before another took the turn, but only got to it afterwards', async () => {
    await takeEmailTurn(1, 1); // The last pause is over.
    let late: Promise<boolean> | undefined;
    await prisma.$transaction(async (other) => {
      await other.$queryRaw`SELECT 1 FROM "AppSetting" WHERE "key" = 'nextEmailAt' FOR UPDATE`;
      late = takeEmailTurn(60_000, 60_000);
      await vi.waitFor(async () => expect(await prisma.$queryRaw`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).toHaveLength(1), 5000);
      // The other one's turn begins after the late one asked, so it also ends later than the late one's longest pause.
      await other.$executeRaw`UPDATE "AppSetting" SET "value" = to_jsonb(clock_timestamp() + interval '60 seconds') WHERE "key" = 'nextEmailAt'`;
    });
    expect(await late).toBe(false);
  });
});
