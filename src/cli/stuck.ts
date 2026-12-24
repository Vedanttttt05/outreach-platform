import { env } from '../config/env.js';
import { prisma, type EmailType, type LeadStatus, type Prisma } from '../db/client.js';
import { isMainModule, runMain } from '../utils/lifecycle.js';
import { formatLocal } from '../utils/time.js';

// npm run stuck: lists the contacts that an older version left behind. It noted each email before it sent it, and moved
// the contact on afterwards. If the app stopped in between, every later run took the email for sent and skipped the
// contact, for good. Since docs/OUTBOX_PLAN.md that can't happen any more.
//
// It only reads. It also works on a database that doesn't have the newest migrations yet.

export interface StuckEmail {
  id: number;
  type: EmailType;
  messageId: string;
  notedAt: Date;
  leadId: number;
  email: string;
  name: string | null;
  status: LeadStatus;
  company: string | null;
}

/** Runs this in a transaction in which Postgres refuses every change. */
export function readOnly<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SET TRANSACTION READ ONLY`;
    return work(db);
  });
}

/**
 * Emails whose contact never moved on, the oldest first. Not those of the last ten minutes, which could still be
 * under way, and not to contacts you rejected since: they get nothing anyway.
 */
export const stuckEmails = (): Promise<StuckEmail[]> =>
  readOnly(
    (db) => db.$queryRaw<StuckEmail[]>`
      SELECT log.id, log.type, log."messageId", log."sentAt" AS "notedAt", lead.id AS "leadId", lead.email, lead.name, lead.status, company.name AS company
      FROM "EmailLog" log
      JOIN "Lead" lead ON lead.id = log."leadId"
      LEFT JOIN "Company" company ON company.id = lead."companyId"
      WHERE log."sentAt" < (now() AT TIME ZONE 'UTC') - interval '10 minutes'
        AND (   (log.type = 'INITIAL'    AND lead.status IN ('NEW', 'READY'))
             OR (log.type = 'FOLLOWUP_1' AND lead.status = 'SENT')
             OR (log.type = 'FOLLOWUP_2' AND lead.status IN ('SENT', 'FOLLOWUP_1')))
      ORDER BY log."sentAt", log.id`,
  );

const STEP: Record<EmailType, string> = { INITIAL: 'First email', FOLLOWUP_1: 'Follow-up 1', FOLLOWUP_2: 'Follow-up 2' };
const STATUS_AFTER: Record<EmailType, LeadStatus> = { INITIAL: 'SENT', FOLLOWUP_1: 'FOLLOWUP_1', FOLLOWUP_2: 'FOLLOWUP_2' };
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The list as text, with what to do about each. */
export function describeStuck(emails: readonly StuckEmail[]): string {
  if (emails.length === 0) return 'No contact is stuck: every email that was noted has moved its contact on.';
  const lines = [
    `${plural(emails.length, 'email was', 'emails were')} noted, but the app stopped before it wrote down what became of ${emails.length === 1 ? 'it' : 'them'}.`,
    'Every run since then has skipped the contact, so they get neither this email nor the ones after it.',
    '',
  ];
  emails.forEach((email, i) => {
    const update = [
      `status = '${STATUS_AFTER[email.type]}'`, '"lastContactedAt" = log."sentAt"', '"lastMessageId" = log."messageId"',
      ...(email.type === 'INITIAL' ? ['"messageId" = log."messageId"', 'subject = log.subject'] : []),
    ];
    lines.push(
      `${i + 1}. ${STEP[email.type]} to ${email.name ? `${email.name} <${email.email}>` : email.email}${email.company ? ` at ${email.company}` : ''}, ${formatLocal(email.notedAt, env.TIMEZONE)} (contact ${email.leadId}, now ${email.status})`,
      `   Search Gmail for:  in:sent rfc822msgid:${email.messageId.replace(/^<|>$/g, '')}`,
      `   Found, so it went out:   UPDATE "Lead" SET ${update.join(', ')} FROM "EmailLog" log WHERE log.id = ${email.id} AND "Lead".id = log."leadId";`,
      `   Not found, so it didn't: DELETE FROM "EmailLog" WHERE id = ${email.id};`,
      '',
    );
  });
  lines.push(
    'The first statement puts the contact back in line for the next follow-up, which goes out on the next sending day if it is due.',
    'The second one lets a later run write the email again. This list has changed nothing: back up the database before you run either.',
  );
  return lines.join('\n');
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    console.log(describeStuck(await stuckEmails()));
  });
}
