import * as cheerio from 'cheerio';
import { hostMatches } from '../config/domains.js';
import { prisma, type LeadStatus, type Prisma } from '../db/client.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { cleanCompanyName, normalizeCompanyName, normalizeEmail, normalizeWebsite, shortCompanyName } from '../utils/normalize.js';
import { activeField, isBigCompany } from './activeProfile.js';
import type { Pitch } from './composer.js';
import { fetchHtml } from './crawler.js';
import { domainLabel, isFreeEmail, isSharedInbox, personNameFromLocal } from './emailExtractor.js';
import { registrableDomain } from './productSignals.js';
import { resolveWebsite } from './websiteResolver.js';

// Companies you add yourself ("Add a company" on the Review page): from their website, the address of
// someone there, or a job post. Wellfound links are only read as text (Wellfound blocks robots). Lever,
// Greenhouse and Ashby posts are read through the public APIs their job boards are built on, and any other
// post page through the JobPosting data it publishes. The company is stored as yours (pickedAt): it
// qualifies whatever its site says (withPickItem in scorer.ts), and its first email asks for a full-time
// job or an internship, as you chose.

const log = createLogger('picks');

/** A contact we've written to or heard from: the company is in touch already. */
const IN_TOUCH: LeadStatus[] = ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2', 'REPLIED', 'UNSUBSCRIBED'];
/** How long the lookup waits for a job board or a homepage before going on without it. */
const LOOKUP_TIMEOUT_MS = 10_000;
const MAX_ROLE_LENGTH = 80;

// ─── Job posts ──────────────────────────────────────────────────────────────

type Board = 'wellfound' | 'yc' | 'lever' | 'greenhouse' | 'ashby' | 'workable' | 'other';

/**
 * Job boards by host, and how their URLs name the company and the post. The patterns capture `handle`
 * (the company on the board), and `post` and `slug` (the post) when present.
 */
const BOARD_URLS: ReadonlyArray<readonly [host: string, board: Board, path: RegExp]> = [
  ['wellfound.com', 'wellfound', /^\/company\/(?<handle>[\w-]+)(?:\/jobs\/(?<post>\d+)-(?<slug>[\w-]+))?/i],
  ['wellfound.com', 'wellfound', /^\/jobs\/(?<post>\d+)-(?<slug>[\w-]+)/i],
  ['angel.co', 'wellfound', /^\/company\/(?<handle>[\w-]+)(?:\/jobs\/(?<post>\d+)-(?<slug>[\w-]+))?/i],
  ['ycombinator.com', 'yc', /^\/companies\/(?<handle>[\w-]+)(?:\/jobs\/(?<post>\w+)-(?<slug>[\w-]+))?/i],
  ['jobs.lever.co', 'lever', /^\/(?<handle>[\w.-]+)(?:\/(?<post>[0-9a-f-]{36}))?/i],
  ['greenhouse.io', 'greenhouse', /^\/(?!embed\/)(?<handle>[\w-]+)(?:\/jobs\/(?<post>\d+))?/i],
  ['jobs.ashbyhq.com', 'ashby', /^\/(?<handle>[\w.%-]+)(?:\/(?<post>[0-9a-f-]{36}))?/i],
  ['apply.workable.com', 'workable', /^\/(?<handle>[\w-]+)(?:\/j\/(?<post>\w+))?/i],
];

/** Boards whose pages this app never reads: they forbid robots (only the URL's own text is used). */
const UNREAD_BOARDS = ['wellfound.com', 'angel.co', 'linkedin.com', 'naukri.com', 'indeed.com', 'glassdoor.com', 'glassdoor.co.in'];
/** Hosts that are job boards, not anyone's website: a link to one is read as a job post. */
const BOARD_HOSTS = [
  ...new Set(BOARD_URLS.map(([host]) => host)),
  ...UNREAD_BOARDS,
  'workatastartup.com',
  'smartrecruiters.com',
  'recruitee.com',
  'breezy.hr',
  'teamtailor.com',
  'cutshort.io',
  'instahyre.com',
  'internshala.com',
];

