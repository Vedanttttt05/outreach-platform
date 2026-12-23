import { env, requireMailConfig } from '../config/env.js';
import { BOUNCE_GUARD, WARMUP_DAILY_LIMITS } from '../config/sending.js';
import { prisma, type EmailSource, type EmailType, type Lead, type LeadStatus, type Prisma } from '../db/client.js';
import { randomDelayMs, sleep } from '../utils/delay.js';
import { mailDeliverability } from '../utils/dns.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { addDays, describeSendWindow, formatLocal, inSendWindow, nextSendWindow, startOfDay, type SendWindow } from '../utils/time.js';
import { sendingPaused } from './appSettings.js';
import { recordReply } from './conversations.js';
import { composeEmail, EMAIL_COMPANY_SELECT, resumeAttachment, sendingSetupIssues } from './composer.js';
import { isFreeEmail } from './emailExtractor.js';
import { isProduct } from './companyType.js';
import { AWAITING_REPLY, checkInbox, type InboxSummary } from './inbox.js';
import { MailboxChecker } from './mailboxCheck.js';
import {
  createDryRunMailer,
  createGmailMailer,
  MailAccountError,
  newMessageId,
  RecipientRejectedError,
  type Mailer,
  type OutgoingEmail,
} from './mailer.js';
import { rankByCompany, RANKED_LEAD_SELECT } from './priority.js';
import { MAILBOX_NOT_GONE } from './rescore.js';
import type { TemplateName } from './template.js';
import { rightTypeLeadWhere, typeHold, typeHoldNow, TYPE_HOLD_REASONS, whoToEmail, type TypeHold, type TypeHoldFacts, type WhoToEmail } from './whoToEmail.js';

const log = createLogger('outreach');

/** We're talking to the company through one of its contacts: the others wait (one conversation per company). */
export const IN_TOUCH: readonly LeadStatus[] = [...AWAITING_REPLY, 'REPLIED', 'UNSUBSCRIBED'];

const STEPS: Record<EmailType, { template: TemplateName; status: LeadStatus }> = {
  INITIAL: { template: 'initial', status: 'SENT' },
  FOLLOWUP_1: { template: 'followup1', status: 'FOLLOWUP_1' },
  FOLLOWUP_2: { template: 'followup2', status: 'FOLLOWUP_2' },
};

/** After this many failures in a row (network, Gmail hiccups) a run stops instead of burning through the queue. */
const MAX_CONSECUTIVE_FAILURES = 3;

export const OUTREACH_LEAD_INCLUDE = {
  company: { select: { id: true, score: true, pickedAt: true, ...EMAIL_COMPANY_SELECT } },
  emailLogs: { select: { type: true, messageId: true, subject: true, sentAt: true }, orderBy: { sentAt: 'asc' } },
} satisfies Prisma.LeadInclude;

export type OutreachLead = Prisma.LeadGetPayload<{ include: typeof OUTREACH_LEAD_INCLUDE }>;

// ─── Schedule ───────────────────────────────────────────────────────────────

/** When the lead's next follow-up is due, or null when its sequence is over. */
export function nextFollowupAt(lead: Pick<Lead, 'status' | 'lastContactedAt'>): Date | null {
  if (!lead.lastContactedAt) return null;
  if (lead.status === 'SENT') return addDays(lead.lastContactedAt, env.FOLLOWUP_1_DAYS);
  if (lead.status === 'FOLLOWUP_1') return addDays(lead.lastContactedAt, env.FOLLOWUP_2_DAYS);
  return null;
}

/** The follow-up a lead is due for at `now`, if any. */
export function followupDue(lead: Pick<Lead, 'status' | 'lastContactedAt'>, now = new Date()): EmailType | null {
  const due = nextFollowupAt(lead);
  if (!due || due > now) return null;
  return lead.status === 'SENT' ? 'FOLLOWUP_1' : 'FOLLOWUP_2';
}

// ─── Companies you added ────────────────────────────────────────────────────

/** Leads at companies you added yourself: their emails count toward PICKS_DAILY_LIMIT, not DAILY_LIMIT. */
const AT_YOUR_COMPANIES = { company: { pickedAt: { not: null } } } satisfies Prisma.LeadWhereInput;

type WithCompany = { company: { pickedAt: Date | null } | null };
const addedByYou = (lead: WithCompany): boolean => Boolean(lead.company?.pickedAt);

/** Addresses made up from a name or a common pattern, not read anywhere: only their mail server can vouch for them. */
const GUESSED_SOURCES: EmailSource[] = ['PATTERN_GUESS', 'NAME_PATTERN'];

/**
 * You typed the address in, or it's one the app found (not guessed) at a company you added and approved
 * yourself. Either way you know where it's from; the bounces came from guesses at companies found in bulk.
 */
export const chosenByYou = (lead: Pick<Lead, 'emailSource'> & WithCompany): boolean =>
  lead.emailSource === 'MANUAL' || (addedByYou(lead) && !GUESSED_SOURCES.includes(lead.emailSource));

// ─── Limits ─────────────────────────────────────────────────────────────────

