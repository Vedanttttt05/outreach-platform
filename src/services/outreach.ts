import { env, requireMailConfig } from '../config/env.js';
import { prisma, type EmailType, type Lead, type LeadStatus, type Prisma } from '../db/client.js';
import { sleep } from '../utils/delay.js';
import { mailDeliverability } from '../utils/dns.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { addDays, describeSendWindow } from '../utils/time.js';
import { recordReply } from './conversations.js';
import { composeEmail, EMAIL_COMPANY_SELECT, recipientName, resumeAttachment, sendingSetupIssues } from './composer.js';
import { isFreeEmail } from './emailExtractor.js';
import { isProduct } from './companyType.js';
import { hasShutDown, NOT_SHUT_DOWN, SHUT_DOWN } from './closedCompany.js';
import { AWAITING_REPLY, checkInbox, type InboxSummary } from './inbox.js';
import { MailboxChecker } from './mailboxCheck.js';
import { createDryRunMailer, createGmailMailer, newMessageId, type Mailer, type OutgoingEmail } from './mailer.js';
import { cancelEmails, describePause, markBounced, outboxPause, saveEmail, wakeOutbox } from './outbox.js';
import { limitsToday, overriding, SENDS_ELSEWHERE, sendSaved, sendsHere, untilTurnMs, whyNobody, whyStopped } from './outboxWorker.js';
import { rankByCompany, RANKED_LEAD_SELECT, type RankedLead } from './priority.js';
import { MAILBOX_NOT_GONE } from './rescore.js';
import { heldForDomain, type SameDomain } from './sameDomain.js';
import {
  addedByYou, AT_YOUR_COMPANIES, bounceState, chosenByYou, companiesInTouch, COMPANY_IN_TOUCH, confirmedOnlyNow, firstEmailsConfirmedOnly, GUESSED_SOURCES, LANES, laneOf,
  mayGetFirstEmail, NO_BOUNCE_PROBLEM, NO_FOLLOWUPS_THERE, outsideSendWindow, sendWindow, sentToday, todaysLimit, WITH_OPEN_EMAIL, type Lane, type WithCompany,
} from './sendRules.js';
import type { TemplateName } from './template.js';
import { unsettledEmails } from './unsettled.js';
import { companyHoldNow, rightTypeLeadWhere, typeHold, whoToEmail, type TypeHold, type TypeHoldFacts, type WhoToEmail } from './whoToEmail.js';

const log = createLogger('outreach');

const TEMPLATES: Record<EmailType, TemplateName> = { INITIAL: 'initial', FOLLOWUP_1: 'followup1', FOLLOWUP_2: 'followup2' };

/** After this many failures in a row (network, Gmail hiccups) a run stops instead of burning through the queue. */
const MAX_CONSECUTIVE_FAILURES = 3;

