import { env } from '../config/env.js';
import { HUNTER_MIN_SCORE } from '../config/keywords.js';
import { Prisma, prisma, type Company, type Confidence } from '../db/client.js';
import { hasMailServer, mailDeliverability } from '../utils/dns.js';
import { createLogger } from '../utils/logger.js';
import { isOnline, waitForConnection } from '../utils/network.js';
import { cleanPhones, normalizeWebsite } from '../utils/normalize.js';
import { ycFounders } from '../sources/yc.js';
import { activeField } from './activeProfile.js';
import { closedColumns, closedNotice } from './closedCompany.js';
import { githubLanguages, githubMemberContacts, hunterContacts } from './contactSources.js';
import { companyTypeOf, withTypeItems } from './companyType.js';
import { CrawlError, crawlSite, type CrawledPage } from './crawler.js';
import {
  classifyEmail,
  filterEmailCandidates,
  isFreeEmail,
  OWNER_SOURCES,
  rankEmails,
  type ClassifiedEmail,
  type EmailCandidate,
  type PageKind,
} from './emailExtractor.js';
import { verdictColumns, withFitVerdict, type FitChecker, type FitVerdict } from './fitCheck.js';
import { collectPeople, pickCompanyPage, type LinkedinPerson } from './linkedin.js';
import type { MailboxCheck, MailboxChecker } from './mailboxCheck.js';
import { findPersonContacts, fromLinkedin, mergePeople, parseStoredCompanyPeople, personFor, type Person } from './people.js';
import { openingsColumn, openingsInText, parseStoredOpenings, withOpenings } from './openings.js';
import { detectProductSignals } from './productSignals.js';
import { MAILBOX_NOT_GONE, untouchedLeads } from './rescore.js';
import { scoreCompany, scoreTotals, withPickItem, withSizeItem, type ScoreResult } from './scorer.js';
import { resolveWebsite } from './websiteResolver.js';

const log = createLogger('enrich');

export const MAX_LEADS_PER_COMPANY = 2;
const HOMEPAGE_TEXT_LIMIT = 2_000;
/**
 * Tried when nothing was found, and kept only if the company's mail server confirms the mailbox exists: an
 * unconfirmed guess is the address most likely to bounce. A shared inbox ("info") is never guessed.
 */
const GUESSED_MAILBOXES = ['careers', 'hr', 'jobs'];
/** Pages whose team cards are read for people (a homepage's cards are often clients' testimonials). */
const PEOPLE_PAGES: readonly PageKind[] = ['about', 'team'];
/** A longer name read off a run-together mailbox ("Nidhisingh") isn't how anyone is greeted. */
const MAX_UNSPLIT_NAME = 10;
/** Pages whose text is scored (contact/team pages add noise like addresses and names). */
const SCORED_PAGES: readonly PageKind[] = ['home', 'services', 'technologies', 'about', 'careers'];

export interface EnrichmentOutcome {
  companyId: number;
  name: string;
  score: number;
  qualified: boolean;
  website: string | null;
  pagesCrawled: number;
  leadsCreated: Array<{ email: string; confidence: Confidence }>;
  /** The local model's verdict, when it was asked (or a stored one still applies). */
  fitCheck: FitVerdict | null;
  error: string | null;
}

export interface EnrichCompanyOptions {
  /** Asks the local model what the company does (services/fitCheck.ts); inactive when Ollama isn't running. */
  fitChecker?: FitChecker;
  /** Stops waiting for a lost internet connection (run cancelled). */
  signal?: AbortSignal;
  /** False skips Hunter (reading sites again shouldn't spend its tiny quota on domains it already searched). */
  useHunter?: boolean;
  /** Reads the site for what the company is, not for contacts: the stored ones all stay, and count in the score. */
  keepContacts?: boolean;
  /**
   * With one, the addresses of the people the company names are looked for, and contacts whose mailbox
   * doesn't exist are dropped.
   */
  checker?: MailboxChecker | null;
}

function classifyAll(candidates: readonly EmailCandidate[], domain: string | null, companyName: string): ClassifiedEmail[] {
  return filterEmailCandidates(candidates, domain).map((c) => classifyEmail(c, companyName));
}

/** Lookups made during this run: sites often list several addresses on one domain. */
const deliverability = new Map<string, Promise<'yes' | 'no' | 'unknown'>>();

