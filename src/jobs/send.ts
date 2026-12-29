import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { sendsHere, tendOutbox } from '../services/outboxWorker.js';
import { runOutreach, type InitialQueue, type OutreachEvent, type OutreachOptions, type SendOutcome } from '../services/outreach.js';
import { loadProfile } from '../services/profile.js';
import { sleep } from '../utils/delay.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, onShutdown, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';
import { formatDuration } from '../utils/time.js';

const log = createLogger('send');

const STOP_TIMEOUT_MS = 10_000;

const STEP_NAMES = { INITIAL: 'first email', FOLLOWUP_1: 'follow-up 1', FOLLOWUP_2: 'follow-up 2' } as const;

/** One line per event, for the terminal and the UI's job log. */
export function describeOutreachEvent(event: OutreachEvent): { message: string; level: 'info' | 'warn' | 'error' } | null {
  switch (event.type) {
    case 'inbox': {
      const s = event.summary;
      return {
        message: `Inbox (${s.mailbox || 'nothing to check'}): ${s.replies} replies, ${s.optOuts} opt-outs, ${s.bounces} bounces, ${s.autoReplies} automatic replies`,
        level: 'info',
      };
    }
    case 'inbox-failed':
      return { message: `Couldn't check the inbox, so no follow-ups this time: ${event.reason}`, level: 'warn' };
    case 'plan':
      return {
        message:
          `${event.dryRun ? 'DRY RUN (writing to logs/dry-run.log, nothing is sent). ' : ''}` +
          `${event.followups} follow-ups due${event.followupsHeld > 0 ? ` (${event.followupsHeld} more held: “Who to email” leaves out their company)` : ''}, ${event.initial} first emails ready` +
          `${waitingNote(event)}. ` +
          `Sending ${event.total} now (today's limits leave ${event.left.followups} follow-ups, ${event.left.found} first emails and ${event.left.yours} to companies you added).`,
        level: 'info',
      };
    case 'email':
      return outcomeLine(event.outcome, event.done, event.total);
    case 'waiting':
      return { message: `Waiting ${formatDuration(event.ms)} before the next email...`, level: 'info' };
    case 'stopped':
      return { message: `Stopped: ${event.reason}`, level: 'warn' };
  }
}

/** " (5 more wait: 3 because ..., 2 until ...)". */
function waitingNote({ waiting, unconfirmed, closed, wrongType, sameDomain }: Pick<InitialQueue, 'waiting' | 'unconfirmed' | 'closed' | 'wrongType' | 'sameDomain'>): string {
  if (!waiting) return '';
  const busy = waiting - unconfirmed - closed - wrongType - sameDomain;
  const reasons = [
    ...(closed > 0 ? [`${closed} because their company’s website says it has shut down`] : []),
    ...(wrongType > 0 ? [`${wrongType} because “Who to email” leaves out their company`] : []),
    ...(sameDomain > 0 ? [`${sameDomain} because another company with the same email domain comes first`] : []),
    ...(busy > 0 ? [`${busy} because their company already has a conversation going`] : []),
    ...(unconfirmed > 0 ? [`${unconfirmed} until their mail server confirms the mailbox`] : []),
  ];
  return ` (${waiting} more wait: ${reasons.join(', ')})`;
}

function outcomeLine(outcome: SendOutcome, done: number, total: number): { message: string; level: 'info' | 'warn' | 'error' } {
  const who = `${outcome.lead.email}${outcome.lead.company ? ` (${outcome.lead.company.name})` : ''}`;
  const step = STEP_NAMES[outcome.type];
  const prefix = `[${done}/${total}]`;
  if (outcome.status === 'sent') return { message: `${prefix} Sent ${step} to ${who}: ${outcome.subject}`, level: 'info' };
  if (outcome.status === 'bounced') return { message: `${prefix} Bounced, ${who}: ${outcome.reason}`, level: 'warn' };
  if (outcome.status === 'skipped') return { message: `${prefix} Skipped ${who}: ${outcome.reason}`, level: 'warn' };
  if (outcome.status === 'unknown') {
    return { message: `${prefix} Not known whether the ${step} to ${who} went out (${outcome.reason}). Your Sent folder is checked; if that doesn't tell, the Outreach page asks you`, level: 'warn' };
  }
  return { message: `${prefix} Failed ${step} to ${who}: ${outcome.reason}`, level: 'error' };
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run send                         check the inbox, send due follow-ups and first emails to approved leads
  npm run send -- --limit 5            at most 5 emails this run (DAILY_LIMIT=${env.DAILY_LIMIT} and FOLLOWUP_DAILY_LIMIT=${env.FOLLOWUP_DAILY_LIMIT} apply anyway)
  npm run send -- --dry-run            write the emails to logs/dry-run.log instead (also when DRY_RUN=true)
  npm run followup                     only the inbox check and due follow-ups
  npm run send -- --ignore-bounce-rate send even though many recent emails bounced
  npm run send -- --ignore-send-window send outside SEND_HOURS or on a weekend

DRY_RUN is ${env.DRY_RUN ? 'on: nothing is sent until you set DRY_RUN=false in .env' : 'off: emails really go out'}.`;

function parseCli(): OutreachOptions | null {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        limit: { type: 'string' },
        'dry-run': { type: 'boolean' },
        'followups-only': { type: 'boolean' },
        'ignore-bounce-rate': { type: 'boolean' },
        'ignore-send-window': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
  const { values } = parsed;
  if (values.help) return null;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new UserError(`--limit must be a positive whole number (got "${values.limit}").`);
  return {
    limit,
    dryRun: values['dry-run'] ? true : undefined,
    initial: !values['followups-only'],
    ignoreBounceRate: values['ignore-bounce-rate'],
    ignoreSendWindow: values['ignore-send-window'],
  };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    const done = new AbortController();
    // Emails that aren't settled are looked after during the run, as the app does all the time.
    const tending = options.dryRun || env.DRY_RUN || !sendsHere() ? null : tendOutbox(AbortSignal.any([shutdownSignal, done.signal]));
    const run = runOutreach({
      ...options,
      signal: shutdownSignal,
      onProgress: (event) => {
        const line = describeOutreachEvent(event);
        if (line) log[line.level](line.message);
      },
    }).finally(() => done.abort());
    // Ctrl+C: an email that waits is taken back, and one that's being sent gets the time to finish.
    onShutdown(() => Promise.race([run.catch(() => undefined), sleep(STOP_TIMEOUT_MS)]));
    const summary = await run;
    await tending;
    console.log(
      `\n${renderTable([
        {
          mode: summary.dryRun ? 'dry run' : 'live',
          sent: summary.sent,
          followups: summary.followupsSent,
          bounced: summary.bounced,
          failed: summary.failed,
          unknown: summary.unknown,
          waiting: summary.waiting,
          today: `${summary.sentToday}/${summary.dailyLimit}`,
          'follow-ups today': `${summary.followupsSentToday}/${summary.followupsDailyLimit}`,
          yours: `${summary.picksSentToday}/${summary.picksDailyLimit}`,
          seconds: summary.durationSec,
        },
      ])}`,
    );
    if (summary.failed + summary.unknown > 0 && !summary.dryRun) log.info('Emails that failed or that nobody knows about are looked after while the app runs (npm run ui), and on its Outreach page.');
    if (summary.dryRun && summary.sent > 0) log.info('Read them in logs/dry-run.log. Set DRY_RUN=false in .env to send for real.');
  });
}