/** Whose emails: those to companies you added, or to the ones found for you. Each has its own daily limit. */
type Lane = 'yours' | 'found';
const laneOf = (lead: WithCompany): Lane => (addedByYou(lead) ? 'yours' : 'found');

/** Emails sent today (first emails and follow-ups) in this lane, in TIMEZONE. */
export function sentToday(lane: Lane, now = new Date()): Promise<number> {
  const yours: Prisma.EmailLogWhereInput = { lead: AT_YOUR_COMPANIES };
  return prisma.emailLog.count({ where: { sentAt: { gte: startOfDay(now, env.TIMEZONE) }, ...(lane === 'yours' ? yours : { NOT: yours }) } });
}

export interface DailyLimit {
  limit: number;
  /** What the warm-up allows and until when, while it holds the limit below DAILY_LIMIT. */
  warmup: string | null;
}

const DAY_MS = 86_400_000;
const shortDate = (date: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, day: 'numeric', month: 'short' }).format(date);

/**
 * Emails allowed on `now`'s day. With SEND_WARMUP, the first weeks of real sending allow fewer than
 * DAILY_LIMIT (WARMUP_DAILY_LIMITS), counted from the first email sent: a new sender that starts
 * at full volume looks like spam to Gmail.
 */
export function dailyLimitFor(
  firstSentAt: Date | null,
  now = new Date(),
  { dailyLimit = env.DAILY_LIMIT, warmup = env.SEND_WARMUP }: { dailyLimit?: number; warmup?: boolean } = {},
): DailyLimit {
  if (!warmup) return { limit: dailyLimit, warmup: null };
  const week = firstSentAt ? Math.floor((now.getTime() - firstSentAt.getTime()) / (7 * DAY_MS)) : 0;
  const cap = WARMUP_DAILY_LIMITS[week];
  if (cap === undefined || cap >= dailyLimit) return { limit: dailyLimit, warmup: null };
  const steps = WARMUP_DAILY_LIMITS.filter((limit) => limit < dailyLimit).join(', then ');
  return {
    limit: cap,
    warmup: firstSentAt
      ? `Warm-up: ${cap} emails a day in week ${week + 1} of sending; DAILY_LIMIT=${dailyLimit} from ${shortDate(new Date(firstSentAt.getTime() + WARMUP_DAILY_LIMITS.length * 7 * DAY_MS))}.`
      : `Warm-up: the first weeks of sending allow ${steps} emails a day, then DAILY_LIMIT=${dailyLimit}.`,
  };
}

/** Today's limit, warm-up included. */
export async function todaysLimit(now = new Date()): Promise<DailyLimit> {
  const first = await prisma.emailLog.findFirst({ orderBy: { sentAt: 'asc' }, select: { sentAt: true } });
  return dailyLimitFor(first?.sentAt ?? null, now);
}

export interface BounceState {
  /** Why nothing goes out: even confirmed mailboxes bounce too often. Null: sending may go on. */
  problem: string | null;
  /** Too many bounces overall, but confirmed mailboxes are fine: only they get first emails for now. */
  note: string | null;
}

const NO_BOUNCE_PROBLEM: BounceState = { problem: null, note: null };

/** BOUNCE_GUARD: at least `minBounces` bounces, and more than `maxRate` of the emails sent. */
export const tooManyBounces = ({ sent, bounced }: { sent: number; bounced: number }): boolean =>
  bounced >= BOUNCE_GUARD.minBounces && bounced / Math.max(sent, 1) > BOUNCE_GUARD.maxRate;

/**
 * BOUNCE_GUARD over the first emails of the last days. Unconfirmed mailboxes bounce far more often than
 * confirmed ones, so a high rate first narrows sending to confirmed mailboxes; it pauses only when those
 * bounce too often as well.
 */
export async function bounceState(now = new Date()): Promise<BounceState> {
  const since = addDays(now, -BOUNCE_GUARD.days);
  const count = async (extra: Prisma.LeadWhereInput) => {
    const where: Prisma.LeadWhereInput = { ...extra, emailLogs: { some: { type: 'INITIAL', sentAt: { gte: since } } } };
    const [sent, bounced] = await Promise.all([prisma.lead.count({ where }), prisma.lead.count({ where: { ...where, status: 'BOUNCED' } })]);
    return { sent, bounced };
  };
  const all = await count({});
  if (!tooManyBounces(all)) return NO_BOUNCE_PROBLEM;
  const rate = `over ${Math.round(BOUNCE_GUARD.maxRate * 100)}%`;
  const confirmed = await count({ mailboxCheck: 'valid' });
  if (tooManyBounces(confirmed)) {
    return {
      problem:
        `${confirmed.bounced} of the ${confirmed.sent} first emails of the last ${BOUNCE_GUARD.days} days to mailboxes their server had ` +
        `confirmed bounced (${rate}). Sending is paused to protect your Gmail account: look at the bounced addresses on the Outreach page before sending more.`,
      note: null,
    };
  }
  return {
    problem: null,
    note:
      `${all.bounced} of the ${all.sent} first emails of the last ${BOUNCE_GUARD.days} days bounced (${rate}), so to protect your Gmail ` +
      'account, first emails only go to mailboxes their mail server confirmed until that drops.',
  };
}