export interface JobLink {
  url: string;
  board: Board;
  /** The company as the board names it in the URL ("acme-labs"), when it does. */
  handle: string | null;
  /** The post's id on the board. */
  post: string | null;
  /** The role as the URL spells it ("backend-engineer-node-js"), when it does. */
  slug: string | null;
}

const withScheme = (raw: string) => (/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim().replace(/^\/+/, '')}`);

const hostOf = (url: string): string => (URL.parse(url)?.hostname ?? '').toLowerCase().replace(/^www\d*\./, '');

/** A link to a job board (Wellfound, Lever, LinkedIn jobs...) rather than a company's own website. */
export const isJobBoard = (raw: string): boolean => hostMatches(hostOf(withScheme(raw)), BOARD_HOSTS);

/** What a job post's URL says about the company and the role, without reading the page. */
export function parseJobLink(raw: string): JobLink {
  const url = withScheme(raw);
  const host = hostOf(url);
  const parsed = URL.parse(url);
  const none = { handle: null, post: null, slug: null };
  if (!parsed) return { url, board: 'other', ...none };
  if (hostMatches(host, ['greenhouse.io']) && parsed.pathname.startsWith('/embed/')) {
    return { url, board: 'greenhouse', handle: parsed.searchParams.get('for') || null, post: parsed.searchParams.get('token') || null, slug: null };
  }
  for (const [boardHost, board, pattern] of BOARD_URLS) {
    const groups = hostMatches(host, [boardHost]) ? pattern.exec(parsed.pathname)?.groups : undefined;
    if (groups) return { url, board, handle: groups.handle ?? null, post: groups.post ?? null, slug: groups.slug ?? null };
  }
  return { url, board: 'other', ...none };
}

/** Words written their own way when a URL's words are turned back into a title. */
const TITLE_WORDS = new Map(
  Object.entries({
    sde: 'SDE', sde1: 'SDE-1', sde2: 'SDE-2', sre: 'SRE', api: 'API', apis: 'APIs', ai: 'AI', ml: 'ML',
    qa: 'QA', ui: 'UI', ux: 'UX', ios: 'iOS', devops: 'DevOps', fullstack: 'Full-Stack', i: 'I', ii: 'II',
    iii: 'III', iv: 'IV', and: 'and', of: 'of', for: 'for', llm: 'LLM', llms: 'LLMs', nlp: 'NLP',
    aws: 'AWS', gcp: 'GCP', saas: 'SaaS', b2b: 'B2B', golang: 'Golang', nodejs: 'Node.js', sql: 'SQL',
  }),
);
/** Words that end the role in a URL: what follows is where or how ("backend-engineer-remote-india"). */
const SLUG_TAIL =
  /\b(?:remote|hybrid|onsite|on site|india|bangalore|bengaluru|mumbai|pune|delhi|gurgaon|gurugram|noida|hyderabad|chennai|kolkata|ahmedabad|wfh|full time|fulltime|part time|contract|internship)\b.*$/i;
/** Words that name the job itself: technologies after the last of them go in brackets. */
const ROLE_NOUNS = new Set([
  'engineer', 'developer', 'programmer', 'architect', 'lead', 'scientist', 'sde', 'sre', 'manager', 'designer',
  'analyst', 'intern', 'specialist', 'consultant', 'administrator',
]);
/** Technologies a URL names after the role: "backend-engineer-node-js" is "Backend Engineer (Node.js)". */
const TECH_WORDS = new Set([
  'node.js', 'react.js', 'next.js', 'vue.js', 'python', 'golang', 'go', 'java', 'ruby', 'rails', 'django', 'react',
  'kotlin', 'swift', 'flutter', 'typescript', 'javascript', 'rust', 'elixir', 'php', 'laravel', 'aws', 'gcp',
  'kubernetes', 'scala', 'c++', 'android', 'postgres', 'postgresql', 'ml', 'ai', 'llm', 'llms', 'fastapi', 'spring',
]);

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const titleWord = (word: string) => TITLE_WORDS.get(word) ?? capitalize(word);

/** "senior-backend-engineer-node-js-remote" -> "Senior Backend Engineer (Node.js)". A guess for you to check. */
export function roleFromSlug(slug: string | null): string | null {
  if (!slug) return null;
  const text = slug
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b(\w+) js\b/g, '$1.js')
    .replace(SLUG_TAIL, '')
    .trim();
  const words = text.split(/\s+/).filter(Boolean);
  const lastNoun = words.findLastIndex((word) => ROLE_NOUNS.has(word));
  const tail = lastNoun >= 0 ? words.slice(lastNoun + 1) : [];
  const techTail = tail.length > 0 && tail.every((word) => TECH_WORDS.has(word));
  const role = (techTail ? words.slice(0, lastNoun + 1) : words).map(titleWord).join(' ');
  const full = techTail ? `${role} (${tail.map(titleWord).join(', ')})` : role;
  return full.length >= 2 ? full.slice(0, MAX_ROLE_LENGTH) : null;
}

/** Locations and kinds of work in brackets after a title: "Backend Engineer (Remote, India)". */
const TRAILING_DETAILS =
  /\s*[([][^)\]]*\b(?:remote|hybrid|onsite|on-site|india|bangalore|bengaluru|mumbai|pune|delhi|gurgaon|gurugram|noida|hyderabad|chennai|wfh|full[- ]time|part[- ]time|contract|anywhere|worldwide|apac|emea|us|usa)\b[^)\]]*[)\]]\s*$/i;

const compact = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A job post's title as an email can use it: "Job Application for Backend Engineer at Acme" ->
 * "Backend Engineer", "Acme - Backend Engineer (Remote)" -> "Backend Engineer".
 */
export function cleanRole(title: string | null | undefined, company: string | null = null): string | null {
  if (!title) return null;
  let text = title
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:job application for|apply for|apply now:?|careers?:|job:|hiring:?)\s+/i, '');
  const shortName = company ? shortCompanyName(company) : '';
  const companyKey = compact(shortName);
  if (companyKey) {
    text = text.replace(new RegExp(`\\s+(?:at|@)\\s+${escapeRegex(shortName)}.*$`, 'i'), '');
    const segments = text.split(/\s+[-–—|·•@]\s+|\s+at\s+/).filter((segment) => segment.trim());
    const isCompany = (segment: string) => {
      const key = compact(segment);
      if (key === companyKey || key === 'jobs' || key === 'careers') return true;
      // Short names ("Zo") only as a whole segment: "zo" is inside too many words.
      return companyKey.length >= 3 && (key.includes(companyKey) || (key.length >= 3 && companyKey.includes(key)));
    };
    text = segments.find((segment) => !isCompany(segment)) ?? segments[0] ?? text;
  } else {
    text = text.split(/\s+[|·•]\s+/)[0] ?? text;
  }
  text = text.replace(TRAILING_DETAILS, '').replace(/^[ \-–—|:]+|[ \-–—|:]+$/g, '');
  return text.length >= 2 ? text.slice(0, MAX_ROLE_LENGTH) : null;
}

/** A careers site's name as the company's: "Careers at Acme" and "Acme Careers" -> "Acme". */
export function companyFromSiteName(name: string | null | undefined): string | null {
  const text = (name ?? '')
    .replace(/^\s*(?:careers?|jobs|work)\s+(?:at|@|with)\s+/i, '')
    .replace(/\s*[-|:]?\s+(?:careers?|jobs|job board|hiring)\s*$/i, '')
    .trim();
  return text || null;
}

export interface JobPost {
  role: string | null;
  /** The company as the post names it. */
  company: string | null;
  /** The company's website, when the post links it. */
  website: string | null;
}

const NO_POST: JobPost = { role: null, company: null, website: null };

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Every object of a page's structured data (JSON-LD), @graph entries included. */
function structuredData($: cheerio.CheerioAPI): JsonObject[] {
  const objects = (value: unknown): JsonObject[] => {
    if (Array.isArray(value)) return value.flatMap(objects);
    return isObject(value) ? [value, ...(Array.isArray(value['@graph']) ? objects(value['@graph']) : [])] : [];
  };
  return $('script[type="application/ld+json" i]')
    .toArray()
    .flatMap((script) => {
      try {
        return objects(JSON.parse($(script).text()));
      } catch {
        return []; // broken JSON: as if it weren't there
      }
    });
}

/** The role and company from a job post page: its JobPosting data, else its title. */
export function jobPostFromHtml(html: string): JobPost {
  const $ = cheerio.load(html);
  const posting = structuredData($).find((item) => [item['@type']].flat().includes('JobPosting'));
  if (posting) {
    const org = isObject(posting.hiringOrganization) ? posting.hiringOrganization : {};
    const company = companyFromSiteName(asText(org.name));
    const website = [org.sameAs, org.url].map(asText).find((url) => url?.startsWith('http')) ?? null;
    return { role: cleanRole(asText(posting.title), company), company, website };
  }
  const company = companyFromSiteName($('meta[property="og:site_name" i]').attr('content'));
  const title = $('meta[property="og:title" i]').attr('content') || $('title').first().text();
  return { role: cleanRole(title, company), company, website: null };
}

/**
 * Reads the post where that is allowed: the public APIs behind Lever, Greenhouse and Ashby boards, or the
 * page's own JobPosting data. Wellfound and LinkedIn pages are never read; their URL is all there is.
 */
async function readJobPost({ url, board, handle, post }: JobLink): Promise<JobPost> {
  const get = async (api: string): Promise<JsonObject> => {
    const data = await fetchJson<unknown>(api, { timeoutMs: LOOKUP_TIMEOUT_MS });
    return isObject(data) ? data : {};
  };
  if (board === 'lever' && handle && post) {
    return { ...NO_POST, role: cleanRole(asText((await get(`https://api.lever.co/v0/postings/${handle}/${post}`)).text)) };
  }
  if (board === 'greenhouse' && handle) {
    const api = `https://boards-api.greenhouse.io/v1/boards/${handle}`;
    if (!post) return { ...NO_POST, company: asText((await get(api)).name) };
    const data = await get(`${api}/jobs/${post}`);
    const company = asText(data.company_name);
    return { ...NO_POST, role: cleanRole(asText(data.title), company), company };
  }
  if (board === 'ashby' && handle && post) {
    const { jobs } = await get(`https://api.ashbyhq.com/posting-api/job-board/${handle}`);
    const job = Array.isArray(jobs) ? jobs.filter(isObject).find((j) => j.id === post) : undefined;
    return { ...NO_POST, role: cleanRole(asText(job?.title)) };
  }
  if (board === 'wellfound' || board === 'yc' || hostMatches(hostOf(url), UNREAD_BOARDS)) return NO_POST;
  const page = await fetchHtml(url, LOOKUP_TIMEOUT_MS);
  return page ? jobPostFromHtml(page.html) : NO_POST;
}

