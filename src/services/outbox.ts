import { randomUUID } from 'node:crypto';
import { createOutbox, fromPrisma7, OutboxError, type Outbox, type OutboxEmail, type PauseInfo } from 'nodemailer-outbox';
import pg from 'pg';
import { env } from '../config/env.js';
import { GMAIL_IMAP, GMAIL_SMTP, OUTBOX } from '../config/sending.js';
import { driverConnectionString, prisma, type EmailType, type LeadStatus, type Prisma } from '../db/client.js';
import { sleep } from '../utils/delay.js';
import { UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { nextEmailAt } from './appSettings.js';
import type { OutgoingEmail } from './mailer.js';

// Real emails go out through nodemailer-outbox (docs/OUTBOX_PLAN.md). Each one is saved in its queue and in EmailLog
// in one transaction, before anything is sent, so neither a crash nor a lost connection can send it twice or lose
// track of it. This file keeps the two in step. When an email may go out is decided in outboxWorker.ts.
//
// An email is "open" until the mail server took it: waiting, being sent, failed, or nobody knows (EmailLog.sentAt is
// empty). Where it stands is always asked of the outbox and never copied, so the two can't disagree.

const log = createLogger('outbox');

// ─── The outbox ─────────────────────────────────────────────────────────────

/** Asked before anything is sent. Nothing goes out until outboxWorker.ts puts the rules here. */
export const gate = { maySend: async (): Promise<boolean> => false };

/** The Gmail account of the moment: the Setup page can change it while the app runs. */
export const gmailLogin = (): string => JSON.stringify([env.GMAIL_USER, env.GMAIL_APP_PASSWORD]);

let pool: pg.Pool | undefined;
let tables: Promise<void> | undefined;

function newOutbox(): Outbox {
  if (!pool) {
    pool = new pg.Pool({ connectionString: driverConnectionString(env.DATABASE_URL), max: 6, keepAlive: true, allowExitOnIdle: true });
    pool.on('error', (error) => log.warn({ reason: error.message }, 'Lost a database connection'));
  }
  const auth = { user: env.GMAIL_USER ?? '', pass: env.GMAIL_APP_PASSWORD ?? '' };
  const login = gmailLogin();
  const { pollMs, sendTimeoutMs, leaseMs, sentChecks, retry } = OUTBOX;
  return createOutbox({
    db: pool,
    transport: { ...GMAIL_SMTP, auth },
    imap: { ...GMAIL_IMAP, auth },
    ...{ pollMs, sendTimeoutMs, leaseMs, sentChecks, retry },
    // A worker that still runs with an old login sends nothing any more.
    canSend: async () => login === gmailLogin() && gate.maySend(),
  })
    .on('sent', recordSent)
    .on('failed', recordFailed)
    .on('unknown', (email) => tell(`Nobody knows whether an email to ${email.to} went out. The Outreach page asks you.`))
    .on('duplicate', (email, { copies }) => tell(`${email.to} got the same email ${copies} times.`))
    .on('paused', (pause) => tell(`Sending stopped. ${describePause(pause)}`))
    .on('error', (error) => log.warn({ reason: error.message }, 'The outbox had a problem'));
}

/**
 * The outbox, with its tables in place (it makes and updates its own). A new one each time: that costs nothing, and
 * one whose worker is stopping can't be started again.
 */
export async function openOutbox(): Promise<Outbox> {
  const outbox = newOutbox();
  tables ??= outbox.migrate();
  try {
    await tables;
  } catch (error) {
    tables = undefined; // try again next time
    throw error;
  }
  return outbox;
}

let listener: ((message: string) => void) | undefined;
/** What you should know about (a refused login, an email nobody knows about) also goes here. */
export function onOutboxNews(note: (message: string) => void): void {
  listener = note;
}
function tell(message: string): void {
  log.warn(message);
  listener?.(message);
}

let woken = false;
let wake: () => void = () => undefined;
/** Something changed (an answer of yours, a setting, a run that ended): the open emails need a look now. */
export function wakeOutbox(): void {
  woken = true;
  wake();
}
/** Waits this long, or until something changed. */
export async function untilWoken(ms: number, signal: AbortSignal): Promise<void> {
  if (!woken) {
    const waiting = new AbortController();
    wake = () => waiting.abort();
    await sleep(ms, AbortSignal.any([signal, waiting.signal])).catch(() => undefined);
  }
  woken = false;
}

// ─── Saving an email, and taking it back ────────────────────────────────────

const address = (email: string, name?: string | null) => (name ? `"${name.replace(/["\\\r\n]/g, '')}" <${email}>` : email);

/** Enough for a database that has to wake up first. */
const TRANSACTION = { maxWait: 15_000, timeout: 30_000 };

export interface SavedEmail {
  id: number;
  outboxId: string;
}

/**
 * Saves a step of a contact's sequence to be sent, in the outbox and in EmailLog: both or neither. Null when that step
 * was sent before, or is on its way.
 */
export async function saveEmail(leadId: number, type: EmailType, email: Omit<OutgoingEmail, 'messageId'>): Promise<SavedEmail | null> {
  const outbox = await openOutbox();
  try {
    return await prisma.$transaction(async (tx) => {
      const { id: outboxId, messageId } = await outbox.send(
        {
          // A new key each time: an email that was taken back can be written again.
          key: `${leadId}-${type}-${randomUUID()}`,
          from: address(env.GMAIL_USER!, env.SENDER_NAME),
          to: address(email.to.email, email.to.name),
          subject: email.subject,
          text: email.text,
          html: email.html,
          attachments: email.attachment ? [{ ...email.attachment, contentType: 'application/pdf' }] : [],
          references: [...(email.references ?? [])],
          ...(email.inReplyTo ? { inReplyTo: email.inReplyTo } : {}),
        },
        { tx: fromPrisma7(tx) },
      );
      const { id } = await tx.emailLog.create({ data: { leadId, type, subject: email.subject, body: email.text, messageId, outboxId, queuedAt: new Date() } });
      return { id, outboxId };
    }, TRANSACTION);
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return null;
    throw error;
  }
}

const OPEN_SELECT = {
  id: true, type: true, queuedAt: true, resendAskedAt: true, resent: true, outboxId: true,
  lead: {
    select: {
      id: true, email: true, name: true, status: true, emailSource: true, mailboxCheck: true, companyId: true,
      company: { select: { id: true, name: true, pickedAt: true } },
    },
  },
} satisfies Prisma.EmailLogSelect;

/** An email the mail server hasn't taken yet, as far as anyone knows, and where it stands in the outbox. */
export type OpenEmail = Omit<Prisma.EmailLogGetPayload<{ select: typeof OPEN_SELECT }>, 'outboxId'> & SavedEmail & { email: OutboxEmail };

/** The open emails, all or only to these contacts, the oldest first. */
export async function openEmails(to: Prisma.LeadWhereInput = {}): Promise<OpenEmail[]> {
  const rows = await prisma.emailLog.findMany({ where: { sentAt: null, lead: to }, select: OPEN_SELECT, orderBy: { id: 'asc' } });
  if (rows.length === 0) return [];
  const outbox = await openOutbox();
  const open: OpenEmail[] = [];
  for (const { outboxId, ...row } of rows) {
    const email = outboxId && (await outbox.get(outboxId));
    if (!email) log.warn({ emailLog: row.id }, 'An open email is missing from the outbox');
    // The app died between the two halves of takeBack.
    else if (email.state === 'cancelled') await forget(row.id);
    else open.push({ ...row, outboxId, email });
  }
  return open;
}

/** The open email of this EmailLog row. */
export async function openEmail(id: number): Promise<OpenEmail> {
  const row = await prisma.emailLog.findUnique({ where: { id }, select: { leadId: true } });
  const open = row && (await openEmails({ id: row.leadId })).find((email) => email.id === id);
  if (!open) throw new UserError('That email is settled already. Reload the page.');
  return open;
}

const forget = (id: number) => prisma.emailLog.deleteMany({ where: { id, sentAt: null } });

/** Why an email was taken back, for the run that waits for it. */
export const takenBack = new Map<number, string>();

/**
 * Takes an email back that hasn't gone out. The contact stays as it was, so a later run can write it again. False when
 * it's too late: it's being sent, or it may have gone out already (a resend can't be taken back either).
 */
export async function takeBack({ id, outboxId }: SavedEmail, reason: string): Promise<boolean> {
  const outbox = await openOutbox();
  try {
    await outbox.cancel(outboxId);
  } catch (error) {
    if (!(error instanceof OutboxError) || !['WRONG_STATE', 'MAY_HAVE_BEEN_SENT'].includes(error.code)) throw error;
    if ((await outbox.get(outboxId))?.state !== 'cancelled') return false; // else someone else just did it
  }
  takenBack.set(id, reason);
  await forget(id);
  log.info({ emailLog: id, reason }, 'Took back an email that was waiting');
  return true;
}

/** They answered, asked to stop, can't be reached, or you talk another way: nothing that waits goes out to them. */
export async function cancelEmails(to: Prisma.LeadWhereInput, reason: string): Promise<void> {
  for (const open of await openEmails(to)) {
    if (open.email.state === 'queued' || open.email.state === 'failed') await takeBack(open, reason);
  }
}

// ─── What became of an email ────────────────────────────────────────────────

// The outbox repeats an event until its handler is done, so each of these may run twice for one email.

const STATUS_AFTER: Record<EmailType, LeadStatus> = { INITIAL: 'SENT', FOLLOWUP_1: 'FOLLOWUP_1', FOLLOWUP_2: 'FOLLOWUP_2' };
/** Nothing more goes to a contact who answered, asked to stop or can't be reached. */
export const OVER: LeadStatus[] = ['REPLIED', 'UNSUBSCRIBED', 'BOUNCED'];

/**
 * The mail server took the email, or its copy was in Sent, or you said so. Only here does a contact become SENT,
 * FOLLOWUP_1 or FOLLOWUP_2. One who answered in the meantime stays that way.
 */
export async function recordSent(email: OutboxEmail): Promise<void> {
  const sentAt = email.sentAt ?? new Date();
  await prisma.$transaction(async (tx) => {
    // Only while it's empty. The second time it isn't, and nothing happens.
    const { count } = await tx.emailLog.updateMany({ where: { outboxId: email.id, sentAt: null }, data: { sentAt, resendAskedAt: null } });
    if (count === 0) return;
    const { leadId, type } = await tx.emailLog.findUniqueOrThrow({ where: { outboxId: email.id } });
    await tx.lead.update({
      where: { id: leadId },
      data: { lastMessageId: email.messageId, lastContactedAt: sentAt, ...(type === 'INITIAL' ? { messageId: email.messageId, subject: email.subject } : {}) },
    });
    await tx.lead.updateMany({ where: { id: leadId, status: { notIn: OVER } }, data: { status: STATUS_AFTER[type] } });
  }, TRANSACTION);
}

/** What recordFailed settles without you: a refused address is a bounce, a replaced resume means writing it again. */
export function settledByItself({ failure }: OutboxEmail): 'bounce' | 'write again' | null {
  if (failure?.reason === 'recipient' && (failure.replyCode ?? 0) >= 500) return 'bounce';
  return failure?.reason === 'attachment' ? 'write again' : null;
}

/** The email certainly didn't go out, and the outbox won't try again. */
export async function recordFailed(email: OutboxEmail): Promise<void> {
  const row = await prisma.emailLog.findFirst({ where: { outboxId: email.id, sentAt: null } });
  if (!row) return;
  const settled = settledByItself(email);
  if (settled === 'bounce') {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.emailLog.deleteMany({ where: { id: row.id, sentAt: null } });
      if (count > 0) await markBounced(tx, row.leadId, whyFailed(email));
    }, TRANSACTION);
  } else if (settled === 'write again') await takeBack({ id: row.id, outboxId: email.id }, `${whyFailed(email)}; a later run writes it again`);
  else tell(`An email to ${email.to} didn't go out: ${whyFailed(email)}. It's on the Outreach page.`);
}