// ─── Queues ─────────────────────────────────────────────────────────────────

/** Leads whose next follow-up is due, the longest-waiting first. */
export async function dueFollowups(now = new Date()): Promise<OutreachLead[]> {
  return prisma.lead.findMany({
    where: {
      OR: [
        { status: 'SENT', lastContactedAt: { lte: addDays(now, -env.FOLLOWUP_1_DAYS) } },
        { status: 'FOLLOWUP_1', lastContactedAt: { lte: addDays(now, -env.FOLLOWUP_2_DAYS) } },
      ],
    },
    orderBy: { lastContactedAt: 'asc' },
    include: OUTREACH_LEAD_INCLUDE,
  });
}

/**
 * They answered some other way (a call, LinkedIn): end the company's sequence. Every contact there we're
 * writing to stops getting follow-ups, and as the company is now in touch, no other contact gets a first
 * email. Returns how many sequences ended.
 */
export async function markReplied(leadId: number): Promise<number> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) throw new UserError(`Lead #${leadId} not found`);
  if (!AWAITING_REPLY.includes(lead.status)) throw new UserError(`${lead.email} isn't waiting for a reply (status ${lead.status}).`);
  if (lead.companyId !== null) await recordReply(lead.companyId, new Date(), 'other');
  const { count } = await prisma.lead.updateMany({
    where: { ...(lead.companyId === null ? { id: lead.id } : { companyId: lead.companyId }), status: { in: [...AWAITING_REPLY] } },
    data: { status: 'REPLIED' },
  });
  return count;
}

export interface InitialQueue {
  queue: OutreachLead[];
  /** Approved contacts held back, for any reason. */
  waiting: number;
  /** Of those, the ones whose mail server didn't confirm the mailbox... */
  unconfirmed: number;
  /** ...and the ones whose company "Who to email" leaves out (the rest: a conversation is going). */
  wrongType: number;
}

/** The approved leads that may get a first email (mayGetFirstEmail and chosenByYou, for the database). */
const mayGetFirstEmailWhere = (confirmedOnly: boolean): Prisma.LeadWhereInput =>
  confirmedOnly
    ? {
        OR: [
          { mailboxCheck: 'valid' },
          { AND: [MAILBOX_NOT_GONE, { OR: [{ emailSource: 'MANUAL' }, { ...AT_YOUR_COMPANIES, emailSource: { notIn: GUESSED_SOURCES } }] }] },
        ],
      }
    : MAILBOX_NOT_GONE;

/** First emails go only to confirmed mailboxes: SEND_UNCONFIRMED is off, or too many bounced lately. */
const confirmedOnlyNow = (bounces: BounceState) => !env.SEND_UNCONFIRMED || bounces.note !== null;
export const firstEmailsConfirmedOnly = async (): Promise<boolean> => !env.SEND_UNCONFIRMED || confirmedOnlyNow(await bounceState());

/** Companies we're already talking to, by email or on LinkedIn. */
export const COMPANY_IN_TOUCH = {
  OR: [{ leads: { some: { status: { in: [...IN_TOUCH] } } } }, { conversation: { isNot: null } }],
} satisfies Prisma.CompanyWhereInput;

/**
 * Contacts who would get a first email once approved: a mailbox we may write to, at a company not in touch yet
 * that "Who to email" doesn't leave out.
 */
export const sendableWhere = (confirmedOnly: boolean, who: WhoToEmail): Prisma.LeadWhereInput => ({
  AND: [mayGetFirstEmailWhere(confirmedOnly), { OR: [{ companyId: null }, { company: { NOT: COMPANY_IN_TOUCH } }] }, rightTypeLeadWhere(who)],
});

/**
 * Why a contact gets no first email for now: a conversation is going with the company, the mail server says the
 * mailbox doesn't exist, "Who to email" leaves the company out, the server wouldn't confirm the mailbox, or it
 * hasn't been asked yet.
 */
export type Hold = 'in_touch' | 'gone' | TypeHold | 'unconfirmed' | 'unchecked';

export function holdFor(
  lead: TypeHoldFacts & { mailboxCheck?: string | null },
  { inTouch, confirmedOnly, who = 'everyone' }: { inTouch: boolean; confirmedOnly: boolean; who?: WhoToEmail },
): Hold | null {
  if (inTouch) return 'in_touch';
  const check = lead.mailboxCheck ?? null;
  if (check === 'invalid') return 'gone';
  const wrongType = typeHold(lead, who);
  if (wrongType) return wrongType;
  const chosen = chosenByYou({ emailSource: lead.emailSource, company: lead.company && { pickedAt: lead.company.pickedAt ?? null } });
  if (mayGetFirstEmail(check, confirmedOnly, chosen)) return null;
  return check === null ? 'unchecked' : 'unconfirmed';
}