export const OUTREACH_LEAD_INCLUDE = {
  company: { select: { id: true, score: true, pickedAt: true, ...EMAIL_COMPANY_SELECT } },
  // The emails they got: one that isn't settled is no part of the thread yet.
  emailLogs: { where: { sentAt: { not: null } }, select: { type: true, messageId: true, subject: true, sentAt: true }, orderBy: { sentAt: 'asc' } },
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

// ─── Queues ─────────────────────────────────────────────────────────────────

/** Leads whose next follow-up is due. Nobody at a company where someone answered, or that has shut down. */
const followupDueWhere = (now: Date): Prisma.LeadWhereInput => ({
  OR: [
    { status: 'SENT', lastContactedAt: { lte: addDays(now, -env.FOLLOWUP_1_DAYS) } },
    { status: 'FOLLOWUP_1', lastContactedAt: { lte: addDays(now, -env.FOLLOWUP_2_DAYS) } },
  ],
  AND: [{ NOT: WITH_OPEN_EMAIL }, { OR: [{ companyId: null }, { company: { NOT: [NO_FOLLOWUPS_THERE, SHUT_DOWN] } }] }],
});

/** The follow-ups to send now, the longest-waiting first, and how many more are due at companies "Who to email" leaves out. */
export async function followupQueue(now = new Date()): Promise<{ due: OutreachLead[]; held: number }> {
  const where = followupDueWhere(now);
  const [due, all] = await Promise.all([
    prisma.lead.findMany({ where: { AND: [where, rightTypeLeadWhere(await whoToEmail())] }, orderBy: { lastContactedAt: 'asc' }, include: OUTREACH_LEAD_INCLUDE }),
    prisma.lead.count({ where }),
  ]);
  return { due, held: Math.max(0, all - due.length) };
}

export const dueFollowups = async (now = new Date()): Promise<OutreachLead[]> => (await followupQueue(now)).due;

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
  const them = lead.companyId === null ? { id: lead.id } : { companyId: lead.companyId };
  const { count } = await prisma.lead.updateMany({ where: { ...them, status: { in: [...AWAITING_REPLY] } }, data: { status: 'REPLIED' } });
  await cancelEmails(them, 'they answered');
  return count;
}