// ─── Looking a company up ───────────────────────────────────────────────────

/** "acme-labs" -> "Acme Labs". */
export function nameFromHandle(handle: string | null | undefined): string | null {
  return (handle ?? '').split(/[-_.%\d]+/).filter(Boolean).map(capitalize).join(' ') || null;
}

/**
 * The company's name as its homepage gives it: its site name, else the part of the title that matches the
 * domain ("Home | Acme" on acme.io -> "Acme").
 */
export function nameFromHomepage(html: string, domain: string): string | null {
  const $ = cheerio.load(html);
  const label = compact(domainLabel(domain));
  const candidates = [
    $('meta[property="og:site_name" i]').attr('content'),
    $('meta[name="application-name" i]').attr('content'),
    ...$('title').first().text().split(/\s+[-–—|·•:]\s+|\s*[|·•]\s*/),
  ];
  for (const candidate of candidates) {
    const name = cleanCompanyName(candidate ?? '');
    const key = compact(name);
    // A name, not a sentence or an address ("Redirecting to www.acme.co.in").
    if (name.includes('.') || name.split(/\s+/).length > 4 || name.length < 2 || name.length > 60) continue;
    if (key && (label.includes(key) || key.includes(label))) return name;
  }
  return null;
}

/** What could be found out about the company before it is added (shown in the form to check). */
export interface Lookup {
  website: string;
  /** Null on shared hosts (sites.google.com/view/acme). */
  domain: string | null;
  name: string | null;
  role: string | null;
  jobUrl: string | null;
  email: string | null;
  /** The stored company with this domain. */
  existing: { id: number; name: string; inTouch: string | null; picked: boolean } | null;
  notes: string[];
}

