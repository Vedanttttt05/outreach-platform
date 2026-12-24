import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { SCORE_POINTS } from '../config/keywords.js';
import { Prisma, prisma, type Company, type Confidence, type Lead, type LeadStatus } from '../db/client.js';
import { findCityByName } from '../services/cities.js';
import { isFreeEmail } from '../services/emailExtractor.js';
import { isProduct } from '../services/companyType.js';
import { AWAITING_REPLY } from '../services/inbox.js';
import { parseStoredPeople } from '../services/linkedin.js';
import { MailboxChecker } from '../services/mailboxCheck.js';
import { findPersonContacts, fromLinkedin, mergePeople, parseStoredCompanyPeople, personFor, type FoundContact } from '../services/people.js';
import { parseBreakdown, saveScore } from '../services/rescore.js';
import { withContactItems, withPickItem } from '../services/scorer.js';
import { loadProfile } from '../services/profile.js';
import { ycFounders } from '../sources/yc.js';
import { withDbRetry } from '../utils/dbRetry.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { runPool } from '../utils/pool.js';
import { renderTable } from '../utils/table.js';
import { addDays } from '../utils/time.js';

// Contacts worth emailing: every queued contact checked with its company's mail server, and the address of
// the people a company names (founders, CTO, HR) found when all it publishes is a shared inbox.
//
// No site is read again and nothing is sent: this works from what scoring stored (the people linked or
// named on the site), a YC startup's public page, and questions to mail servers.

const log = createLogger('contacts');

/** Companies worked on at once. Conversations with one mail provider still happen one at a time. */
const CONCURRENCY = 6;
/** A company's contacts are looked at again after this long (people join and leave). */
const RECHECK_AFTER_DAYS = 30;
/** A conversation is going with the company: its contacts are left alone. */
const IN_TOUCH: LeadStatus[] = [...AWAITING_REPLY, 'REPLIED', 'UNSUBSCRIBED'];
const QUEUED: LeadStatus[] = ['NEW', 'READY'];

export interface ContactsOptions {
  /** Only this city (default: all active cities, plus companies without a city). */
  city?: string;
  limit?: number;
  /** Look again at companies checked in the last month. */
  force?: boolean;
  /** Only this company: asks again, and looks for someone else when nobody's mailbox is confirmed. */
  companyId?: number;
  signal?: AbortSignal;
  onProgress?: (event: ContactsProgress) => void;
}

export type ContactsProgress =
  | { type: 'start'; total: number }
  | { type: 'company'; done: number; total: number; company: string; found: string[]; dead: string[] }
  | { type: 'failed'; done: number; total: number; company: string; reason: string };

export interface ContactsSummary {
  companies: number;
  /** Named people whose address was found and confirmed. */
  peopleFound: number;
  /** Stored contacts that turned out to belong to a named person. */
  peopleNamed: number;
  /** Mailboxes that exist / that the mail server says don't. */
  confirmed: number;
  dead: number;
  /** Mail servers that wouldn't say (they accept everything, or refuse to talk to this connection). */
  unconfirmed: number;
  failed: number;
  stoppedBecause: string | null;
  durationSec: number;
}

/** Companies that would be worth an email with a named contact, product companies and the best first. */
async function companiesToCheck({ city, limit, force, companyId }: ContactsOptions): Promise<Company[]> {
  if (companyId !== undefined) return prisma.company.findMany({ where: { id: companyId, domain: { not: null }, leads: { none: { status: { in: IN_TOUCH } } } } });
  const where: Prisma.CompanyWhereInput = {
    enrichedAt: { not: null },
    domain: { not: null },
    fitScore: { gte: env.MIN_SCORE - SCORE_POINTS.namedEmail },
    leads: { none: { status: { in: IN_TOUCH } } },
    AND: [],
  };
  const and = where.AND as Prisma.CompanyWhereInput[];
  if (city) {
    const saved = await findCityByName(city);
    if (!saved) throw new UserError(`"${city}" isn't a saved city. Run \`npm run city:list\`.`);
    where.cityId = saved.id;
  } else {
    and.push({ OR: [{ city: { active: true } }, { cityId: null }] });
  }
  if (!force) {
    and.push({
      OR: [
        { contactsCheckedAt: null },
        { contactsCheckedAt: { lt: addDays(new Date(), -RECHECK_AFTER_DAYS) } },
        { leads: { some: { status: { in: QUEUED }, mailboxCheck: null } } },
      ],
    });
  }
  const companies = await prisma.company.findMany({ where, orderBy: [{ score: 'desc' }, { id: 'asc' }] });
  const productsFirst = companies.sort((a, b) => Number(isProduct(b)) - Number(isProduct(a)));
  return limit ? productsFirst.slice(0, limit) : productsFirst;
}