/** Which of these companies we're already talking to. */
export async function companiesInTouch(ids: ReadonlyArray<number | null>): Promise<Set<number>> {
  const companyIds = [...new Set(ids.filter((id): id is number => id !== null))];
  const rows = await prisma.company.findMany({ where: { id: { in: companyIds }, ...COMPANY_IN_TOUCH }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

/**
 * Approved leads to email, one per company: the best contact of each company we aren't already
 * talking to, best company first (services/priority.ts). With `confirmedOnly`, only contacts whose mail
 * server confirmed the mailbox, or whose address you chose yourself. Companies that "Who to email" leaves out
 * stay approved and wait.
 */
export async function initialQueue(confirmedOnly: boolean): Promise<InitialQueue> {
  const [approved, reachable, who] = await Promise.all([
    prisma.lead.count({ where: { status: 'READY' } }),
    prisma.lead.findMany({ where: { status: 'READY', ...mayGetFirstEmailWhere(confirmedOnly) }, select: RANKED_LEAD_SELECT }),
    whoToEmail(),
  ]);
  const ready = reachable.filter((lead) => typeHold(lead, who) === null);
  const inTouch = await companiesInTouch(ready.map((lead) => lead.companyId));
  const picked = rankByCompany(ready)
    .map((group) => group.best)
    .filter((lead) => lead.companyId === null || !inTouch.has(lead.companyId));
  const leads = new Map(
    (await prisma.lead.findMany({ where: { id: { in: picked.map((l) => l.id) } }, include: OUTREACH_LEAD_INCLUDE })).map((l) => [l.id, l]),
  );
  const queue = picked.map((l) => leads.get(l.id)).filter((lead): lead is OutreachLead => lead !== undefined);
  return { queue, waiting: approved - queue.length, unconfirmed: approved - reachable.length, wrongType: reachable.length - ready.length };
}

/**
 * The emails of a run, in order: those to companies you added first (up to what PICKS_DAILY_LIMIT leaves
 * today), then the others (up to what DAILY_LIMIT leaves). In each, due follow-ups come before first
 * emails. `limit` caps the whole run.
 */
export function planEmails<T extends Pick<Lead, 'status' | 'lastContactedAt'> & WithCompany>(
  due: readonly T[],
  queue: readonly T[],
  left: Readonly<Record<Lane, number>>,
  limit?: number,
): Array<[T, EmailType]> {
  const emails = [
    ...due.map((lead): [T, EmailType] => [lead, followupDue(lead) ?? 'FOLLOWUP_1']),
    ...queue.map((lead): [T, EmailType] => [lead, 'INITIAL']),
  ];
  const inLane = (lane: Lane) => emails.filter(([lead]) => laneOf(lead) === lane).slice(0, left[lane]);
  return [...inLane('yours'), ...inLane('found')].slice(0, limit);
}

// ─── Sending one email ──────────────────────────────────────────────────────

export type SendOutcome =
  | { status: 'sent'; lead: OutreachLead; type: EmailType; subject: string }
  | { status: 'bounced'; lead: OutreachLead; type: EmailType; reason: string }
  | { status: 'skipped'; lead: OutreachLead; type: EmailType; reason: string }
  | { status: 'failed'; lead: OutreachLead; type: EmailType; reason: string };

/** Subject, threading and attachment of the email of this step. */
export function buildEmail(lead: OutreachLead, type: EmailType, rendered: { subject: string | null; text: string; html: string }, messageId: string): OutgoingEmail {
  const initial = lead.emailLogs.find((l) => l.type === 'INITIAL');
  const subject = type === 'INITIAL' ? (rendered.subject ?? '') : `Re: ${initial?.subject ?? lead.subject ?? ''}`.trim();
  return {
    to: { email: lead.email, name: lead.name },
    subject,
    text: rendered.text,
    html: rendered.html,
    messageId,
    // Follow-ups answer the last email and reference the whole thread, so they stay in one conversation.
    inReplyTo: type === 'INITIAL' ? null : (lead.lastMessageId ?? initial?.messageId ?? null),
    references: type === 'INITIAL' ? [] : lead.emailLogs.map((l) => l.messageId),
    attachment: type === 'INITIAL' ? resumeAttachment(lead.company) : null,
  };
}

async function markBounced(leadId: number, reason: string): Promise<void> {
  await prisma.$transaction([
    prisma.lead.update({ where: { id: leadId }, data: { status: 'BOUNCED' } }),
    prisma.inboxEvent.create({
      data: {
        leadId,
        type: 'BOUNCE',
        messageId: `<not-sent-${leadId}-${Date.now()}@cold-email>`,
        fromEmail: 'before sending',
        snippet: reason.slice(0, 500),
        receivedAt: new Date(),
      },
    }),
  ]);
}

/** A mailbox confirmed this recently isn't asked about again before its first email. */
const MAILBOX_CHECK_FRESH_DAYS = 14;

/**
 * A first email may go to this contact: its mail server confirmed the mailbox, or unconfirmed ones are
 * allowed, or you chose the address yourself. "invalid" never is (sendStep records it as bounced instead).
 */
export const mayGetFirstEmail = (mailboxCheck: string | null, confirmedOnly: boolean, chosen = false): boolean =>
  confirmedOnly && !chosen ? mailboxCheck === 'valid' : mailboxCheck !== 'invalid';

/**
 * Why this contact's first email would bounce (its mail server says the mailbox doesn't exist), or null.
 * Asks the server unless it answered recently, and remembers the answer on `lead` too.
 */
async function mailboxGone(lead: OutreachLead): Promise<string | null> {
  const gone = `${lead.email} doesn't exist, according to its mail server`;
  if (lead.mailboxCheck === 'invalid') return gone;
  const answered = lead.mailboxCheck === 'valid' || lead.mailboxCheck === 'catch_all';
  if (answered && lead.mailboxCheckedAt && lead.mailboxCheckedAt > addDays(new Date(), -MAILBOX_CHECK_FRESH_DAYS)) return null;
  const check = await new MailboxChecker().check(lead.email);
  // No answer this time (port 25 blocked on this network, the provider refusing): not a reason to forget
  // what the server said before.
  if (check.status === 'unknown' && answered) return null;
  const now = new Date();
  await prisma.lead.update({ where: { id: lead.id }, data: { mailboxCheck: check.status, mailboxCheckedAt: now } });
  lead.mailboxCheck = check.status;
  lead.mailboxCheckedAt = now;
  return check.status === 'invalid' ? `${gone} (${check.detail})` : null;
}

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === 'P2002';

/**
 * Sends one step of a lead's sequence. The EmailLog row is written before the email goes out (and
 * removed if sending fails), so a crash can't lead to the same email twice. Dry runs change nothing.
 * With `confirmedOnly`, a first email whose mailbox its server no longer confirms waits (stays READY), as does
 * one to a company that "Who to email" leaves out by now.
 */
export async function sendStep(
  lead: OutreachLead,
  type: EmailType,
  mailer: Mailer,
  fromAddress: string,
  confirmedOnly = false,
): Promise<SendOutcome> {
  const step = STEPS[type];
  const wrongType = type === 'INITIAL' ? await typeHoldNow(lead.id) : null;
  if (wrongType) return { status: 'skipped', lead, type, reason: `${TYPE_HOLD_REASONS[wrongType]} (it stays approved)` };

  let rendered;
  try {
    rendered = await composeEmail(step.template, { lead, company: lead.company });
  } catch (error) {
    return { status: 'failed', lead, type, reason: errorMessage(error) };
  }

  const domain = lead.email.slice(lead.email.indexOf('@') + 1);
  if (!isFreeEmail(lead.email) && (await mailDeliverability(domain)) === 'no') {
    const reason = `${domain} can't receive email (the domain has no mail server or doesn't exist)`;
    if (!mailer.dryRun) await markBounced(lead.id, reason);
    return { status: 'bounced', lead, type, reason };
  }

  // A first email to a mailbox that doesn't exist is a bounce, and bounces get the account flagged: ask the
  // mail server first. The company's next contact gets the email instead.
  if (type === 'INITIAL' && !mailer.dryRun) {
    const gone = env.MAILBOX_CHECKS ? await mailboxGone(lead) : null;
    if (gone) {
      await markBounced(lead.id, gone);
      return { status: 'bounced', lead, type, reason: gone };
    }
    if (!mayGetFirstEmail(lead.mailboxCheck, confirmedOnly, chosenByYou(lead))) {
      return { status: 'skipped', lead, type, reason: `its mail server didn't confirm ${lead.email}; it stays approved until it does` };
    }
  }

  const email = buildEmail(lead, type, rendered, newMessageId(fromAddress));
  if (mailer.dryRun) {
    await mailer.send(email);
    return { status: 'sent', lead, type, subject: email.subject };
  }

  let logId: number;
  try {
    logId = (await prisma.emailLog.create({ data: { leadId: lead.id, type, subject: email.subject, body: email.text, messageId: email.messageId } })).id;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return { status: 'skipped', lead, type, reason: `the ${type === 'INITIAL' ? 'first email' : type.toLowerCase().replace('_', ' ')} was already sent` };
  }

  try {
    await mailer.send(email);
  } catch (error) {
    await prisma.emailLog.delete({ where: { id: logId } });
    if (error instanceof RecipientRejectedError) {
      await markBounced(lead.id, error.message);
      return { status: 'bounced', lead, type, reason: error.message };
    }
    throw error;
  }

  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      status: step.status,
      lastMessageId: email.messageId,
      lastContactedAt: new Date(),
      ...(type === 'INITIAL' ? { messageId: email.messageId, subject: email.subject } : {}),
    },
  });
  return { status: 'sent', lead, type, subject: email.subject };
}