async function homepageName(website: string, domain: string): Promise<string | null> {
  const page = await fetchHtml(website, LOOKUP_TIMEOUT_MS).catch(() => null);
  return page && nameFromHomepage(page.html, domain);
}

async function findExisting(domain: string): Promise<Lookup['existing']> {
  const company = await prisma.company.findUnique({
    where: { domain },
    select: { id: true, name: true, pickedAt: true, leads: { where: { status: { in: IN_TOUCH } }, select: { email: true }, take: 1 } },
  });
  return company && { id: company.id, name: company.name, inTouch: company.leads[0]?.email ?? null, picked: company.pickedAt !== null };
}

export interface LookupInput {
  website?: string | null;
  jobUrl?: string | null;
  email?: string | null;
}

/**
 * Works out the company from what you pasted: its website, a job post or someone's address there. A job
 * board link pasted as the website is taken as the job post. Throws when no company can be told.
 */
export async function lookUp(input: LookupInput): Promise<Lookup> {
  const notes: string[] = [];
  let rawWebsite = input.website?.trim() || null;
  let rawJob = input.jobUrl?.trim() || null;
  if (rawWebsite && !rawJob && isJobBoard(rawWebsite)) [rawJob, rawWebsite] = [rawWebsite, null];

  const typed = input.email?.trim() || null;
  const email = normalizeEmail(typed);
  if (typed && !email) throw new UserError(`"${typed}" isn't an email address.`);

  const link = rawJob ? parseJobLink(rawJob) : null;
  let post = NO_POST;
  let role: string | null = null;
  if (link) {
    try {
      post = await readJobPost(link);
    } catch (error) {
      log.debug({ url: link.url, reason: errorMessage(error) }, "Couldn't read the job post");
      notes.push("The job post couldn't be read; type the role yourself.");
    }
    role = post.role ?? roleFromSlug(link.slug);
    if (role && !post.role) notes.push('The role was read off the link: check it.');
  }

  if (rawWebsite && isJobBoard(rawWebsite)) {
    throw new UserError("That's a job board link, not the company's website: paste it as the job post.");
  }
  let site = normalizeWebsite(rawWebsite);
  if (rawWebsite && !site) throw new UserError(`"${rawWebsite}" isn't a company website (social profiles and directories don't count).`);
  site ??= normalizeWebsite(post.website);
  // A post on the company's own careers site (careers.acme.io): the company is acme.io.
  if (!site && link?.board === 'other' && !isJobBoard(link.url)) site = normalizeWebsite(registrableDomain(hostOf(link.url)));
  if (!site && email && !isFreeEmail(email)) site = normalizeWebsite(email.slice(email.indexOf('@') + 1));

  const boardName = post.company ?? nameFromHandle(link?.handle);
  if (!site && boardName) {
    site = normalizeWebsite(await resolveWebsite(normalizeCompanyName(boardName)));
    if (site) notes.push(`Found ${site.domain ?? site.url} for ${boardName}: check it's theirs.`);
  }
  if (!site) {
    if (boardName) throw new UserError(`Couldn't find ${boardName}'s website from the link: paste it too.`);
    if (link && isJobBoard(link.url)) throw new UserError(`${hostOf(link.url)} pages can't be read, so paste the company's website too.`);
    if (email) throw new UserError(`${email} doesn't say which company it is: paste the company's website too.`);
    throw new UserError("Paste the company's website (or a job post, or the email of someone there).");
  }

  const { url: website, domain } = site;
  const existing = domain ? await findExisting(domain) : null;
  const name =
    existing?.name ??
    (domain ? await homepageName(website, domain) : null) ??
    (boardName ? cleanCompanyName(boardName) : null) ??
    (domain ? nameFromHandle(domainLabel(domain)) : null);
  if (existing?.inTouch) notes.push(`You're already writing to ${existing.name} (${existing.inTouch}).`);
  return { website, domain, name, role, jobUrl: link?.url ?? null, email, existing, notes };
}

