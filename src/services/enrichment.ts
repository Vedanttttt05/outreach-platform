import { env } from '../config/env.js';
import { HUNTER_MIN_SCORE } from '../config/keywords.js';
import { Prisma, prisma, type Company, type Confidence } from '../db/client.js';
import { hasMailServer, mailDeliverability } from '../utils/dns.js';
import { createLogger } from '../utils/logger.js';
import { isOnline, waitForConnection } from '../utils/network.js';
import { cleanPhones, normalizeWebsite } from '../utils/normalize.js';
import { githubLanguages, githubMemberContacts, hunterContacts } from './contactSources.js';
import { CrawlError, crawlSite, type CrawledPage } from './crawler.js';
import {
  classifyEmail,
  filterEmailCandidates,
  isFreeEmail,
  rankEmails,
  type ClassifiedEmail,
  type EmailCandidate,
  type PageKind,
} from './emailExtractor.js';
import { verdictColumns, withFitVerdict, type FitChecker, type FitVerdict } from './fitCheck.js';
import { collectPeople, pickCompanyPage } from './linkedin.js';
import { detectProductSignals } from './productSignals.js';
import { untouchedLeads } from './rescore.js';
import { scoreCompany, scoreTotals, withSizeItem, type ScoreResult } from './scorer.js';
import { resolveWebsite } from './websiteResolver.js';

const log = createLogger('enrich');

export const MAX_LEADS_PER_COMPANY = 2;
const HOMEPAGE_TEXT_LIMIT = 2_000;
/** Guessed only when nothing was found and the domain has a mail server. */
const GUESSED_MAILBOXES = ['hr', 'careers', 'info'];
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

function scorePages(pages: readonly CrawledPage[], emailConfidences: readonly Confidence[], productCompany: boolean): ScoreResult {
  return scoreCompany({
    productCompany,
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
  let emails = await deliverableOnly(classifyAll(candidates, domain, company.name), company.name);
  let result = scorePages(pages, confidences(emails), company.productCompany);

  // Hunter's free tier is tiny: spend it only on companies still lacking a named contact that would
  // score HUNTER_MIN_SCORE+ with one (a named contact is itself worth points, so compare like that).
  const hasNamedContact = emails.some((e) => e.confidence === 'HIGH');
  if (options.useHunter !== false && domain && !hasNamedContact && scorePages(pages, ['HIGH'], company.productCompany).score >= HUNTER_MIN_SCORE) {
    const hunter = await hunterContacts(domain);
    if (hunter.length > 0) {
      emails = await deliverableOnly(classifyAll([...candidates, ...hunter], domain, company.name), company.name);
      result = scorePages(pages, confidences(emails), company.productCompany);
    }
  }

  // Last resort: common mailboxes, only on a domain that actually receives mail.
  if (emails.length === 0 && domain && (await hasMailServer(domain))) {
    const guesses = GUESSED_MAILBOXES.map((box) => ({ email: `${box}@${domain}`, source: 'PATTERN_GUESS' as const }));
    emails = classifyAll(guesses, domain, company.name);
    result = scorePages(pages, confidences(emails), company.productCompany);
  }

  const home = pages.find((p) => p.kind === 'home');
  const homepageText = home ? home.text.slice(0, HOMEPAGE_TEXT_LIMIT) : company.homepageText;
  const description = company.description ?? home?.description ?? null;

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
  const breakdown = withSizeItem(withFitVerdict(result.breakdown, fitCheck, signals), domain);
  const { score, fitScore } = scoreTotals(breakdown);

  // LinkedIn: the company page and people linked from the site (kept from earlier runs if none now).
  const linkedinLinks = pages.flatMap((p) => p.linkedin);
  const linkedinUrl = pickCompanyPage(linkedinLinks, company.name, domain) ?? company.linkedinUrl;
  const linkedinPeople = collectPeople(linkedinLinks, company.name, domain);

  const qualified = score >= env.MIN_SCORE;
  const languages = company.githubOrg ? await githubLanguages(company.githubOrg) : [];

  const leadsCreated = await prisma.$transaction(async (tx) => {
    // Re-enrichment rebuilds leads nobody has acted on yet (better extraction may find better ones).
    await tx.lead.deleteMany({
      where: {
        companyId: company.id,
        status: { in: ['NEW', 'REJECTED'] },
        personalizedLine: null,
        reviewedAt: null,
        emailLogs: { none: {} },
      },
    });
    const existing = await tx.lead.findMany({ where: { companyId: company.id }, select: { email: true } });
    const taken = new Set(
      (await tx.lead.findMany({ where: { email: { in: emails.map((e) => e.email) } }, select: { email: true } })).map((l) => l.email),
    );
    const chosen = rankEmails(emails, domain)
      .filter((e) => !taken.has(e.email))
      .slice(0, Math.max(0, MAX_LEADS_PER_COMPANY - existing.length));

    await tx.lead.createMany({
      data: chosen.map((e) => ({
        companyId: company.id,
        email: e.email,
        name: e.name,
        role: e.role,
        emailSource: e.source,
        confidence: e.confidence,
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
      score,
      fitScore,
      scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue,
      productSignals: signals ? (signals as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      ...verdictColumns(fitCheck, signals),
      ...(fitCheck ? { fitCheck: fitCheck as unknown as Prisma.InputJsonValue } : {}),
      linkedinUrl,
      // Where to apply: a source's jobs page, else the careers page found on the site.
      jobsUrl: company.jobsUrl ?? pages.find((p) => p.kind === 'careers')?.url ?? null,
      ...(linkedinPeople.length > 0 ? { linkedinPeople: linkedinPeople as unknown as Prisma.InputJsonValue } : {}),
      enrichError: error,
      enrichedAt: new Date(),
    };
    await tx.company.update({ where: { id: company.id }, data });
    return chosen.map((e) => ({ email: e.email, confidence: e.confidence }));
  }, TRANSACTION_OPTIONS);

  return {
    companyId: company.id,
    name: company.name,
    score,
    qualified,
    website,
    pagesCrawled: pages.length,
    leadsCreated,
    fitCheck,
    error,
  };
}
