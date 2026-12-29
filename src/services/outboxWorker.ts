import { OutboxError, type Outbox, type OutboxEmail } from 'nodemailer-outbox';
import { env } from '../config/env.js';
import { INBOX_FRESH_HOURS, OUTBOX } from '../config/sending.js';
import { prisma, type EmailType, type LeadStatus } from '../db/client.js';
import { randomDelayMs, sleep } from '../utils/delay.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { inSendWindow, nextSendWindow, startOfDay } from '../utils/time.js';
import { inboxCheckedAt, nextEmailAt, sendingPaused, takeEmailTurn } from './appSettings.js';
import {
  describePause, gate, gmailLogin, openEmails, openOutbox, outboxPause, settledByItself, takeBack, takenBack, untilWoken, whyFailed,
  type OpenEmail, type SavedEmail,
} from './outbox.js';
import { inTouchAtDomain } from './sameDomain.js';
import {
  ANSWERED, bounceState, chosenByYou, confirmedOnlyNow, IN_TOUCH, laneOf, LANES, mayGetFirstEmail, NO_BOUNCE_PROBLEM, outsideSendWindow, sendWindow, sentToday,
  todaysLimit, WITH_OPEN_EMAIL, type Lane,
} from './sendRules.js';
import { companyHoldNow } from './whoToEmail.js';

// When an email may go out, asked by the outbox right before every try: a new email, a retry, a resend, or one a
// crash left behind. Everything is read afresh, so a restart changes nothing. And when the outbox's worker runs:
// only while an email needs it, so a hosted database can sleep the rest of the time.

const log = createLogger('outbox');

const MINUTE = 60_000;

// ─── May an email go out? ───────────────────────────────────────────────────

/** Real emails only go out from a computer that runs the autopilot's "send" task. */
export const sendsHere = (): boolean => env.AUTOPILOT_TASKS.includes('send');
export const SENDS_ELSEWHERE = "This computer doesn't send (AUTOPILOT_TASKS in .env): the one with the send task does.";

export interface Overrides {
  ignoreSendWindow?: boolean;
  ignoreBounceRate?: boolean;
}
let overrides: Overrides = {};
/** Some rules can be switched off for one run (npm run send -- --ignore-send-window). */
export async function overriding<T>({ ignoreSendWindow, ignoreBounceRate }: Overrides, run: () => Promise<T>): Promise<T> {
  overrides = { ignoreSendWindow, ignoreBounceRate };
  try {
    return await run();
  } finally {
    overrides = {};
  }
}
const bouncesNow = () => (overrides.ignoreBounceRate ? NO_BOUNCE_PROBLEM : bounceState());

/** Why no email goes out now, whoever it's for, or null. `until`: when that ends by itself. */
export async function whyNobody(): Promise<{ reason: string; until: Date | null } | null> {
  if (env.DRY_RUN) return { reason: 'Real sending is off (Setup page).', until: null };
  const now = new Date();
  const closed = overrides.ignoreSendWindow ? null : outsideSendWindow(now);
  if (closed) return { reason: closed, until: nextSendWindow(now, sendWindow()) };
  if (await sendingPaused()) return { reason: 'Sending is paused on the Outreach page; the rest goes out after you resume.', until: null };
  const pause = await outboxPause();
  if (pause) return { reason: describePause(pause), until: null };
  const { problem } = await bouncesNow();
  return problem ? { reason: problem, until: null } : null;
}

const STATUS_BEFORE: Record<EmailType, LeadStatus> = { INITIAL: 'READY', FOLLOWUP_1: 'SENT', FOLLOWUP_2: 'FOLLOWUP_1' };
const OVER_BECAUSE: Partial<Record<LeadStatus, string>> = { REPLIED: 'answered', UNSUBSCRIBED: 'asked you to stop', BOUNCED: "can't be reached" };

