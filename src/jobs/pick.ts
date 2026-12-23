import { env } from '../config/env.js';
import { prisma, type Company, type LeadStatus, type Prisma } from '../db/client.js';
import type { JobContext } from '../server/jobRunner.js';
import { enrichCompany } from '../services/enrichment.js';
import { FitChecker } from '../services/fitCheck.js';
import { MailboxChecker } from '../services/mailboxCheck.js';
import { ollamaStatus } from '../services/ollama.js';
import { writeOpeningLine } from '../services/personalizer.js';
import { withDbRetry } from '../utils/dbRetry.js';
import { UserError } from '../utils/errors.js';

/** A contact that is waiting in Review or approved. */
const QUEUED: LeadStatus[] = ['NEW', 'READY'];

const MAILBOX_NOTES: Record<string, string> = {
  valid: 'mailbox exists',
  catch_all: 'their server accepts any address',
  unknown: "their server wouldn't say",
};

interface PickContact {
  email: string;
  name: string | null;
  /** You typed it in. */
  typed: boolean;
  confidence: string;
  mailboxCheck: string | null;
}

export interface PickSummary {
  companyId: number;
  company: string;
  score: number;
  /** The contacts waiting in Review or approved. */
  contacts: PickContact[];
  /** The opening line, if this run wrote one. */
  line: string | null;
  /** Why the site couldn't be read, if it couldn't. */
  siteProblem: string | null;
}

async function loadCompany(id: number): Promise<Company> {
  const company = await prisma.company.findUnique({ where: { id } });
  if (!company) throw new UserError(`Company #${id} not found (deleted since it was added?)`);
  return company;
}

/** Asks the mail server about the addresses you typed in (nothing is sent). No answer this time keeps an earlier one. */
async function checkTyped(companyId: number, checker: MailboxChecker): Promise<void> {
  const typed = await prisma.lead.findMany({ where: { companyId, emailSource: 'MANUAL', status: { in: QUEUED } } });
  const answers = await checker.checkMany(typed.map((lead) => lead.email));
  for (const lead of typed) {
    const mailboxCheck = answers.get(lead.email)?.status ?? 'unknown';
    if (mailboxCheck === 'unknown' && (lead.mailboxCheck === 'valid' || lead.mailboxCheck === 'catch_all')) continue;
    await prisma.lead.update({ where: { id: lead.id }, data: { mailboxCheck, mailboxCheckedAt: new Date() } });
  }
}

const describeContact = ({ email, name, typed, mailboxCheck }: PickContact) =>
  `${email} (${typed ? 'yours' : (name ?? 'found on their site')}; ${MAILBOX_NOTES[mailboxCheck ?? ''] ?? 'not checked'})`;

/**
 * Gets a company you added ready to approve in Review: its site read and scored, the addresses of the
 * people it names looked for, the address you typed checked with its mail server, and its opening line written.
 */
export async function preparePick(companyId: number, { log, signal }: Pick<JobContext, 'log' | 'signal'>): Promise<PickSummary> {
  let company = await loadCompany(companyId);
  const ollama = await ollamaStatus();
  const useOllama = ollama.problem === null;
  const checker = env.MAILBOX_CHECKS ? new MailboxChecker() : null;

  log(`Reading ${company.website ?? company.name}...`);
  const outcome = await withDbRetry(() => enrichCompany(company, { fitChecker: new FitChecker(useOllama), signal, checker }));
  if (outcome.error) log(`${outcome.error}. It is still queued: you added it.`, 'warn');
  if (checker) await checkTyped(companyId, checker);

  company = await loadCompany(companyId); // with what the site said, for the opening line
  let line: string | null = null;
  const withoutLine: Prisma.LeadWhereInput = { companyId, status: 'NEW', personalizedLine: null };
  if ((await prisma.lead.count({ where: withoutLine })) > 0) {
    if (!useOllama) log(`${ollama.problem}: the opening line is rule-based.`, 'warn');
    const written = await writeOpeningLine(company, useOllama);
    await prisma.lead.updateMany({ where: withoutLine, data: { personalizedLine: written.line, lineSource: written.source } });
    line = written.line;
    log(`Opening line${written.source === 'OLLAMA' ? '' : ' (rule-based)'}: ${line}`);
  }

  const leads = await prisma.lead.findMany({ where: { companyId, status: { in: QUEUED } }, orderBy: { id: 'asc' } });
  const contacts = leads
    .filter((lead) => lead.mailboxCheck !== 'invalid')
    .map(({ email, name, emailSource, confidence, mailboxCheck }) => ({ email, name, typed: emailSource === 'MANUAL', confidence, mailboxCheck }))
    .sort((a, b) => Number(b.typed) - Number(a.typed));
  const dead = leads.filter((lead) => lead.mailboxCheck === 'invalid').map((lead) => lead.email);
  if (dead.length > 0) log(`${dead.join(', ')}: its mail server says there's no such mailbox, so it won't be emailed.`, 'warn');
  if (contacts.length > 0) {
    log(`[${outcome.score}] ${company.name} is in Review: ${contacts.map(describeContact).join(', ')}.`);
    if (contacts.every((contact) => contact.confidence === 'LOW' && !contact.typed)) {
      log(
        "That's only a shared inbox, which founders rarely read. If you know a founder's address (their Wellfound or " +
          'LinkedIn page often names them), add the company again with it.',
        'warn',
      );
    }
  } else {
    log(
      `No address found for ${company.name}. If you know one (their Wellfound or LinkedIn page often names the founders), ` +
        "add the company again with it. Meanwhile it's on the LinkedIn page.",
      'warn',
    );
  }
  return { companyId, company: company.name, score: outcome.score, contacts, line, siteProblem: outcome.error };
}