/**
 * A problem in the mail server's own words. "EMESSAGE: Message failed: 552-5.7.0 This was blocked 552 5.7.0 as spam
 * x1si42 - gsmtp" becomes "552 5.7.0 This was blocked as spam": one code, and no request number of Gmail's.
 */
const words = (detail: string): string =>
  detail
    .replace(/^E[A-Z]+: /, '')
    .replace(/^[^:]*: (?=\d{3}[ -])/, '')
    .replace(/^(\d{3})-/, '$1 ')
    .replace(/ \d{3}[ -]\d\.\d{1,3}\.\d{1,3} +/g, ' ')
    .replace(/ \S+ - gsmtp$/, '')
    .replace(/\.$/, '');
export const whyFailed = (email: OutboxEmail): string => words(email.error ?? 'the reason is not known');

/** Their mailbox doesn't exist, or refuses the email: they never get another one. */
export async function markBounced(db: Prisma.TransactionClient, leadId: number, reason: string): Promise<void> {
  await db.lead.updateMany({ where: { id: leadId, status: { notIn: OVER } }, data: { status: 'BOUNCED' } });
  await db.inboxEvent.create({
    data: {
      leadId,
      type: 'BOUNCE',
      messageId: `<not-sent-${leadId}-${Date.now()}@cold-email>`,
      fromEmail: 'before sending',
      snippet: reason.slice(0, 500),
      receivedAt: new Date(),
    },
  });
}