/** Why this email mustn't go out (any more, or not today), or null. */
export async function whyNot({ id, type, lead, email }: OpenEmail): Promise<string | null> {
  const { companyId } = lead;
  if (email.from !== env.GMAIL_USER && !email.from.endsWith(`<${env.GMAIL_USER}>`)) return 'it was written for another Gmail account';
  if (lead.status !== STATUS_BEFORE[type]) return `${lead.email} ${OVER_BECAUSE[lead.status] ?? "isn't approved any more"}`;

  if (companyId !== null) {
    const [talking, others] = await Promise.all([
      prisma.conversation.count({ where: { companyId } }),
      prisma.lead.count({ where: { companyId, id: { not: lead.id }, OR: [{ status: { in: [...(type === 'INITIAL' ? IN_TOUCH : ANSWERED)] } }, WITH_OPEN_EMAIL] } }),
    ]);
    if (talking + others > 0) return 'you are already in touch with their company';
    const same = type === 'INITIAL' ? await inTouchAtDomain(companyId) : null;
    if (same) return `you are already in touch with ${same.name}, which has the same email domain (${same.domain})`;
  }

  const hold = await companyHoldNow(lead.id);
  if (hold) return hold;
  if (type === 'INITIAL') {
    if (!mayGetFirstEmail(lead.mailboxCheck, confirmedOnlyNow(await bouncesNow()), chosenByYou(lead))) return `the mail server didn't confirm ${lead.email}`;
  } else {
    const checked = await inboxCheckedAt();
    if (!checked || checked.getTime() < Date.now() - INBOX_FRESH_HOURS * 60 * MINUTE) return 'the inbox has to be checked first, they may have answered';
  }

  const lane = laneOf(type, lead);
  const today = await limitsToday(id);
  return today.left[lane] > 0 ? null : `today's limit of ${today.reached(lane)} is used up`;
}

export interface LimitsToday {
  /** How many more emails may go out today in each lane. */
  left: Record<Lane, number>;
  /** How many of the first emails to companies found for you and the follow-ups, together: fewer than their sum in the warm-up. */
  together: number;
  /** The limit that a full lane ran into: "10 emails", "20 follow-ups". */
  reached: (lane: Lane) => string;
}

/** What today's limits still allow. An email that went out counts, and so does one that may have. `except`: this one aside. */
export async function limitsToday(except?: number): Promise<LimitsToday> {
  const today = startOfDay(new Date(), env.TIMEZONE);
  const [{ limit }, open, sent] = await Promise.all([todaysLimit(), openEmails(), Promise.all(LANES.map((lane) => sentToday(lane)))]);
  const mayHaveGone = ({ state, unknownSince }: OutboxEmail) => state === 'sending' || state === 'sent' || (state === 'unknown' && unknownSince! >= today);
  const gone = open.filter(({ id, email }) => id !== except && mayHaveGone(email)).map(({ type, lead }) => laneOf(type, lead));
  const used = Object.fromEntries(LANES.map((lane, i) => [lane, sent[i]! + gone.filter((it) => it === lane).length])) as Record<Lane, number>;
  const limits: Record<Lane, number> = { yours: env.PICKS_DAILY_LIMIT, found: env.DAILY_LIMIT, followups: env.FOLLOWUP_DAILY_LIMIT };
  const left = (lane: Lane) => Math.max(0, limits[lane] - used[lane]);
  const together = Math.max(0, limit - used.found - used.followups);
  return {
    left: { yours: left('yours'), found: Math.min(together, left('found')), followups: Math.min(together, left('followups')) },
    together,
    reached: (lane) => (left(lane) > 0 ? `${limit} emails` : `${limits[lane]} ${lane === 'followups' ? 'follow-ups' : 'emails'}`),
  };
}

/** The outbox could take this email next: it waits in the queue, or is about to be tried again. */
const comesNext = ({ email: { state, retryAt } }: OpenEmail): boolean => state === 'queued' || (state === 'failed' && retryAt !== null && retryAt.getTime() < Date.now() + MINUTE);

/**
 * Takes back the emails that mustn't go out (any more, or today), of those the outbox could take next. `allowed`: how
 * many are left. `blocked`: why nothing goes out at all, when one of them can't be taken back.
 */
async function checkQueue(): Promise<{ allowed: number; blocked: string | null }> {
  let allowed = 0;
  let blocked: string | null = null;
  for (const open of (await openEmails()).filter(comesNext)) {
    // Asked for once more after it got stuck here: you said to let it go (unsettled.ts).
    const reason = open.resendAskedAt ? null : await whyNot(open);
    if (reason === null) allowed++;
    else if (!(await takeBack(open, reason))) blocked = `You wanted to resend the email to ${open.lead.email}, but ${reason}. The outbox can't skip it: see the Outreach page.`;
  }
  return { allowed, blocked };
}