function domainDeliverability(domain: string) {
  let result = deliverability.get(domain);
  if (!result) {
    result = mailDeliverability(domain);
    deliverability.set(domain, result);
  }
  return result;
}

/**
 * Drops addresses on domains that can't receive mail at all (expired, or no mail or address records).
 * They would only bounce, and bounces hurt the sending account. Unanswered lookups keep the address.
 */
async function deliverableOnly(emails: readonly ClassifiedEmail[], companyName: string): Promise<ClassifiedEmail[]> {
  const kept: ClassifiedEmail[] = [];
  for (const email of emails) {
    const domain = email.email.slice(email.email.indexOf('@') + 1);
    if (isFreeEmail(email.email) || (await domainDeliverability(domain)) !== 'no') kept.push(email);
    else log.debug({ company: companyName, email: email.email }, 'Dropped: its domain cannot receive mail');
  }
  return kept;
}

/**
 * The contacts with what the company's own pages say about them: an address that belongs to a person it
 * names gets that person's name and role ("nidhisingh@" is Nidhi Singh, Co-founder). A name that was only
 * read off a long run-together mailbox is dropped, so the email opens "Hi there," rather than "Hi Nidhisingh,".
 */
export function namedPeople(emails: readonly ClassifiedEmail[], people: readonly Person[]): ClassifiedEmail[] {
  return emails.map((email) => {
    const local = email.email.slice(0, email.email.indexOf('@'));
    const person = email.kind === 'person' || email.kind === 'generic' ? personFor(local, people) : null;
    if (person) return { ...email, confidence: 'HIGH', kind: 'person', name: person.name, role: email.role ?? person.role };
    const unsplit = email.name && !email.name.includes(' ') && email.name.length > MAX_UNSPLIT_NAME;
    return email.kind === 'person' && unsplit && !OWNER_SOURCES.has(email.source) ? { ...email, name: null } : email;
  });
}

/** Everyone the company names: its structured data, its team cards, the profiles it links, and earlier reads. */
function peopleOf(company: Company, pages: readonly CrawledPage[], linkedinPeople: readonly LinkedinPerson[]): Person[] {
  const onPages = pages.flatMap((page) => page.people.filter((p) => p.source === 'data' || PEOPLE_PAGES.includes(page.kind)));
  return mergePeople(onPages, fromLinkedin(linkedinPeople), parseStoredCompanyPeople(company.people));
}

/** The score the pages give the company; one you added yourself has your pick's points and no penalties. */
function scorePages(pages: readonly CrawledPage[], emailConfidences: readonly Confidence[], company: Company): ScoreResult {
  const result = scoreCompany({
    productCompany: company.productCompany,
    text: pages
      .filter((p) => SCORED_PAGES.includes(p.kind))
      .map((p) => p.text)
      .join('\n'),
    careersText: pages
      .filter((p) => p.kind === 'careers')
      .map((p) => p.text)
      .join('\n'),
    emailConfidences,
  });
  const breakdown = withPickItem(result.breakdown, company.pickedAt !== null);
  return { ...result, breakdown, ...scoreTotals(breakdown) };
}

const confidences = (emails: readonly ClassifiedEmail[]) => emails.map((e) => e.confidence);

/**
 * Companies whose homepage failed for a reason that passes (a timeout, a dropped connection), never
 * read since: worth another try. Domains that don't exist or bad certificates aren't retried.
 */
export const RETRY_UNREACHABLE_WHERE = {
  enrichedAt: { not: null },
  homepageText: null,
  OR: ['timeout', 'aborted', 'ECONNRESET', 'ETIMEDOUT', 'socket hang up'].map((reason) => ({
    enrichError: { contains: reason, mode: 'insensitive' as const },
  })),
} satisfies Prisma.CompanyWhereInput;

/**
 * Companies that are unclear only because their site was read before the app looked for what a company is: a
 * product's pricing and sign-up, an agency's services and clients. Only the ones it matters for: they qualify,
 * or the AI check names a product of theirs that the site has to back up.
 */
export const uncheckedWhere = (): Prisma.CompanyWhereInput => ({
  enrichedAt: { not: null },
  homepageText: { not: null },
  productSignals: { equals: Prisma.DbNull },
  AND: [
    { OR: [{ companyType: 'UNCLEAR' }, { companyType: null }] },
    { OR: [{ score: { gte: env.MIN_SCORE } }, { fitCheck: { path: ['product'], string_contains: '' } }] },
  ],
});