// ─── Adding it ──────────────────────────────────────────────────────────────

export interface PickRequest extends LookupInput {
  role?: string | null;
  name?: string | null;
  /** What its first email asks for. */
  pitch: Pitch;
}

export interface Picked {
  companyId: number;
  name: string;
  created: boolean;
  /** The address you typed, as stored (null without one). */
  email: string | null;
  notes: string[];
}

/**
 * Stores the company as yours (a new one, or the one already stored with its domain) with what its first
 * email asks for, and the address you typed as a contact. The site is read afterwards (jobs/pick.ts).
 */
export async function addPick(request: PickRequest): Promise<Picked> {
  const found = await lookUp(request);
  const { website, domain, email, notes } = found;
  const name = (request.name?.trim() ? cleanCompanyName(request.name) : null) || found.name || domain || website;
  const role = request.role?.trim() ? cleanRole(request.role) : found.role;
  // Where the field knows its big companies, their shared inboxes are never written to (whoToEmail.ts).
  if (email && activeField().targeting && isBigCompany(domain) && isSharedInbox(email)) {
    throw new UserError(`${email} is a shared inbox, and ${name} is too big for a cold email to one: apply on its site, or add the address of a person there.`);
  }
  const now = new Date();
  const values = {
    pitch: request.pitch,
    openRole: request.pitch === 'job' ? role : null,
    ...(found.jobUrl ? { jobsUrl: found.jobUrl, hiring: true } : {}),
  } satisfies Prisma.CompanyUpdateInput;

  return prisma.$transaction(async (tx) => {
    const stored = domain ? await tx.company.findUnique({ where: { domain } }) : null;
    const company = stored
      ? await tx.company.update({
          where: { id: stored.id },
          data: { ...values, pickedAt: stored.pickedAt ?? now, website: stored.website ?? website },
        })
      : await tx.company.create({
          data: { ...values, name, normalizedName: normalizeCompanyName(name) || domain || name, source: 'MANUAL', website, domain, pickedAt: now },
        });

    if (email) {
      const yours = { companyId: company.id, emailSource: 'MANUAL', confidence: 'HIGH' } as const;
      const lead = await tx.lead.findUnique({ where: { email } });
      if (!lead) {
        await tx.lead.create({ data: { ...yours, email, name: personNameFromLocal(email.slice(0, email.indexOf('@')), company.name) } });
      } else if (lead.status === 'REJECTED') {
        // Yours now: back in Review at this company, whatever was decided about it before.
        await tx.lead.update({ where: { id: lead.id }, data: { ...yours, status: 'NEW', reviewedAt: null } });
      } else if (lead.status === 'NEW' || lead.status === 'READY') {
        await tx.lead.update({ where: { id: lead.id }, data: yours });
      } else {
        notes.push(`${email} was emailed before (${lead.status.toLowerCase().replaceAll('_', ' ')}); it isn't queued again.`);
      }
    }
    return { companyId: company.id, name: company.name, created: stored === null, email, notes };
  });
}

/** Changes what a company's first email asks for (and the role, for a job). */
export async function setPitch(companyId: number, pitch: Pitch, role: string | null): Promise<{ id: number; pitch: Pitch; openRole: string | null }> {
  if (!(await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new UserError(`Company #${companyId} not found`);
  const { openRole } = await prisma.company.update({
    where: { id: companyId },
    // Back to an internship keeps the role, for changing your mind again.
    data: { pitch, ...(pitch === 'job' ? { openRole: cleanRole(role) } : {}) },
  });
  return { id: companyId, pitch, openRole };
}