/** Why nothing goes out from here now, or null. */
export async function whyStopped(): Promise<string | null> {
  return sendsHere() ? ((await whyNobody())?.reason ?? (await checkQueue()).blocked) : SENDS_ELSEWHERE;
}

/** How long the pause after the last email still takes, in ms. */
export async function untilTurnMs(): Promise<number> {
  const turn = await nextEmailAt();
  const ms = turn ? turn.getTime() - Date.now() : 0;
  // Further away than any pause: it was saved when the pause was set longer.
  return ms > env.MAX_DELAY_SEC * 1000 ? 0 : Math.max(0, ms);
}

/** The outbox asks this before it takes an email, without saying which one: so every one it could take is checked. */
async function maySend(): Promise<boolean> {
  if (!sendsHere() || (await untilTurnMs()) > 0 || (await whyNobody())) return false;
  const { allowed, blocked } = await checkQueue();
  return allowed > 0 && !blocked && takeEmailTurn(randomDelayMs(env.MIN_DELAY_SEC, env.MAX_DELAY_SEC), env.MAX_DELAY_SEC * 1000);
}
gate.maySend = maySend;

// ─── The worker ─────────────────────────────────────────────────────────────

let running: { outbox: Outbox; login: string; users: number } | undefined;

/** The outbox's worker runs while `work` does. Whoever needs it at the same time shares it. */
export async function withWorker<T>(work: () => Promise<T>): Promise<T> {
  const outbox = await openOutbox();
  if (running?.login !== gmailLogin()) {
    running = { outbox, login: gmailLogin(), users: 0 };
    outbox.start();
  }
  const mine = running;
  mine.users++;
  try {
    return await work();
  } finally {
    if (--mine.users === 0) {
      if (running === mine) running = undefined; // whoever comes next starts another one
      await mine.outbox.stop();
    }
  }
}

/** The next time the outbox looks for this email in the Sent folder, or null after the last one. */
function nextSentCheck({ unknownSince, sentCheck }: OutboxEmail): number | null {
  const since = unknownSince!.getTime();
  const last = sentCheck && sentCheck.at.getTime() >= since ? sentCheck : null;
  if (last?.result === 'error') return last.at.getTime() + 10 * MINUTE;
  return OUTBOX.sentChecks.map((ms) => since + ms).find((at) => !last || at > last.at.getTime()) ?? null;
}

/** You wanted this email again, and it hasn't been tried since. */
export const waitsForResend = ({ resendAskedAt, email }: OpenEmail): boolean => email.state === 'unknown' && resendAskedAt !== null && resendAskedAt >= email.unknownSince!;

/**
 * When the worker has something to do next, or null: not before you, a run or another computer does something.
 * Hands over the resends that can go out now.
 */