/** With many sites read at once, a save may wait for a free connection (Prisma's default is 2 s). */
const TRANSACTION_OPTIONS = { maxWait: 15_000, timeout: 30_000 };

/** Sets a resolved domain only if no other company has it (the column is unique). */
async function freeDomain(domain: string | null, companyId: number): Promise<string | null> {
  if (!domain) return null;
  const owner = await prisma.company.findUnique({ where: { domain }, select: { id: true } });
  return owner && owner.id !== companyId ? null : domain;
}

interface SiteRead {
  website: string | null;
  pages: CrawledPage[];
  crawledHost: string | null;
  error: string | null;
}

/** The company's website (resolved if missing) and the pages read from it. */
async function readSite(company: Company): Promise<SiteRead> {
  const website = company.website ?? (await resolveWebsite(company.normalizedName));
  if (!website) return { website, pages: [], crawledHost: null, error: 'No website found' };
  try {
    const crawl = await crawlSite(website, company.name);
    return { website, pages: crawl.pages, crawledHost: crawl.host, error: null };
  } catch (e) {
    return { website, pages: [], crawledHost: null, error: e instanceof CrawlError ? e.message : `Crawl failed: ${(e as Error).message}` };
  }
}

/**
 * Enriches one company: website (resolved if missing) -> crawl -> contacts -> score -> leads.
 * Never throws for site problems; those are recorded in `enrichError` and the company is still scored.
 * Throws OfflineError when this machine's connection stays down (nothing is saved then).
 */