export interface InitialQueue {
  queue: OutreachLead[];
  /** Approved contacts held back, for any reason. */
  waiting: number;
  /** Of those, the ones whose mail server didn't confirm the mailbox... */
  unconfirmed: number;
  /** ...the ones whose company has shut down... */
  closed: number;
  /** ...the ones whose company "Who to email" leaves out... */
  wrongType: number;
  /** ...and the ones at a company with the same email domain as another one that comes first (the rest: a conversation is going). */
  sameDomain: number;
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

/**
 * Contacts who would get a first email once approved: a mailbox we may write to, at a company not in touch yet
 * that hasn't shut down and that "Who to email" doesn't leave out.
 */
export const sendableWhere = (confirmedOnly: boolean, who: WhoToEmail): Prisma.LeadWhereInput => ({
  AND: [mayGetFirstEmailWhere(confirmedOnly), { OR: [{ companyId: null, NOT: WITH_OPEN_EMAIL }, { company: { NOT: COMPANY_IN_TOUCH } }] }, NOT_SHUT_DOWN, rightTypeLeadWhere(who)],
});

/**
 * Why a contact gets no first email for now: the company has shut down, a conversation is going with it, another one with
 * the same email domain comes first, the mail server says the mailbox doesn't exist, "Who to email" leaves the company
 * out, the server wouldn't confirm the mailbox, or it hasn't been asked yet.
 */
export type Hold = 'closed' | 'in_touch' | 'same_domain' | 'gone' | TypeHold | 'unconfirmed' | 'unchecked';

export function holdFor(
  lead: TypeHoldFacts & { mailboxCheck?: string | null },
  { inTouch, sameDomain = false, confirmedOnly, who = 'everyone' }: { inTouch: boolean; sameDomain?: boolean; confirmedOnly: boolean; who?: WhoToEmail },
): Hold | null {
  if (hasShutDown(lead.company)) return 'closed';
  if (inTouch) return 'in_touch';
  if (sameDomain) return 'same_domain';
  const check = lead.mailboxCheck ?? null;
  if (check === 'invalid') return 'gone';
  const wrongType = typeHold(lead, who);
  if (wrongType) return wrongType;
  const chosen = chosenByYou({ emailSource: lead.emailSource, company: lead.company && { pickedAt: lead.company.pickedAt ?? null } });
  if (mayGetFirstEmail(check, confirmedOnly, chosen)) return null;
  return check === null ? 'unchecked' : 'unconfirmed';
}

/**
 * Whom to email of the approved leads, one per company, and which companies wait because of another one with the same
 * email domain: also ones that aren't approved.
 */
async function pickFirstEmails(confirmedOnly: boolean) {
  const [approved, reachable, who] = await Promise.all([
    prisma.lead.count({ where: { status: 'READY' } }),
    prisma.lead.findMany({ where: { status: 'READY', AND: [mayGetFirstEmailWhere(confirmedOnly), { OR: [{ companyId: { not: null } }, { NOT: WITH_OPEN_EMAIL }] }] }, select: RANKED_LEAD_SELECT }),
    whoToEmail(),
  ]);
  const open = reachable.filter((lead) => !hasShutDown(lead.company));
  const ready = open.filter((lead) => typeHold(lead, who) === null);
  const inTouch = await companiesInTouch(ready.map((lead) => lead.companyId));
  const best = rankByCompany(ready)
    .map((group) => group.best)
    .filter((lead) => lead.companyId === null || !inTouch.has(lead.companyId));
  const held = await heldForDomain(best.flatMap((lead) => lead.companyId ?? []));
  const isHeld = ({ companyId }: RankedLead) => companyId !== null && held.has(companyId);
  return {
    approved,
    picked: best.filter((lead) => !isHeld(lead)),
    held,
    unconfirmed: approved - reachable.length,
    closed: reachable.length - open.length,
    wrongType: open.length - ready.length,
    sameDomain: ready.filter(isHeld).length,
  };
}

/**
 * Approved leads to email, one per company: the best contact of each company we aren't already
 * talking to, best company first (services/priority.ts). With `confirmedOnly`, only contacts whose mail
 * server confirmed the mailbox, or whose address you chose yourself. Companies that have shut down, that
 * "Who to email" leaves out, or that share their email domain with one that comes first, stay approved and wait.
 */
export async function initialQueue(confirmedOnly: boolean): Promise<InitialQueue> {
  const { approved, picked, held: _held, ...waits } = await pickFirstEmails(confirmedOnly);
  const leads = new Map(
    (await prisma.lead.findMany({ where: { id: { in: picked.map((l) => l.id) } }, include: OUTREACH_LEAD_INCLUDE })).map((l) => [l.id, l]),
  );
  const queue = picked.map((l) => leads.get(l.id)).filter((lead): lead is OutreachLead => lead !== undefined);
  return { queue, waiting: approved - queue.length, ...waits };
}

export interface FirstEmailRules {
  confirmedOnly: boolean;
  who: WhoToEmail;
  /** The companies that wait because of another one with the same email domain, and which one. */
  held: ReadonlyMap<number, SameDomain>;
  /** The contacts at all other companies. */
  notHeld: Prisma.LeadWhereInput;
  /** Contacts who would get a first email once approved. */
  sendable: Prisma.LeadWhereInput;
}

/** Who may get a first email as things are now, for the lists, the counts and approving. */
export async function firstEmailRules(): Promise<FirstEmailRules> {
  const [confirmedOnly, who] = await Promise.all([firstEmailsConfirmedOnly(), whoToEmail()]);
  const { held } = await pickFirstEmails(confirmedOnly);
  const notHeld: Prisma.LeadWhereInput = { OR: [{ companyId: null }, { companyId: { notIn: [...held.keys()] } }] };
  return { confirmedOnly, who, held, notHeld, sendable: { AND: [sendableWhere(confirmedOnly, who), notHeld] } };
}

/**
 * The emails of a run, in order: first emails to companies you added, then a follow-up and a first email by turns, so
 * that a run cut short got to both. Each kind up to what its own limit leaves today, and the last two up to
 * `together` (the warm-up). `limit` caps the whole run.
 */
export function planEmails<T extends Pick<Lead, 'status' | 'lastContactedAt'> & WithCompany>(
  due: readonly T[],
  queue: readonly T[],
  { left, together = Infinity }: { left: Readonly<Record<Lane, number>>; together?: number },
  limit?: number,
): Array<[T, EmailType]> {
  const yoursFirst = [...due.filter(addedByYou), ...due.filter((lead) => !addedByYou(lead))];
  const followups = yoursFirst.slice(0, left.followups).map((lead): [T, EmailType] => [lead, followupDue(lead) ?? 'FOLLOWUP_1']);
  const first = (lane: Lane) => queue.filter((lead) => laneOf('INITIAL', lead) === lane).slice(0, left[lane]).map((lead): [T, EmailType] => [lead, 'INITIAL']);
  const found = first('found');
  const byTurns = Array.from({ length: Math.max(followups.length, found.length) }, (_, i) => [followups[i], found[i]].filter((email) => email !== undefined)).flat();
  return [...first('yours'), ...byTurns.slice(0, together)].slice(0, limit);
}

// ─── Sending one email ──────────────────────────────────────────────────────

export type SendOutcome =
  | { status: 'sent'; lead: OutreachLead; type: EmailType; subject: string }
  | { status: 'bounced'; lead: OutreachLead; type: EmailType; reason: string }
  | { status: 'skipped'; lead: OutreachLead; type: EmailType; reason: string }
  /** It didn't go out. */
  | { status: 'failed'; lead: OutreachLead; type: EmailType; reason: string }
  /** The connection was lost at the wrong moment: it may have gone out. */
  | { status: 'unknown'; lead: OutreachLead; type: EmailType; reason: string };

/** Subject, threading and attachment of the email of this step. */
export function buildEmail(lead: OutreachLead, type: EmailType, rendered: { subject: string | null; text: string; html: string }, messageId: string): OutgoingEmail {
  const initial = lead.emailLogs.find((l) => l.type === 'INITIAL');
  const subject = type === 'INITIAL' ? (rendered.subject ?? '') : `Re: ${initial?.subject ?? lead.subject ?? ''}`.trim();
  return {
    to: { email: lead.email, name: recipientName(lead, lead.company) },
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

/** A mailbox confirmed this recently isn't asked about again before its first email. */
const MAILBOX_CHECK_FRESH_DAYS = 14;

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

/**
 * Sends one step of a lead's sequence through the outbox, which finds out what became of it whatever happens
 * (outbox.ts). `dryRun` writes it there instead and changes nothing.
 * With `confirmedOnly`, a first email whose mailbox its server no longer confirms waits (stays READY), as does
 * any email to a company that "Who to email" leaves out by now. Nothing goes to a company that has shut down.
 */
export async function sendStep(
  lead: OutreachLead,
  type: EmailType,
  { dryRun = null, confirmedOnly = false, signal }: { dryRun?: Mailer | null; confirmedOnly?: boolean; signal?: AbortSignal } = {},
): Promise<SendOutcome> {
  const hold = await companyHoldNow(lead.id);
  if (hold) return { status: 'skipped', lead, type, reason: type === 'INITIAL' ? `${hold} (it stays approved)` : hold };

  let rendered;
  try {
    rendered = await composeEmail(TEMPLATES[type], { lead, company: lead.company });
  } catch (error) {
    return { status: 'failed', lead, type, reason: errorMessage(error) };
  }

  const domain = lead.email.slice(lead.email.indexOf('@') + 1);
  if (!isFreeEmail(lead.email) && (await mailDeliverability(domain)) === 'no') {
    const reason = `${domain} can't receive email (the domain has no mail server or doesn't exist)`;
    if (!dryRun) await prisma.$transaction((tx) => markBounced(tx, lead.id, reason));
    return { status: 'bounced', lead, type, reason };
  }

  // A first email to a mailbox that doesn't exist is a bounce, and bounces get the account flagged: ask the
  // mail server first. The company's next contact gets the email instead.
  if (type === 'INITIAL' && !dryRun) {
    const gone = env.MAILBOX_CHECKS ? await mailboxGone(lead) : null;
    if (gone) {
      await prisma.$transaction((tx) => markBounced(tx, lead.id, gone));
      return { status: 'bounced', lead, type, reason: gone };
    }
    if (!mayGetFirstEmail(lead.mailboxCheck, confirmedOnly, chosenByYou(lead))) {
      return { status: 'skipped', lead, type, reason: `its mail server didn't confirm ${lead.email}; it stays approved until it does` };
    }
  }

  // The outbox gives a real email its own Message-ID.
  const email = buildEmail(lead, type, rendered, newMessageId(env.GMAIL_USER ?? 'you@gmail.com'));
  if (dryRun) {
    await dryRun.send(email);
    return { status: 'sent', lead, type, subject: email.subject };
  }

  const saved = await saveEmail(lead.id, type, email);
  if (!saved) return { status: 'skipped', lead, type, reason: `the ${type === 'INITIAL' ? 'first email' : type.toLowerCase().replace('_', ' ')} was already sent` };
  const result = await sendSaved(saved, signal);
  return result.status === 'sent' ? { status: 'sent', lead, type, subject: email.subject } : { ...result, lead, type };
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

export type OutreachEvent =
  | { type: 'inbox'; summary: InboxSummary }
  | { type: 'inbox-failed'; reason: string }
  | {
      type: 'plan'; dryRun: boolean; followups: number; followupsHeld: number; initial: number;
      waiting: number; unconfirmed: number; closed: number; wrongType: number; sameDomain: number; left: Record<Lane, number>; total: number;
    }
  | { type: 'email'; done: number; total: number; outcome: SendOutcome }
  | { type: 'waiting'; ms: number }
  | { type: 'stopped'; reason: string };

export interface OutreachSummary {
  dryRun: boolean;
  sent: number;
  followupsSent: number;
  bounced: number;
  failed: number;
  /** May have gone out: the Sent folder tells, or you do. */
  unknown: number;
  skipped: number;
  /**
   * Approved contacts held back: a conversation is going with their company, it has shut down, another one with its email
   * domain comes first, their mailbox isn't confirmed, or "Who to email" leaves them out.
   */
  waiting: number;
  /** First emails sent today to the companies found for you, of DAILY_LIMIT. */
  sentToday: number;
  dailyLimit: number;
  /** Follow-ups sent today, of FOLLOWUP_DAILY_LIMIT. */
  followupsSentToday: number;
  followupsDailyLimit: number;
  /** First emails sent today to companies you added, of PICKS_DAILY_LIMIT. */
  picksSentToday: number;
  picksDailyLimit: number;
  inbox: InboxSummary | null;
  stoppedBecause: string | null;
  durationSec: number;
}

/**
 * The daily routine: check the inbox (replies and bounces stop sequences), then send due follow-ups and first
 * emails to approved leads by turns, with a random pause between emails. Follow-ups have their own limit
 * (FOLLOWUP_DAILY_LIMIT), and so do first emails: companies you added go first, within PICKS_DAILY_LIMIT, the others within DAILY_LIMIT.
 */
export const runOutreach = (options: OutreachOptions = {}): Promise<OutreachSummary> => overriding(options, () => sendingRun(options));

async function sendingRun(options: OutreachOptions): Promise<OutreachSummary> {
  const started = Date.now();
  const dryRun = options.dryRun ?? env.DRY_RUN;
  const emit = options.onProgress ?? (() => undefined);
  const summary: OutreachSummary = {
    dryRun,
    sent: 0,
    followupsSent: 0,
    bounced: 0,
    failed: 0,
    unknown: 0,
    skipped: 0,
    waiting: 0,
    sentToday: 0,
    dailyLimit: env.DAILY_LIMIT,
    followupsSentToday: 0,
    followupsDailyLimit: env.FOLLOWUP_DAILY_LIMIT,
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
    wakeOutbox(); // emails to try again, or to look for in the Sent folder
    [summary.sentToday, summary.followupsSentToday, summary.picksSentToday] = await Promise.all([sentToday('found'), sentToday('followups'), sentToday('yours')]);
    summary.durationSec = Math.round((Date.now() - started) / 1000);
    return summary;
  };

  if (!dryRun) {
    if (!sendsHere()) throw new UserError(SENDS_ELSEWHERE);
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

  // Emails that land at 3 a.m. or on a Sunday sit under the next morning's mail. Dry runs send nothing.
  const nobody = dryRun ? null : await whyNobody();
  if (nobody) {
    stop(`Nothing sent: ${nobody.reason}`);
    return finish();
  }
  const bounces = options.ignoreBounceRate ? NO_BOUNCE_PROBLEM : await bounceState();
  if (bounces.note) log.warn(bounces.note);
  const confirmedOnly = confirmedOnlyNow(bounces);

  const { limit: most, warmup } = await todaysLimit();
  summary.dailyLimit = Math.min(most, env.DAILY_LIMIT);
  summary.followupsDailyLimit = Math.min(most, env.FOLLOWUP_DAILY_LIMIT);
  const inWarmup = warmup ? ' during the warm-up' : '';
  const limitReached: Record<Lane, string> = {
    yours: `Today's ${env.PICKS_DAILY_LIMIT} first emails to companies you added are sent (PICKS_DAILY_LIMIT).`,
    found: `Today's limit is reached (${summary.dailyLimit}${inWarmup}) for first emails.`,
    followups: `Today's limit is reached (${summary.followupsDailyLimit}${inWarmup}) for follow-ups.`,
  };
  const { left, together } = await limitsToday();
  const { due: followups, held: followupsHeld } = options.followups !== false && (inboxChecked || dryRun) ? await followupQueue() : { due: [], held: 0 };
  const { queue, ...waits }: InitialQueue =
    options.initial !== false ? await initialQueue(confirmedOnly) : { queue: [], waiting: 0, unconfirmed: 0, closed: 0, wrongType: 0, sameDomain: 0 };
  summary.waiting = waits.waiting;
  const plan = planEmails(followups, queue, { left, together }, options.limit);
  emit({ type: 'plan', dryRun, followups: followups.length, followupsHeld, initial: queue.length, ...waits, left, total: plan.length });
  // Limits that hold emails back today: said when the run ends.
  const lanesWaiting = new Set<Lane>([...queue.map((lead) => laneOf('INITIAL', lead)), ...(followups.length > 0 ? (['followups'] as const) : [])]);
  const held = new Set<Lane>(LANES.filter((lane) => left[lane] === 0 && lanesWaiting.has(lane)));
  const stopForLimits = () => stop(`${[...held].map((lane) => limitReached[lane]).join(' ')} The rest goes out tomorrow.`);
  if (plan.length === 0) {
    if (LANES.every((lane) => left[lane] === 0)) held.add('found');
    if (held.size > 0) stopForLimits();
    return finish();
  }

  // A pause between real emails looks human and keeps Gmail happy. It counts from the last one, whichever run or
  // computer sent it; dry runs don't wait. False when the run was stopped meanwhile.
  const waitForTurn = async (): Promise<boolean> => {
    for (let ms = await untilTurnMs(); ms > 0; ms = await untilTurnMs()) {
      emit({ type: 'waiting', ms });
      try {
        await sleep(ms, options.signal);
      } catch {
        return false;
      }
    }
    return true;
  };
  const dryRunMailer = dryRun ? createDryRunMailer(`${env.SENDER_NAME ?? 'You'} <${env.GMAIL_USER ?? 'you@gmail.com'}>`) : null;
  let consecutiveFailures = 0;
  for (const [index, [lead, type]] of plan.entries()) {
    if (options.signal?.aborted) break;
    if (!dryRun) {
      // Counted before every email: another computer sharing the database may have sent some.
      const lane = laneOf(type, lead);
      if ((await limitsToday()).left[lane] === 0) {
        held.add(lane);
        continue;
      }
      if (!(await waitForTurn())) break;
    }
    let outcome: SendOutcome;
    try {
      outcome = await sendStep(lead, type, { dryRun: dryRunMailer, confirmedOnly, signal: options.signal });
    } catch (error) {
      outcome = { status: 'failed', lead, type, reason: errorMessage(error) };
    }
    // You paused sending, hours are over, Gmail refused the login...: this email was taken back, and the rest waits too.
    const stopped = !dryRun && outcome.status === 'skipped' ? await whyStopped() : null;
    if (stopped) {
      stop(stopped);
      break;
    }
    if (outcome.status === 'sent' && type !== 'INITIAL') summary.followupsSent++;
    summary[outcome.status]++;
    consecutiveFailures = outcome.status === 'failed' || outcome.status === 'unknown' ? consecutiveFailures + 1 : 0;
    emit({ type: 'email', done: index + 1, total: plan.length, outcome });
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      stop(`${consecutiveFailures} emails in a row failed (last: ${'reason' in outcome ? outcome.reason : ''}). Stopping.`);
      break;
    }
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
  const [today, followupsToday, picksToday, limit, { left }, setupIssues, queue, followups, byStatus, conversations, unsettled, pause] = await Promise.all([
    sentToday('found'),
    sentToday('followups'),
    sentToday('yours'),
    todaysLimit(),
    limitsToday(),
    sendingSetupIssues(),
    initialQueue(confirmedOnly),
    followupQueue(),
    prisma.lead.groupBy({ by: ['status'], _count: true, where: { status: { notIn: ['NEW', 'REJECTED'] } } }),
    prisma.conversation.count(),
    unsettledEmails(),
    outboxPause(),
  ]);
  return {
    conversations,
    // Only one computer sends when AUTOPILOT_TASKS says so.
    sendsHere: sendsHere(),
    // Emails that failed, or that nobody knows about; and why the outbox stopped all sending, until you resume it.
    unsettled,
    outboxPaused: pause && describePause(pause),
    dryRun: env.DRY_RUN,
    mailConfigured: Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD && env.GMAIL_USER !== EXAMPLE_GMAIL_USER),
    sender: env.GMAIL_USER ?? null,
    // First emails to the companies found for you: DAILY_LIMIT, or less in the warm-up.
    dailyLimit: Math.min(limit.limit, env.DAILY_LIMIT),
    sentToday: today,
    // Follow-ups have their own daily limit, whoever added the company.
    followups: { dailyLimit: Math.min(limit.limit, env.FOLLOWUP_DAILY_LIMIT), sentToday: followupsToday },
    // Both together: their sum, or less in the warm-up.
    togetherLimit: limit.limit,
    warmup: limit.warmup,
    // First emails to companies you added: their own daily limit, on top. readyToSend counts them too.
    picks: { dailyLimit: env.PICKS_DAILY_LIMIT, sentToday: picksToday, readyToSend: queue.queue.filter(addedByYou).length },
    // What may still go out today, by kind.
    left,
    delaySec: [env.MIN_DELAY_SEC, env.MAX_DELAY_SEC],
    sendWindow: { label: describeSendWindow(sendWindow()), closed: outsideSendWindow() },
    followupDays: [env.FOLLOWUP_1_DAYS, env.FOLLOWUP_2_DAYS],
    readyToSend: queue.queue.length,
    waiting: queue.waiting,
    // Approved, but their mail server didn't confirm the mailbox: no first email while confirmedOnly.
    unconfirmed: queue.unconfirmed,
    // Approved, but their company has shut down...
    closed: queue.closed,
    // ..."Who to email" leaves it out...
    wrongType: queue.wrongType,
    // ...or another one with the same email domain comes first.
    sameDomain: queue.sameDomain,
    confirmedOnly,
    followupsDue: followups.due.length,
    // Due too, but "Who to email" leaves their company out.
    followupsHeld: followups.held,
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
    where: { emailLogs: { some: { type: 'INITIAL', sentAt: { not: null } } } },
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
