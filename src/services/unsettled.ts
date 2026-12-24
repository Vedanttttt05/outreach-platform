import { env } from '../config/env.js';
import { OUTBOX } from '../config/sending.js';
import { prisma, type EmailType } from '../db/client.js';
import { formatLocal } from '../utils/time.js';
import { changedMeanwhile, openEmail, openEmails, openOutbox, OVER, settledByItself, wakeOutbox, whyFailed, type OpenEmail } from './outbox.js';
import { waitsForResend, whyNobody, whyNot } from './outboxWorker.js';

// The Outreach page's list of emails that aren't settled: they may have gone out, failed, or wait. And "Resend"
// ("It was sent" is answerSent in outbox.ts, which the inbox check uses too).

export interface UnsettledEmail {
  id: number;
  /**
   * unknown: it may have gone out. failed: it didn't, and isn't tried again by itself. stuck: a resend that mustn't go
   * out any more, and holds up all the others. waiting: it goes on by itself.
   */
  state: 'unknown' | 'failed' | 'stuck' | 'waiting';
  /** You asked to resend it, and it hasn't gone out yet. */
  resendAsked: boolean;
  type: EmailType;
  to: string;
  name: string | null;
  company: { id: number; name: string } | null;
  since: Date | null;
  /** What happened, and what happens next. */
  detail: string;
}

const ORDER = ['stuck', 'unknown', 'failed', 'waiting'];
const at = (time: Date | number) => formatLocal(new Date(time), env.TIMEZONE);

/** Nothing to say or to ask: it went out, is about to be settled, or doesn't matter since they answered or bounced. */
const isDone = ({ email, lead }: OpenEmail): boolean =>
  email.state === 'sent' || (email.state === 'failed' && !email.retryAt && settledByItself(email) !== null) || (email.state === 'unknown' && OVER.includes(lead.status));

/** Every email that isn't settled, the ones that need you first. */
export async function unsettledEmails(): Promise<UnsettledEmail[]> {
  const open = (await openEmails()).filter((one) => !isDone(one));
  if (open.length === 0) return [];
  const [nobody, reasons] = await Promise.all([whyNobody(), Promise.all(open.map((one) => whyNot(one)))]);
  const stuck = open.map((one, i) => isResend(one) && !one.resendAskedAt && reasons[i] !== null);
  const emails = open.map((one, i): UnsettledEmail => {
    const waitsFor = nobody?.reason ?? (isResend(one) ? null : (reasons[i] ?? (stuck.includes(true) ? 'another email holds up the outbox' : null)));
    return {
      id: one.id,
      resendAsked: waitsForResend(one),
      type: one.type,
      to: one.lead.email,
      name: one.lead.name,
      company: one.lead.company && { id: one.lead.company.id, name: one.lead.company.name },
      since: one.queuedAt,
      ...(stuck[i]
        ? { state: 'stuck', detail: `You asked to resend it, but ${reasons[i]}. The outbox can't take a resend back, so all other emails wait for this one.` }
        : describe(one, waitsFor ? `It has to wait: ${waitsFor.replace(/\.$/, '')}.` : 'It goes out next.')),
    };
  });
  return emails.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.id - b.id);
}

/** It waits in the outbox once more after it may have gone out: if it mustn't go now, it holds up all the others. */
const isResend = ({ resent, email }: OpenEmail): boolean => resent && email.state === 'queued';

/** What happened to it. `next` says whether it goes out next, if it's in the queue. */
function describe(one: OpenEmail, next: string): Pick<UnsettledEmail, 'state' | 'detail'> {
  const { email } = one;
  switch (email.state) {
    case 'unknown':
      return { state: 'unknown', detail: `${howLost(one)}, so nobody knows whether they got it. ${waitsForResend(one) ? `You asked to resend it. ${next}` : whatSentSays(one)}` };
    case 'failed':
      if (!email.retryAt) return { state: 'failed', detail: `It didn't go out: ${whyFailed(email)}.` };
      return { state: 'waiting', detail: `It didn't go out: ${whyFailed(email)}. It is tried again from ${at(email.retryAt)}.` };
    case 'queued':
      return { state: 'waiting', detail: next };
    default:
      return { state: 'waiting', detail: 'It is being sent.' };
  }
}

function howLost({ email }: OpenEmail): string {
  if (email.failure?.replyCode) return `Gmail refused the resend (${whyFailed(email)}), but the first try may have gone out`;
  return email.failure?.reason === 'connection' ? 'The connection to Gmail broke off while it was being sent' : 'The app stopped while it was being sent';
}

function whatSentSays({ email }: OpenEmail): string {
  const { sentCheck, unknownSince } = email;
  const last = unknownSince!.getTime() + OUTBOX.sentChecks.at(-1)!;
  if (!sentCheck || sentCheck.at < unknownSince!) return 'The app looks for it in your Sent folder.';
  if (sentCheck.result === 'error') return `The app couldn't read your Sent folder (${sentCheck.error}) and keeps trying.`;
  if (sentCheck.at.getTime() < last) return `It isn't in your Sent folder so far. The app looks again until ${at(last)}.`;
  return "It isn't in your Sent folder, so it probably didn't go out.";
}

/**
 * "Resend". A failed email goes back into the queue. One that may have gone out is only noted here: in the queue it
 * couldn't be taken back any more, so outboxWorker.ts hands it over when it can go out at once.
 */
export async function askToResend(id: number): Promise<void> {
  const open = await openEmail(id);
  const { state } = open.email;
  if (state === 'failed') await (await openOutbox()).retry(open.outboxId).catch(changedMeanwhile);
  // By the database's clock, as the time since when nobody knows. For one that is stuck: let it go anyway.
  else if (state === 'unknown' || (isResend(open) && (await whyNot(open)))) {
    await prisma.$executeRaw`UPDATE "EmailLog" SET "resendAskedAt" = now() AT TIME ZONE 'UTC' WHERE id = ${id} AND "sentAt" IS NULL`;
  }
  wakeOutbox();
}
