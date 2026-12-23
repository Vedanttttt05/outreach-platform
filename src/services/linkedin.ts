import type { CheerioAPI } from 'cheerio';
import { BUSINESS_WORDS_REGEX } from '../config/keywords.js';
import { shortCompanyName, stripHonorifics } from '../utils/normalize.js';
import { activeField } from './activeProfile.js';
import { isRoleWord } from './emailExtractor.js';

/** A DOM node, as cheerio's $() accepts it. */
type DomNode = Parameters<CheerioAPI>[0];

// LinkedIn is never fetched or scraped: links come from the company's own pages, and people are found
// by opening search links in your own browser.

export interface LinkedinPerson {
  /** Canonical profile URL: https://www.linkedin.com/in/<slug> */
  url: string;
  name: string | null;
  /** "Co-founder, CTO", "HR"... when the page says so next to the link. */
  role: string | null;
}

/** A LinkedIn link found on one of the company's pages. */
export type LinkedinLink = { kind: 'company'; url: string; slug: string } | ({ kind: 'person'; slug: string } & LinkedinPerson);

const LINKEDIN_HOST = /(?:^|\.)linkedin\.com$/i;
const SLUG = /^[\p{L}\p{N}][\p{L}\p{N}_.&'-]{1,99}$/u;

/**
 * The canonical company page or personal profile a link points to, or null for anything else
 * (share buttons, posts, groups, schools, lnkd.in short links...).
 */
export function parseLinkedinUrl(href: string, base?: string): { kind: 'company' | 'person'; url: string; slug: string } | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !LINKEDIN_HOST.test(url.hostname)) return null;
  const [section, rawSlug] = url.pathname.split('/').filter(Boolean);
  if (!section || !rawSlug) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(rawSlug).toLowerCase();
  } catch {
    return null;
  }
  if (!SLUG.test(slug)) return null;
  const kind = /^(?:company|showcase)$/i.test(section) ? 'company' : /^in$/i.test(section) ? 'person' : null;
  if (!kind || (kind === 'company' && slug === 'linkedin')) return null;
  const path = kind === 'company' ? 'company' : 'in';
  return { kind, url: `https://www.linkedin.com/${path}/${encodeURIComponent(slug)}`, slug };
}

const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** "rahul-sharma-1a2b3c4d" -> "Rahul Sharma". Null when the slug isn't clearly a first and last name. */
export function nameFromProfileSlug(slug: string): string | null {
  const tokens = slug.split(/[-_.]+/).filter(Boolean);
  // Trailing IDs LinkedIn adds to make slugs unique ("-1a2b3c4d", "-123456").
  while (tokens.length > 0 && /\d/.test(tokens.at(-1)!)) tokens.pop();
  if (tokens.length < 2 || tokens.length > 3) return null;
  if (!tokens.every((t) => /^\p{L}{2,15}$/u.test(t))) return null;
  if (BUSINESS_WORDS_REGEX.test(tokens.join('')) || tokens.some((t) => isRoleWord(t))) return null;
  return tokens.map(titleCase).join(' ');
}

/** Roles worth showing next to a person in any field, most useful first. */
const SHARED_ROLES: ReadonlyArray<[label: string, pattern: RegExp]> = [
  ['Co-founder', /\bco[\s-]?founder\b/i],
  ['Founder', /\b(?<!co[\s-]?)founder\b/i],
  ['CEO', /\bceo\b|\bchief executive\b/i],
  ['CTO', /\bcto\b|\bchief technology\b/i],
  ['Managing Director', /\bmanaging director\b/i],
  ['Director', /\b(?<!managing )director\b/i],
  ['VP Engineering', /\bvp\b.{0,15}\bengineering\b|\bvice president\b.{0,15}\b(?:engineering|technology)\b/i],
  ['Head of Engineering', /\bhead of (?:engineering|technology|development)\b/i],
  ['Engineering Manager', /\b(?:engineering|development) manager\b/i],
  ['Tech Lead', /\b(?:tech(?:nical)?|team) lead\b/i],
  ['HR', /\bhr\b|\bhuman resources?\b|\bpeople (?:operations|partner)\b/i],
  ['Talent Acquisition', /\btalent acquisition\b/i],
  ['Recruiter', /\brecruit(?:er|ment|ing)\b/i],
  ['Partner', /\bpartner\b/i],
];