export async function enrichCompany(company: Company, options: EnrichCompanyOptions = {}): Promise<EnrichmentOutcome> {
  let read = await readSite(company);
  // Offline (Wi-Fi dropped, laptop asleep) isn't the site's fault: wait for the connection and read it
  // again, rather than saving an empty read that later runs would never retry.
  if (read.pages.length === 0 && !(await isOnline())) {
    await waitForConnection(options.signal);
    read = await readSite(company);
  }
  const { website, pages, crawledHost, error } = read;

  // A site that is down today mustn't wipe what an earlier read of it found (score, contacts, links).
  if (pages.length === 0 && company.enrichedAt && company.homepageText) {
    const note = `${error ?? 'Nothing could be read'}; kept the score from ${company.enrichedAt.toISOString().slice(0, 10)}`;
    await prisma.company.update({ where: { id: company.id }, data: { enrichError: note } });
    return {
      companyId: company.id,
      name: company.name,
      score: company.score,
      qualified: company.score >= env.MIN_SCORE,
      website,
      pagesCrawled: 0,
      leadsCreated: [],
      fitCheck: null,
      error: note,
    };
  }

  const domain =
    company.domain ?? (crawledHost ? crawledHost.replace(/^www\d*\./, '') : null) ?? normalizeWebsite(website)?.domain ?? null;

  // Contacts: site pages, directory listings, GitHub org members.
  const candidates: EmailCandidate[] = [
    ...pages.flatMap((p) => p.emails.map((email) => ({ email, source: 'SCRAPED_SITE' as const, page: p.kind }))),
    ...company.discoveredEmails.map((email) => ({ email, source: 'LISTING' as const })),
  ];
  if (company.githubOrg) candidates.push(...(await githubMemberContacts(company.githubOrg)));

  // LinkedIn: the company page and people linked from the site (kept from earlier runs if none now).
  const linkedinLinks = pages.flatMap((p) => p.linkedin);
  const linkedinUrl = pickCompanyPage(linkedinLinks, company.name, domain) ?? company.linkedinUrl;
  const linkedinPeople = collectPeople(linkedinLinks, company.name, domain);
  let people = peopleOf(company, pages, linkedinPeople);

  // Its contacts already stored, when this read isn't about looking for them again.
  const kept = options.keepContacts
    ? (await prisma.lead.findMany({ where: { companyId: company.id, ...MAILBOX_NOT_GONE }, select: { confidence: true } })).map((lead) => lead.confidence)
    : [];

  const usable = async (found: readonly EmailCandidate[]) => namedPeople(await deliverableOnly(classifyAll(found, domain, company.name), company.name), people);
  const score = () => scorePages(pages, [...confidences(emails), ...kept], company);
  const { checker } = options;
  let emails = await usable(candidates);
  /** What the mail server said about each address asked about. */
  const checks = new Map<string, MailboxCheck>();
  const hasNamedContact = () => kept.includes('HIGH') || emails.some((e) => e.confidence === 'HIGH');
  const scoreWithNamedContact = scorePages(pages, ['HIGH'], company).score;

  // Most sites publish only a shared inbox but name their founders: find the address of the people the
  // company names (a YC startup's founders are on its YC page), confirmed by its mail server.
  if (checker && domain && !isFreeEmail(`x@${domain}`) && !hasNamedContact() && scoreWithNamedContact >= env.MIN_SCORE) {
    if (company.productCompany) people = mergePeople(await ycFounders(domain), people);
    for (const { email, person, check } of await findPersonContacts(people, domain, emails.map(({ email, name }) => ({ email, name: name ?? null })), checker)) {
      checks.set(email, check);
      emails.push({ email, source: 'NAME_PATTERN', confidence: 'HIGH', kind: 'person', name: person.name, role: person.role });
    }
  }

  // Hunter's free tier is tiny: spend it only on companies still lacking a named contact that would
  // score HUNTER_MIN_SCORE+ with one (a named contact is itself worth points, so compare like that).
  if (options.useHunter !== false && domain && !hasNamedContact() && scoreWithNamedContact >= HUNTER_MIN_SCORE) {
    const known = new Set(emails.map((e) => e.email));
    emails.push(...(await usable(await hunterContacts(domain))).filter((e) => !known.has(e.email)));
  }

  // Last resort: the usual hiring mailboxes, kept only when the mail server confirms they exist.
  if (emails.length === 0 && checker && domain && (await hasMailServer(domain))) {
    const guesses = classifyAll(GUESSED_MAILBOXES.map((box) => ({ email: `${box}@${domain}`, source: 'PATTERN_GUESS' as const })), domain, company.name);
    const answers = await checker.checkMany(guesses.map((g) => g.email));
    const confirmed = guesses.find((g) => answers.get(g.email)?.status === 'valid');
    if (confirmed) {
      checks.set(confirmed.email, answers.get(confirmed.email)!);
      emails = [{ ...confirmed, confidence: 'MEDIUM', kind: 'hiring' }];
    }
  }

  // Before a company is queued, its best contacts are checked with its mail server: an address that
  // doesn't exist would bounce, and bounces are what gets a sending account flagged.
  if (checker && (score().score >= env.MIN_SCORE - 2 || company.productCompany)) {
    const unasked = rankEmails(emails, domain).slice(0, MAX_LEADS_PER_COMPANY + 2).map((e) => e.email).filter((email) => !checks.has(email));
    for (const [email, check] of await checker.checkMany(unasked)) checks.set(email, check);
    emails = emails.filter((e) => checks.get(e.email)?.status !== 'invalid');
  }
  const result = score();

  const home = pages.find((p) => p.kind === 'home');
  const homepageText = home ? home.text.slice(0, HOMEPAGE_TEXT_LIMIT) : company.homepageText;
  const description = company.description ?? home?.description ?? null;

  // "Acme has shut down.": then nobody there is emailed.
  const closed = home ? closedNotice({ name: company.name, domain, texts: [home.title, home.description, home.text] }) : company.closedNotice;

  // Pricing, sign-up, docs... or a services menu and client work: product company or agency?
  const signals = pages.length > 0 ? detectProductSignals(pages, crawledHost ?? domain ?? '', company.name) : null;

  // The local model's read of the site, for companies near or above the bar and product-looking ones.
  const fitCheck = options.fitChecker
    ? await options.fitChecker.verdictFor(
        { name: company.name, domain, description, homepageText, matchedKeywords: result.matchedKeywords },
        company.fitCheck,
        result.score,
        signals,
      )
    : null;

  // Jobs its careers page names, with that page as the place to apply.
  const careers = pages.filter((p) => p.kind === 'careers');
  const openings =
    pages.length > 0
      ? withOpenings(company.openings, 'site', openingsInText(careers.map((p) => p.text).join('\n')).map((title) => ({ title, url: careers[0]!.url, location: null, source: 'site' })))
      : parseStoredOpenings(company.openings);
  const columns = verdictColumns(fitCheck, signals);
  const typed = { ...company, ...columns, domain, openings };
  const companyType = companyTypeOf(typed, { signals, kind: fitCheck?.kind ?? null });
  const breakdown = withPickItem(
    withTypeItems(withSizeItem(withFitVerdict(result.breakdown, fitCheck, signals), domain), companyType, typed, signals),
    company.pickedAt !== null,
  );
  const totals = scoreTotals(breakdown);

  const qualified = totals.score >= env.MIN_SCORE;
  const languages = company.githubOrg ? await githubLanguages(company.githubOrg) : [];

  const leadsCreated = await prisma.$transaction(async (tx) => {
    // Re-enrichment rebuilds leads nobody has acted on yet (better extraction may find better ones).
    if (!options.keepContacts) {
      await tx.lead.deleteMany({
        where: {
          companyId: company.id,
          status: { in: ['NEW', 'REJECTED'] },
          personalizedLine: null,
          reviewedAt: null,
          emailSource: { not: 'MANUAL' }, // typed in by you
          emailLogs: { none: {} },
        },
      });
    }
    const existing = await tx.lead.count({ where: { companyId: company.id, ...MAILBOX_NOT_GONE } });
    const taken = new Set(
      (await tx.lead.findMany({ where: { email: { in: emails.map((e) => e.email) } }, select: { email: true } })).map((l) => l.email),
    );
    const chosen = rankEmails(emails, domain)
      .filter((e) => !taken.has(e.email))
      .slice(0, Math.max(0, MAX_LEADS_PER_COMPANY - existing));

    const now = new Date();
    await tx.lead.createMany({
      data: chosen.map((e) => ({
        companyId: company.id,
        email: e.email,
        name: e.name,
        role: e.role,
        emailSource: e.source,
        confidence: e.confidence,
        mailboxCheck: checks.get(e.email)?.status ?? null,
        mailboxCheckedAt: checks.has(e.email) ? now : null,
        status: qualified ? ('NEW' as const) : ('REJECTED' as const),
      })),
      skipDuplicates: true,
    });
    // Re-scoring can move untouched leads between NEW and REJECTED; reviewed, approved or contacted ones stay as they are.
    await tx.lead.updateMany({ where: untouchedLeads(company.id), data: { status: qualified ? 'NEW' : 'REJECTED' } });

    const data: Prisma.CompanyUpdateInput = {
      website: company.website ?? website,
      domain: company.domain ?? (await freeDomain(domain, company.id)),
      homepageText,
      description,
      phone: cleanPhones(company.phone, ...pages.flatMap((p) => p.phones)),
      hasCareersPage: pages.some((p) => p.kind === 'careers'),
      mentionsInternship: result.mentionsInternship,
      techStack: [...new Set([...company.techStack, ...languages, ...result.techStack])],
      matchedKeywords: result.matchedKeywords,
      ...totals,
      scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
      productSignals: signals ? (signals as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      ...columns,
      companyType,
      ...closedColumns(company, closed),
      ...(pages.length > 0 && activeField().targeting ? { openings: openingsColumn(openings) } : {}),
      ...(fitCheck ? { fitCheck: fitCheck as unknown as Prisma.InputJsonValue } : {}),
      linkedinUrl,
      // Where to apply: a source's jobs page, else the careers page found on the site.
      jobsUrl: company.jobsUrl ?? pages.find((p) => p.kind === 'careers')?.url ?? null,
      ...(linkedinPeople.length > 0 ? { linkedinPeople: linkedinPeople as unknown as Prisma.InputJsonValue } : {}),
      ...(people.length > 0 ? { people: people as unknown as Prisma.InputJsonValue } : {}),
      ...(checker ? { contactsCheckedAt: now } : {}),
      enrichError: error,
      enrichedAt: now,
    };
    await tx.company.update({ where: { id: company.id }, data });
    return chosen.map((e) => ({ email: e.email, confidence: e.confidence }));
  }, TRANSACTION_OPTIONS);

  return {
    companyId: company.id,
    name: company.name,
    score: totals.score,
    qualified,
    website,
    pagesCrawled: pages.length,
    leadsCreated,
    fitCheck,
    error,
  };
}