// ─── A sending run ──────────────────────────────────────────────────────────

export interface OutreachOptions {
  /** At most this many emails this run (the daily limit applies anyway). */
  limit?: number;
  /** Send due follow-ups (default true). */
  followups?: boolean;
  /** Send first emails to approved leads (default true). */
  initial?: boolean;
  /** Write to logs/dry-run.log instead of sending (default DRY_RUN from .env). */
  dryRun?: boolean;
  /** Send even though many recent emails bounced. */
  ignoreBounceRate?: boolean;
  /** Send outside SEND_HOURS / on a weekend. */
  ignoreSendWindow?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: OutreachEvent) => void;
}

/** SEND_HOURS and SEND_WEEKENDS from .env, in TIMEZONE. */
export const sendWindow = (): SendWindow => ({ ...env.SEND_HOURS, weekends: env.SEND_WEEKENDS, timeZone: env.TIMEZONE });

/** Why real emails can't go out right now, or null inside the window. */
export function outsideSendWindow(now = new Date(), window = sendWindow()): string | null {
  if (inSendWindow(now, window)) return null;
  return `Real emails go out ${describeSendWindow(window)} (SEND_HOURS, SEND_WEEKENDS); the next window opens ${formatLocal(nextSendWindow(now, window), window.timeZone)}.`;
}