/** Founders first, then the field's own leaders, then the rest: the ones to connect with. */
function allRoles(): ReadonlyArray<readonly [label: string, pattern: RegExp]> {
  const own = activeField().people.roles;
  const at = SHARED_ROLES.findIndex(([label]) => label === 'Director') + 1;
  return own.length === 0 ? SHARED_ROLES : [...SHARED_ROLES.slice(0, at), ...own, ...SHARED_ROLES.slice(at)];
}

export function rolesIn(text: string): string | null {
  const found = allRoles().filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
  // "Founder" inside "Co-founder" is already excluded by the pattern; keep the first two.
  return found.length > 0 ? found.slice(0, 2).join(', ') : null;
}

/** Text that reads like a person's name: "Rahul Sharma", "Dr. A. K. Mehta". */
export function looksLikePersonName(text: string, companyName = ''): boolean {
  const name = text.replace(/\s+/g, ' ').trim();
  if (name.length < 4 || name.length > 40) return false;
  const words = name.split(' ');
  if (words.length < 2 || words.length > 4) return false;
  if (!words.every((w) => /^(?:\p{Lu}[\p{L}'’-]*\.?|\p{Lu}\.)$/u.test(w))) return false;
  if (BUSINESS_WORDS_REGEX.test(name) || rolesIn(name) || words.some((w) => isRoleWord(w.replace(/\.$/, '')))) return false;
  const companyWords = shortCompanyName(companyName).toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
  return !companyWords.some((w) => name.toLowerCase().includes(w));
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
export const NAME_ELEMENTS = 'h1, h2, h3, h4, h5, h6, strong, b, [class*="name" i], [class*="title" i]';
/** A team card is small; once the surrounding text is longer than this we've left it. */
export const MAX_CARD_TEXT = 400;

/** Name and role printed next to a profile link (team cards, "Founded by <a>Rahul Sharma</a>"). */
function personContext($: CheerioAPI, link: DomNode, companyName: string): { name: string | null; role: string | null } {
  const anchorText = clean($(link).text());
  let name = looksLikePersonName(anchorText, companyName) ? anchorText : null;
  let role = name ? rolesIn(clean($(link).parent().text())) : null;

  let node = $(link).parent();
  for (let depth = 0; depth < 5 && node.length > 0 && !node.is('body'); depth++, node = node.parent()) {
    const text = clean(node.text());
    // Past the card: too much text, or other people's profiles in it.
    if (text.length > MAX_CARD_TEXT) break;
    const profiles = new Set(node.find('a[href*="/in/" i]').toArray().map((el) => parseLinkedinUrl($(el).attr('href') ?? '')?.url));
    profiles.delete(undefined);
    if (profiles.size > 1) break;
    if (!name) {
      const heading = node
        .find(NAME_ELEMENTS)
        .toArray()
        .map((el) => clean($(el).text()))
        .find((t) => looksLikePersonName(t, companyName));
      if (heading) name = heading;
    }
    role ??= rolesIn(name ? text.replace(name, ' ') : text);
    if (name && role) break;
  }
  return { name, role };
}

/** LinkedIn links on a page: company pages from anywhere (incl. JSON-LD "sameAs"), people with their card's name and role. */
export function extractLinkedin($: CheerioAPI, pageUrl: string, companyName = ''): LinkedinLink[] {
  const links: LinkedinLink[] = [];
  $('a[href*="linkedin.com" i]').each((_, el) => {
    const parsed = parseLinkedinUrl($(el).attr('href') ?? '', pageUrl);
    if (!parsed) return;
    if (parsed.kind === 'company') {
      links.push({ kind: 'company', url: parsed.url, slug: parsed.slug });
      return;
    }
    const context = personContext($, el, companyName);
    links.push({ kind: 'person', url: parsed.url, slug: parsed.slug, name: context.name ?? nameFromProfileSlug(parsed.slug), role: context.role });
  });
  $('script[type="application/ld+json" i]').each((_, el) => {
    for (const match of $(el).text().matchAll(/https?:\\?\/\\?\/[a-z.]*linkedin\.com\\?\/(?:company|showcase)\\?\/[^"'\s\\,}]+/gi)) {
      const parsed = parseLinkedinUrl(match[0].replace(/\\\//g, '/'));
      if (parsed?.kind === 'company') links.push({ kind: 'company', url: parsed.url, slug: parsed.slug });
    }
  });
  return links;
}

const tokensOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3);

/** Distinctive words of the company's name and domain ("acme", "infotech" for Acme Infotech, acme.in). */
const ownWords = (companyName: string, domain: string | null) =>
  new Set([...tokensOf(shortCompanyName(companyName)), ...tokensOf(domain?.split('.')[0] ?? '')]);

const slugMentions = (slug: string, own: ReadonlySet<string>) => {
  const compact = slug.replace(/[^\p{L}\p{N}]/gu, '');
  return tokensOf(slug).some((t) => own.has(t)) || [...own].some((word) => word.length >= 4 && compact.includes(word));
};

/** A "personal" profile that is really the company's (linkedin.com/in/acmeinfotech): common for small firms. */
const isCompanyProfile = (link: LinkedinLink, own: ReadonlySet<string>) =>
  link.kind === 'person' && !link.name && slugMentions(link.slug, own);

/**
 * The company's own page among the links found: a company page whose slug shares a word with its name
 * or domain (a footer can also link a parent company or the agency that built the site), else the
 * company page linked most often, else a personal-type profile named after the company.
 */
export function pickCompanyPage(links: readonly LinkedinLink[], companyName: string, domain: string | null): string | null {
  const own = ownWords(companyName, domain);
  const pages = links.filter((l) => l.kind === 'company');
  const matching = pages.find((page) => slugMentions(page.slug, own));
  if (matching) return matching.url;
  if (pages.length > 0) {
    const counts = new Map<string, number>();
    for (const page of pages) counts.set(page.url, (counts.get(page.url) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  }
  return links.find((link) => isCompanyProfile(link, own))?.url ?? null;
}

export const rolePriority = (role: string | null) => {
  const order = allRoles().map(([label]) => label);
  if (!role) return order.length;
  return Math.min(...role.split(', ').map((r) => (order.includes(r) ? order.indexOf(r) : order.length)));
};

export const MAX_LINKEDIN_PEOPLE = 8;

/** People linked from the site, one entry per profile, founders/tech leads/HR first. */
export function collectPeople(links: readonly LinkedinLink[], companyName = '', domain: string | null = null): LinkedinPerson[] {
  const own = ownWords(companyName, domain);
  const byUrl = new Map<string, LinkedinPerson>();
  for (const link of links) {
    if (link.kind !== 'person' || isCompanyProfile(link, own)) continue;
    const known = byUrl.get(link.url);
    const name = link.name ? stripHonorifics(link.name) : null;
    byUrl.set(link.url, { url: link.url, name: known?.name ?? name, role: known?.role ?? link.role });
  }
  return [...byUrl.values()].sort((a, b) => rolePriority(a.role) - rolePriority(b.role)).slice(0, MAX_LINKEDIN_PEOPLE);
}

export function parseStoredPeople(value: unknown): LinkedinPerson[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((p): p is LinkedinPerson => typeof p === 'object' && p !== null && typeof p.url === 'string')
    .map((p) => ({ ...p, name: p.name ? stripHonorifics(p.name) : null }));
}

export interface LinkedinSearchLinks {
  /** HR, recruiters and talent acquisition at the company. */
  hiring: string;
  /** Founders, CEOs and the field's own leaders (engineering managers, creative directors...). */
  leaders: string;
  /** Company pages with this name (when the site doesn't link its own). */
  companies: string;
}

/**
 * LinkedIn search links to open in your own (logged-in) browser. People search understands quotes,
 * OR and parentheses, so these find people whose profile mentions the company and a role.
 */
export function linkedinSearchLinks(companyName: string): LinkedinSearchLinks {
  const name = shortCompanyName(companyName).replace(/["()]/g, '').trim();
  const people = (keywords: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}`;
  return {
    hiring: people(`"${name}" AND (HR OR recruiter OR "talent acquisition" OR hiring)`),
    leaders: people(`"${name}" AND (${['founder', 'CEO', ...activeField().people.leaders].join(' OR ')})`),
    companies: `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(name)}`,
  };
}