export interface CompanyContacts {
  found: string[];
  named: number;
  confirmed: number;
  dead: string[];
  unconfirmed: number;
}

/**
 * Checks one company's contacts and looks for its people's addresses. Saves what it learns. With `askAgain`, answers
 * from this month are asked again, and a named contact whose mailbox isn't confirmed doesn't end the search.
 */
export async function checkCompanyContacts(company: Company & { domain: string }, checker: MailboxChecker, askAgain = false): Promise<CompanyContacts> {
  const leads = await prisma.lead.findMany({ where: { companyId: company.id }, orderBy: { id: 'asc' } });
  let people = mergePeople(parseStoredCompanyPeople(company.people), fromLinkedin(parseStoredPeople(company.linkedinPeople)));
  const now = new Date();
  const updates = new Map<number, Prisma.LeadUpdateInput>();

  // 1. Stored contacts that belong to a person the company names get that person's name and role.
  const named = new Set<number>();
  for (const lead of leads) {
    const editable = QUEUED.includes(lead.status) || lead.status === 'REJECTED';
    const person = editable ? personFor(lead.email.slice(0, lead.email.indexOf('@')), people) : null;
    if (!person || (lead.confidence === 'HIGH' && lead.name?.includes(' '))) continue;
    named.add(lead.id);
    updates.set(lead.id, { confidence: 'HIGH', name: lead.nameByHand ? lead.name : person.name, role: lead.role ?? person.role });
  }

  // 2. What the mail server says about the contacts that could be emailed.
  const stale = addDays(now, -RECHECK_AFTER_DAYS);
  const toAsk = leads.filter((lead) => {
    const queued = QUEUED.includes(lead.status) || (lead.status === 'REJECTED' && lead.reviewedAt === null);
    const fresh = !askAgain && lead.mailboxCheck !== null && lead.mailboxCheckedAt !== null && lead.mailboxCheckedAt > stale;
    return queued && !fresh;
  });
  const answers = await checker.checkMany(toAsk.map((lead) => lead.email));
  const statusOf = (lead: Lead) => answers.get(lead.email)?.status;
  for (const lead of toAsk) {
    const status = statusOf(lead)!;
    // No answer this time (port 25 blocked on this network, a provider refusing) keeps the last one.
    if (status === 'unknown' && (lead.mailboxCheck === 'valid' || lead.mailboxCheck === 'catch_all')) continue;
    updates.set(lead.id, { ...updates.get(lead.id), mailboxCheck: status, mailboxCheckedAt: now });
  }
  const dead = toAsk.filter((lead) => statusOf(lead) === 'invalid').map((lead) => lead.email);
  const confirmed = toAsk.filter((lead) => statusOf(lead) === 'valid').length;

  // 3. No named person among the contacts that exist: find the people the company names.
  const alive = leads.filter((lead) => !dead.includes(lead.email) && lead.mailboxCheck !== 'invalid');
  const confidences: Confidence[] = alive.map((lead) => (named.has(lead.id) ? 'HIGH' : lead.confidence));
  let found: FoundContact[] = [];
  const reachable = alive.some((lead) => (updates.get(lead.id)?.mailboxCheck ?? lead.mailboxCheck) === 'valid' && (named.has(lead.id) || lead.confidence === 'HIGH'));
  if ((askAgain ? !reachable : !confidences.includes('HIGH')) && !isFreeEmail(`x@${company.domain}`)) {
    if (company.productCompany) people = mergePeople(await ycFounders(company.domain), people);
    found = await findPersonContacts(people, company.domain, leads, checker);
  }

  await prisma.$transaction([
    ...[...updates].map(([id, data]) => prisma.lead.update({ where: { id }, data })),
    prisma.lead.createMany({
      data: found.map(({ email, person, check }) => ({
        companyId: company.id,
        email,
        name: person.name,
        role: person.role,
        emailSource: 'NAME_PATTERN' as const,
        confidence: 'HIGH' as const,
        mailboxCheck: check.status,
        mailboxCheckedAt: now,
      })),
      skipDuplicates: true,
    }),
  ]);
  // The score follows the contacts (a named person is worth points; only shared inboxes cost one), and
  // untouched leads follow the score in and out of the review queue.
  const withContacts = withContactItems(parseBreakdown(company.scoreBreakdown), [...confidences, ...found.map(() => 'HIGH' as const)]);
  const breakdown = withPickItem(withContacts, company.pickedAt !== null);
  await saveScore(company.id, breakdown, {
    people: people.length > 0 ? (people as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    contactsCheckedAt: now,
  });
  return { found: found.map((contact) => contact.email), named: named.size, confirmed, dead, unconfirmed: toAsk.length - confirmed - dead.length };
}

/**
 * Checks the contacts of every company worth an email and looks for its people's addresses, product
 * companies first.
 */
export async function findContacts(options: ContactsOptions = {}): Promise<ContactsSummary> {
  const started = Date.now();
  const companies = await companiesToCheck(options);
  const total = companies.length;
  options.onProgress?.({ type: 'start', total });
  log.info(`Checking the contacts of ${total} companies`);

  const summary: ContactsSummary = {
    companies: 0,
    peopleFound: 0,
    peopleNamed: 0,
    confirmed: 0,
    dead: 0,
    unconfirmed: 0,
    failed: 0,
    stoppedBecause: null,
    durationSec: 0,
  };
  const checker = new MailboxChecker();
  const blocked = new AbortController();
  const signal = AbortSignal.any([options.signal ?? shutdownSignal, blocked.signal]);
  const done = () => summary.companies + summary.failed;

  await runPool(
    companies,
    CONCURRENCY,
    async (company) => {
      if (checker.offline) {
        if (summary.stoppedBecause) return;
        summary.stoppedBecause =
          'Stopped: no mail server could be reached. This network blocks outgoing port 25 (mobile hotspots and some ' +
          'broadband do); run this again on another connection. Nothing was changed for the companies left.';
        log.warn(summary.stoppedBecause);
        blocked.abort();
        return;
      }
      try {
        const result = await withDbRetry(() => checkCompanyContacts({ ...company, domain: company.domain! }, checker, options.companyId !== undefined));
        summary.companies++;
        summary.peopleFound += result.found.length;
        summary.peopleNamed += result.named;
        summary.confirmed += result.confirmed;
        summary.dead += result.dead.length;
        summary.unconfirmed += result.unconfirmed;
        options.onProgress?.({ type: 'company', done: done(), total, company: company.name, found: result.found, dead: result.dead });
      } catch (error) {
        if (signal.aborted) return;
        summary.failed++;
        options.onProgress?.({ type: 'failed', done: done(), total, company: company.name, reason: errorMessage(error) });
        log.warn({ company: company.name, reason: errorMessage(error) }, 'Could not check contacts');
      }
    },
    signal,
  );
  summary.durationSec = Math.round((Date.now() - started) / 1000);
  return summary;
}

/** One line per event worth telling, for the terminal and the UI's job log. */
export function describeContactsEvent(event: ContactsProgress): Array<{ message: string; level: 'info' | 'warn' | 'error' }> {
  if (event.type === 'start') {
    const message =
      event.total === 0
        ? "Every company's contacts were checked in the last month."
        : `Checking the contacts of ${event.total} companies with their mail servers (nothing is sent)...`;
    return [{ message, level: 'info' }];
  }
  if (event.type === 'failed') return [{ message: `${event.company}: ${event.reason}`, level: 'error' }];
  return [
    ...(event.found.length > 0 ? [{ message: `${event.company}: found ${event.found.join(', ')}`, level: 'info' as const }] : []),
    ...(event.dead.length > 0 ? [{ message: `${event.company}: ${event.dead.join(', ')} doesn't exist; dropped`, level: 'warn' as const }] : []),
  ];
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run contacts                          check queued contacts with their mail servers, and find the
                                            addresses of the people companies name (nothing is sent)
  npm run contacts -- --city "Navi Mumbai"  one city
  npm run contacts -- --limit 50            at most 50 companies
  npm run contacts -- --force               look again at companies checked in the last month`;

function parseCli(): ContactsOptions | null {
  let values;
  try {
    ({ values } = parseArgs({
      options: { city: { type: 'string' }, limit: { type: 'string' }, force: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    }));
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
  if (values.help) return null;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new UserError(`--limit must be a positive whole number (got "${values.limit}").`);
  return { city: values.city, limit, force: values.force };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    const { stoppedBecause, ...counts } = await findContacts({
      ...options,
      onProgress: (event) => {
        for (const { message } of describeContactsEvent(event)) console.log(event.type === 'start' ? message : `[${event.done}/${event.total}] ${message}`);
      },
    });
    console.log(`\n${renderTable([counts])}`);
    if (stoppedBecause) console.log(stoppedBecause);
    else if (counts.peopleFound > 0) console.log('Next: `npm run personalize` writes their opening lines.');
  });
}