export type OutreachEvent =
  | { type: 'inbox'; summary: InboxSummary }
  | { type: 'inbox-failed'; reason: string }
  | { type: 'plan'; dryRun: boolean; followups: number; initial: number; waiting: number; unconfirmed: number; wrongType: number; leftToday: number; total: number }
  | { type: 'email'; done: number; total: number; outcome: SendOutcome }
  | { type: 'waiting'; ms: number }
  | { type: 'stopped'; reason: string };

export interface OutreachSummary {
  dryRun: boolean;
  sent: number;
  followupsSent: number;
  bounced: number;
  failed: number;
  skipped: number;
  /** Approved contacts held back: a conversation is going with their company, their mailbox isn't confirmed, or "Who to email" leaves them out. */
  waiting: number;
  /** Sent today to the companies found for you, of DAILY_LIMIT. */
  sentToday: number;
  dailyLimit: number;
  /** Sent today to companies you added, of PICKS_DAILY_LIMIT. */
  picksSentToday: number;
  picksDailyLimit: number;
  inbox: InboxSummary | null;
  stoppedBecause: string | null;
  durationSec: number;
}

/**
 * The daily routine: check the inbox (replies and bounces stop sequences), send due follow-ups, then
 * first emails to approved leads, with a random pause between emails. Companies you added go first, within
 * PICKS_DAILY_LIMIT; the others share DAILY_LIMIT.
 */