/** Someone or something was quicker than your click. */
export function changedMeanwhile(error: unknown): never {
  if (error instanceof OutboxError && error.code === 'WRONG_STATE') throw new UserError('Something changed about that email just now. Reload the page.');
  throw error;
}

/** You know that an email nobody knew about did go out. The outbox reports it as sent, and recordSent does the rest. */
export async function answerSent(id: number): Promise<void> {
  const { outboxId } = await openEmail(id);
  await (await openOutbox()).resolve(outboxId, 'sent').catch(changedMeanwhile);
  wakeOutbox();
}

// ─── Stopped by the outbox ──────────────────────────────────────────────────

/** Why the outbox stopped all sending: a problem with the Gmail account, until you resume. Null: it didn't. */
export async function outboxPause(): Promise<PauseInfo | null> {
  // It can only have stopped while sending an email, so without a first one there's nothing to ask (and no tables).
  return (await nextEmailAt()) === null ? null : (await openOutbox()).paused();
}

export async function resumeOutbox(): Promise<void> {
  await (await openOutbox()).resume();
  wakeOutbox();
}

export function describePause({ reason, detail }: PauseInfo): string {
  if (reason === 'login') {
    return `Gmail refused the login (${words(detail)}). Connect Gmail again on the Setup page with an App Password (Google Account → Security → 2-Step Verification → App passwords), then resume sending.`;
  }
  if (reason === 'limit') return `Gmail's daily sending limit is reached (${words(detail)}). Resume sending tomorrow.`;
  return `Gmail doesn't take emails from this account or network right now (${words(detail)}). Look into that, then resume sending.`;
}