async function nextWork(): Promise<number | null> {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD || (await openEmails()).length === 0) return null;
  const now = Date.now();
  const closed = await whyNobody();
  /** When emails go out again: now or later. Null: nobody knows. */
  let sending = closed ? (closed.until?.getTime() ?? null) : now + (await untilTurnMs());
  if (sending === now && (await checkQueue()).blocked) sending = null;

  const times: Array<number | null> = [];
  for (const open of await openEmails()) {
    const { state, retryAt } = open.email;
    if (state === 'sending' || state === 'sent') times.push(now); // for its result, or to record it
    if (state === 'queued') times.push(sending);
    if (state === 'failed' && retryAt) times.push(sending && Math.max(sending, retryAt.getTime()));
    if (state === 'failed' && !retryAt && settledByItself(open.email)) times.push(now);
    if (state === 'unknown') times.push(nextSentCheck(open.email));
    if (waitsForResend(open)) times.push(sending === now ? await handOver(open) : sending);
  }
  const known = times.filter((time) => time !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

/**
 * Gives an email you wanted to resend to the outbox, which looks for it in Sent once more. Only when it can go out at
 * once: from the queue it couldn't be taken back. Returns when the worker is needed for it (null: not yet).
 */
async function handOver(open: OpenEmail): Promise<number | null> {
  if (await whyNot(open)) return null;
  try {
    // Noted first: whether the app dies in between or not, the outbox's state says the rest.
    await prisma.emailLog.updateMany({ where: { id: open.id, sentAt: null }, data: { resent: true } });
    await (await openOutbox()).resolve(open.outboxId, 'resend');
    await prisma.emailLog.updateMany({ where: { id: open.id, sentAt: null }, data: { resendAskedAt: null } });
    return Date.now();
  } catch (error) {
    if (!(error instanceof OutboxError)) throw error;
    // The last try could still be running, or the Sent folder couldn't be read.
    log.warn({ to: open.lead.email, reason: error.message }, "Couldn't resend an email yet");
    return Date.now() + OUTBOX.resendAgainMs;
  }
}

/**
 * Looks after the open emails while the server runs, on the computer that sends: those a crash left behind, the ones
 * to try again, and the ones to look for in the Sent folder.
 */
export async function tendOutbox(signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    let wait = MINUTE;
    try {
      let next = await nextWork();
      if (next !== null && next <= Date.now()) {
        await withWorker(async () => {
          do {
            await untilWoken(OUTBOX.tendMs, signal);
            next = await nextWork();
          } while (!signal.aborted && next !== null && next <= Date.now() + OUTBOX.tendMs);
          if (!signal.aborted) await untilWoken(2 * OUTBOX.pollMs, signal); // for what it still has to tell
        });
      }
      const now = new Date();
      const quiet = inSendWindow(now, sendWindow()) ? OUTBOX.lookMs : nextSendWindow(now, sendWindow()).getTime() - now.getTime();
      wait = Math.min(quiet, next === null ? quiet : Math.max(0, next - now.getTime()));
    } catch (error) {
      log.warn({ reason: errorMessage(error) }, "Couldn't look after the open emails");
    }
    await untilWoken(wait, signal);
  }
}

// ─── One email's result ─────────────────────────────────────────────────────

export type SendResult = { status: 'sent' } | { status: 'bounced' | 'skipped' | 'failed' | 'unknown'; reason: string };

/**
 * Lets a saved email go out and waits for its result. When nothing may go out any more (you paused, sending hours are
 * over) or the run is stopped, the email is taken back.
 */
export function sendSaved(saved: SavedEmail, signal?: AbortSignal): Promise<SendResult> {
  return withWorker(async () => {
    const started = Date.now();
    /** Since when nobody knows whether it went out, and since when the database doesn't answer. */
    let unknown: number | null = null;
    let trouble: number | null = null;
    for (;;) {
      const stopped = signal?.aborted ?? false;
      try {
        const result = await resultOf(saved, stopped);
        if (result?.status !== 'unknown') unknown = null;
        else unknown ??= Date.now();
        // The Sent folder is looked at in the meantime, and may tell.
        if (result && (unknown === null || stopped || Date.now() - unknown >= OUTBOX.patienceMs)) return result;
        trouble = null;
      } catch (error) {
        trouble ??= Date.now();
        if (stopped || Date.now() - trouble >= OUTBOX.patienceMs) throw error;
      }
      await sleep(Date.now() - started < OUTBOX.patienceMs ? OUTBOX.pollMs / 4 : OUTBOX.tendMs, stopped ? undefined : signal).catch(() => undefined);
    }
  });
}

/** What became of the email so far, or null while it waits or is being sent. */
async function resultOf(saved: SavedEmail, stopped: boolean): Promise<SendResult | null> {
  const email = await (await openOutbox()).get(saved.outboxId);
  const row = await prisma.emailLog.findUnique({ where: { id: saved.id }, select: { sentAt: true } });
  if (row?.sentAt) return { status: 'sent' };
  switch (email?.state) {
    case 'queued': {
      const reason = stopped ? 'the run was stopped' : await whyStopped();
      return reason && (await takeBack(saved, reason)) ? { status: 'skipped', reason } : null;
    }
    case 'cancelled':
      return { status: 'skipped', reason: takenBack.get(saved.id) ?? 'something changed while it waited' };
    case 'unknown':
      return { status: 'unknown', reason: whyFailed(email) };
    case 'failed':
      if (email.retryAt) return { status: 'failed', reason: `${whyFailed(email)}. It is tried again by itself` };
      if (settledByItself(email) === null) return { status: 'failed', reason: whyFailed(email) };
      return row ? null : { status: 'bounced', reason: whyFailed(email) };
    case undefined:
      return { status: 'failed', reason: 'it is missing from the outbox' };
    default:
      return null; // being sent, or about to be recorded
  }
}