export async function runOutreach(options: OutreachOptions = {}): Promise<OutreachSummary> {
  const started = Date.now();
  const dryRun = options.dryRun ?? env.DRY_RUN;
  const emit = options.onProgress ?? (() => undefined);
  const summary: OutreachSummary = {
    dryRun,
    sent: 0,
    followupsSent: 0,
    bounced: 0,
    failed: 0,
    skipped: 0,
    waiting: 0,
    sentToday: 0,
    dailyLimit: env.DAILY_LIMIT,
    picksSentToday: 0,
    picksDailyLimit: env.PICKS_DAILY_LIMIT,
    inbox: null,
    stoppedBecause: null,
    durationSec: 0,
  };
  const stop = (reason: string) => {
    summary.stoppedBecause = reason;
    emit({ type: 'stopped', reason });
    log.warn(reason);
  };
  const finish = async () => {
    [summary.sentToday, summary.picksSentToday] = await Promise.all([sentToday('found'), sentToday('yours')]);
    summary.durationSec = Math.round((Date.now() - started) / 1000);
    return summary;
  };

  if (!dryRun) {
    const issues = await sendingSetupIssues();
    if (issues.length > 0) throw new UserError(`Fix these before sending for real (or stay in dry run):\n  - ${issues.join('\n  - ')}`);
  }

  // Replies and bounces first: nobody who answered gets a follow-up. Without that check, no follow-ups.
  let inboxChecked = false;
  if (!dryRun) {
    try {
      summary.inbox = await checkInbox({ signal: options.signal });
      inboxChecked = true;
      emit({ type: 'inbox', summary: summary.inbox });
    } catch (error) {
      emit({ type: 'inbox-failed', reason: errorMessage(error) });
      log.warn(`Inbox check failed, so no follow-ups this run: ${errorMessage(error)}`);
    }
  }

  const bounces = options.ignoreBounceRate ? NO_BOUNCE_PROBLEM : await bounceState();
  if (bounces.problem && !dryRun) {
    stop(bounces.problem);
    return finish();
  }
  if (bounces.note) log.warn(bounces.note);
  const confirmedOnly = confirmedOnlyNow(bounces);

  // Emails that land at 3 a.m. or on a Sunday sit under the next morning's mail. Dry runs send nothing.
  const checkWindow = !dryRun && !options.ignoreSendWindow;
  const closed = checkWindow ? outsideSendWindow() : null;
  if (closed) {
    stop(`Nothing sent: ${closed}`);
    return finish();
  }

  const { limit: dailyLimit, warmup } = await todaysLimit();
  summary.dailyLimit = dailyLimit;
  const limits: Record<Lane, number> = { yours: env.PICKS_DAILY_LIMIT, found: dailyLimit };
  const limitReached: Record<Lane, string> = {
    yours: `Today's ${limits.yours} emails to companies you added are sent (PICKS_DAILY_LIMIT). The rest goes out tomorrow.`,
    found: `Today's limit is reached (${dailyLimit}${warmup ? ' during the warm-up' : ''}). The rest goes out tomorrow.`,
  };
  const leftIn = async (lane: Lane) => Math.max(0, limits[lane] - (await sentToday(lane)));
  const left: Record<Lane, number> = { yours: await leftIn('yours'), found: await leftIn('found') };
  const followups = options.followups !== false && (inboxChecked || dryRun) ? await dueFollowups() : [];
  const { queue, waiting, unconfirmed, wrongType }: InitialQueue =
    options.initial !== false ? await initialQueue(confirmedOnly) : { queue: [], waiting: 0, unconfirmed: 0, wrongType: 0 };
  summary.waiting = waiting;
  const plan = planEmails(followups, queue, left, options.limit);
  emit({ type: 'plan', dryRun, followups: followups.length, initial: queue.length, waiting, unconfirmed, wrongType, leftToday: left.yours + left.found, total: plan.length });
  // Limits that hold emails back today: said when the run ends.
  const held = new Set<Lane>((['yours', 'found'] as const).filter((lane) => left[lane] === 0 && [...followups, ...queue].some((lead) => laneOf(lead) === lane)));
  const stopForLimits = () => stop([...held].map((lane) => limitReached[lane]).join(' '));
  if (plan.length === 0) {
    if (left.yours + left.found === 0) held.add('found');
    if (held.size > 0) stopForLimits();
    return finish();
  }

  const config = dryRun ? null : requireMailConfig();
  const fromAddress = config?.user ?? env.GMAIL_USER ?? 'you@gmail.com';
  const mailer = config ? createGmailMailer(config) : createDryRunMailer(`${env.SENDER_NAME ?? 'You'} <${fromAddress}>`);
  let consecutiveFailures = 0;
  try {
    for (const [index, [lead, type]] of plan.entries()) {
      if (options.signal?.aborted) break;
      // Looked up before every email: a pause on any computer (they share the database) stops this run.
      if (!dryRun && (await sendingPaused())) {
        stop('Sending is paused on the Outreach page; the rest goes out after you resume.');
        break;
      }
      // Counted before every email: another computer sharing the database may have sent some.
      if (!dryRun && (await leftIn(laneOf(lead))) === 0) {
        held.add(laneOf(lead));
        continue;
      }
      const closedNow = checkWindow ? outsideSendWindow() : null;
      if (closedNow) {
        stop(`Sending hours are over; the rest goes out next time. ${closedNow}`);
        break;
      }
      let outcome: SendOutcome;
      try {
        outcome = await sendStep(lead, type, mailer, fromAddress, confirmedOnly);
      } catch (error) {
        if (error instanceof MailAccountError) {
          stop(error.message);
          break;
        }
        outcome = { status: 'failed', lead, type, reason: errorMessage(error) };
      }
      if (outcome.status === 'sent') {
        summary.sent++;
        if (type !== 'INITIAL') summary.followupsSent++;
      }
      if (outcome.status === 'bounced') summary.bounced++;
      if (outcome.status === 'skipped') summary.skipped++;
      if (outcome.status === 'failed') summary.failed++;
      consecutiveFailures = outcome.status === 'failed' ? consecutiveFailures + 1 : 0;
      emit({ type: 'email', done: index + 1, total: plan.length, outcome });
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        stop(`${consecutiveFailures} emails in a row failed (last: ${outcome.status === 'failed' ? outcome.reason : ''}). Stopping.`);
        break;
      }
      // A pause between real emails looks human and keeps Gmail happy; dry runs don't wait.
      if (!dryRun && outcome.status === 'sent' && index < plan.length - 1) {
        const ms = randomDelayMs(env.MIN_DELAY_SEC, env.MAX_DELAY_SEC);
        emit({ type: 'waiting', ms });
        try {
          await sleep(ms, options.signal);
        } catch {
          break; // cancelled while waiting
        }
      }
    }
  } finally {
    mailer.close();
  }
  if (held.size > 0 && !summary.stoppedBecause && !options.signal?.aborted) stopForLimits();
  return finish();
}

// ─── Status ─────────────────────────────────────────────────────────────────

const EXAMPLE_GMAIL_USER = 'you@gmail.com';

/** Everything the Outreach page shows above the lists. */
export async function outreachStatus() {
  const bounces = await bounceState();
  const confirmedOnly = confirmedOnlyNow(bounces);
  const [today, picksToday, limit, setupIssues, queue, followups, byStatus, conversations] = await Promise.all([
    sentToday('found'),
    sentToday('yours'),
    todaysLimit(),
    sendingSetupIssues(),
    initialQueue(confirmedOnly),
    dueFollowups(),
    prisma.lead.groupBy({ by: ['status'], _count: true, where: { status: { notIn: ['NEW', 'REJECTED'] } } }),
    prisma.conversation.count(),
  ]);
  return {
    conversations,
    dryRun: env.DRY_RUN,
    mailConfigured: Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD && env.GMAIL_USER !== EXAMPLE_GMAIL_USER),
    sender: env.GMAIL_USER ?? null,
    // Of the companies found for you: DAILY_LIMIT, warm-up included.
    dailyLimit: limit.limit,
    warmup: limit.warmup,
    sentToday: today,
    // Companies you added: their own daily limit, on top. readyToSend and followupsDue count them too.
    picks: {
      dailyLimit: env.PICKS_DAILY_LIMIT,
      sentToday: picksToday,
      readyToSend: queue.queue.filter(addedByYou).length,
      followupsDue: followups.filter(addedByYou).length,
    },
    delaySec: [env.MIN_DELAY_SEC, env.MAX_DELAY_SEC],
    sendWindow: { label: describeSendWindow(sendWindow()), closed: outsideSendWindow() },
    followupDays: [env.FOLLOWUP_1_DAYS, env.FOLLOWUP_2_DAYS],
    readyToSend: queue.queue.length,
    waiting: queue.waiting,
    // Approved, but their mail server didn't confirm the mailbox: no first email while confirmedOnly.
    unconfirmed: queue.unconfirmed,
    // Approved, but "Who to email" leaves their company out.
    wrongType: queue.wrongType,
    confirmedOnly,
    followupsDue: followups.length,
    counts: Object.fromEntries(byStatus.map((row) => [row.status, row._count])) as Partial<Record<LeadStatus, number>>,
    setupIssues,
    bounceProblem: bounces.problem,
    bounceNote: bounces.note,
  };
}

// ─── Results ────────────────────────────────────────────────────────────────

export interface ResultRow {
  label: string;
  /** Contacts who got a first email. */
  sent: number;
  replied: number;
  bounced: number;
}

export interface OutreachResults {
  sent: number;
  groups: Array<{ title: string; rows: ResultRow[] }>;
}

const scoreBand = (score: number) => (score >= 9 ? '9 or more' : score >= 7 ? '7–8' : score >= 5 ? '5–6' : 'Below 5');
const CONTACT_LABELS = { HIGH: 'Named person or founder', MEDIUM: 'HR or careers', LOW: 'Generic or guessed' } as const;
const LINE_LABELS: Record<string, string> = { OLLAMA: 'Written by Ollama', FALLBACK: 'Rule-based', MANUAL: 'Edited by you', CSV: 'Imported' };

/**
 * What gets replies: contacts who got a first email, and how many replied or bounced, by company score,
 * kind of contact, kind of company and who wrote the opening line. Shows where to aim the next emails.
 */
export async function outreachResults(): Promise<OutreachResults> {
  const leads = await prisma.lead.findMany({
    where: { emailLogs: { some: { type: 'INITIAL' } } },
    select: { status: true, confidence: true, lineSource: true, company: { select: { score: true, productCompany: true, productName: true, companyType: true } } },
  });
  const tally = (title: string, order: readonly string[], labelOf: (lead: (typeof leads)[number]) => string) => {
    const rows = new Map(order.map((label) => [label, { label, sent: 0, replied: 0, bounced: 0 }]));
    for (const lead of leads) {
      const label = labelOf(lead);
      const row = rows.get(label) ?? rows.set(label, { label, sent: 0, replied: 0, bounced: 0 }).get(label)!;
      row.sent++;
      if (lead.status === 'REPLIED') row.replied++;
      if (lead.status === 'BOUNCED') row.bounced++;
    }
    return { title, rows: [...rows.values()].filter((row) => row.sent > 0) };
  };
  return {
    sent: leads.length,
    groups: [
      tally('Company score', ['9 or more', '7–8', '5–6', 'Below 5'], (lead) => scoreBand(lead.company?.score ?? 0)),
      tally('Contact', Object.values(CONTACT_LABELS), (lead) => CONTACT_LABELS[lead.confidence]),
      tally('Company', ['Own product', 'Builds for clients'], (lead) => (lead.company && isProduct(lead.company) ? 'Own product' : 'Builds for clients')),
      tally('Opening line', Object.values(LINE_LABELS), (lead) => LINE_LABELS[lead.lineSource ?? ''] ?? 'None'),
    ],
  };
}

// ─── Test email ─────────────────────────────────────────────────────────────

/** Sends this lead's first email to yourself (GMAIL_USER), to see it as they would. Changes nothing. */
export async function sendTestEmail(leadId: number): Promise<{ to: string }> {
  const config = requireMailConfig();
  const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: OUTREACH_LEAD_INCLUDE });
  if (!lead) throw new UserError(`Lead #${leadId} not found`);
  const rendered = await composeEmail('initial', { lead, company: lead.company });
  const email = buildEmail(lead, 'INITIAL', rendered, newMessageId(config.user));
  const mailer = createGmailMailer(config);
  try {
    await mailer.send({
      ...email,
      to: { email: config.user, name: config.senderName },
      subject: `[Test] ${email.subject}`,
      text: `(Test: this is the email ${lead.email} would get.)\n\n${email.text}`,
      html: `<p style="color:#888">(Test: this is the email ${lead.email} would get.)</p>${email.html}`,
    });
  } finally {
    mailer.close();
  }
  return { to: config.user };
}
