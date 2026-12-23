import * as cheerio from 'cheerio';
import robotsParserModule from 'robots-parser';
import { CRAWL_PAGE_PATTERNS } from '../config/keywords.js';
import { fetchWithTimeout, USER_AGENT } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import { decodeCloudflareEmail, extractEmailsFromText, extractPhones, type PageKind } from './emailExtractor.js';
import { extractLinkedin, type LinkedinLink } from './linkedin.js';
import { peopleInCards, peopleInJsonLd, type Person } from './people.js';

const log = createLogger('crawler');

interface Robots {
  isAllowed(url: string, ua?: string): boolean | undefined;
}
// robots-parser is CommonJS (`module.exports = fn`); its typings declare a default export instead.
const robotsParser = robotsParserModule as unknown as (url: string, robotsTxt: string) => Robots;

/** Politeness: at most one request a second to any one site (a site is read in under 10 s). */
const hostLimiter = new RateLimiter(1_000);
const PAGE_TIMEOUT_MS = 10_000;
/** The homepage decides most of the score: slow sites get longer before they count as unreachable. */
const HOMEPAGE_TIMEOUT_MS = 15_000;
/** Pages larger than this are cut off; contact details are near the top or in the footer anyway. */
const MAX_HTML_BYTES = 1_500_000;
export const MAX_EXTRA_PAGES = 6;

export interface PageLink {
  url: string;
  text: string;
}

export interface ParsedPage {
  url: string;
  title: string;
  description: string | null;
  /** Visible text, whitespace collapsed. */
  text: string;
  links: PageLink[];
  /** From mailto links, Cloudflare-protected addresses and the visible text. */
  emails: string[];
  phones: string[];
  /** LinkedIn company pages and people's profiles linked from the page. */
  linkedin: LinkedinLink[];
  /** People named with their role (team cards, structured data). */
  people: Person[];
}

export interface CrawledPage extends ParsedPage {
  kind: PageKind;
}

export interface CrawlResult {
  /** Homepage URL after redirects. */
  url: string;
  host: string;
  pages: CrawledPage[];
}

const BLOCK_SELECTOR = [
  'p', 'div', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'main', 'li', 'ul', 'ol', 'dl', 'dt', 'dd',
  'table', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'address', 'blockquote', 'pre', 'figure',
  'figcaption', 'label', 'button', 'a', 'span', 'strong', 'b', 'small',
].join(',');

export class CrawlError extends Error {
  override name = 'CrawlError';
}

/**
 * Extracts what enrichment needs from one HTML page. Pure, so it is unit-tested with fixtures.
 * `companyName` keeps the company's own name from being read as a person's next to a LinkedIn link.
 */
export function parsePage(html: string, url: string, companyName = ''): ParsedPage {
  const $ = cheerio.load(html);
  const emails = new Set<string>();

  $('a[href^="mailto:" i]').each((_, el) => {
    const raw = decodeURIComponent(($(el).attr('href') ?? '').replace(/^mailto:/i, '').split('?')[0] ?? '');
    for (const email of extractEmailsFromText(raw)) emails.add(email);
  });
  $('[data-cfemail]').each((_, el) => {
    const email = decodeCloudflareEmail($(el).attr('data-cfemail') ?? '');
    if (email) emails.add(email);
  });
  $('a[href*="/cdn-cgi/l/email-protection#"]').each((_, el) => {
    const email = decodeCloudflareEmail(($(el).attr('href') ?? '').split('#')[1] ?? '');
    if (email) emails.add(email);
  });

  const links: PageLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || /^(?:mailto|tel|javascript|whatsapp|sms):/i.test(href) || href.startsWith('#')) return;
    try {
      links.push({ url: new URL(href, url).toString(), text: $(el).text().replace(/\s+/g, ' ').trim().slice(0, 100) });
    } catch {
      // Malformed href: skip.
    }
  });

  const phonesFromLinks = $('a[href^="tel:" i]')
    .map((_, el) => ($(el).attr('href') ?? '').replace(/^tel:/i, ''))
    .get();

  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const description =
    $('meta[name="description" i]').attr('content')?.trim() || $('meta[property="og:description" i]').attr('content')?.trim() || null;

  // JSON-LD often lists the company's LinkedIn page ("sameAs"), so read it before scripts go.
  const jsonLd = $('script[type="application/ld+json" i]').clone();
  $('script, style, noscript, svg, template, iframe').remove();
  // .text() glues adjacent elements ("<p>+91 22 4000 0000</p><p>info@x.com</p>" -> "0000info@x.com"),
  // so separate block and link-like elements first.
  $(BLOCK_SELECTOR).each((_, el) => {
    $(el).prepend(' ').append(' ');
  });
  $('br').replaceWith(' ');
  $('body').append(jsonLd);
  const linkedin = extractLinkedin($, url, companyName);
  jsonLd.remove();
  const structuredData = jsonLd.toArray().map((el) => $(el).text());
  const people = [...peopleInJsonLd(structuredData, companyName), ...peopleInCards($, companyName)];
  const text = $('body').text().replace(/\s+/g, ' ').trim();
  for (const email of extractEmailsFromText(text)) emails.add(email);

  return {
    url,
    title,
    description,
    text,
    links,
    emails: [...emails],
    phones: extractPhones([...phonesFromLinks, text].join(' \n ')),
    linkedin,
    people,
  };
}

const ASSET_EXTENSION = /\.(?:pdf|jpe?g|png|gif|svg|webp|zip|rar|docx?|xlsx?|pptx?|mp4|mp3|css|js|xml|json)(?:[?#]|$)/i;
const sameSite = (a: string, b: string) => a.replace(/^www\./, '') === b.replace(/^www\./, '');

/**
 * Chooses up to `max` internal pages worth reading: one per kind in order of usefulness
 * (careers, services, technologies, about, team, contact), then extra matches if there's room.
 */
export function pickPagesToCrawl(links: readonly PageLink[], homepageUrl: string, max = MAX_EXTRA_PAGES): Array<{ url: string; kind: PageKind }> {
  const home = new URL(homepageUrl);
  const seen = new Set([home.origin + home.pathname.replace(/\/$/, '')]);
  const candidates: Array<{ url: string; kind: PageKind; rank: number }> = [];

  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link.url);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || !sameSite(url.hostname, home.hostname) || ASSET_EXTENSION.test(url.pathname)) continue;
    url.hash = '';
    const key = url.origin + url.pathname.replace(/\/$/, '');
    if (seen.has(key)) continue;
    const haystack = `${decodeURIComponent(url.pathname)} ${link.text}`;
    const rank = CRAWL_PAGE_PATTERNS.findIndex(({ pattern }) => pattern.test(haystack));
    if (rank === -1) continue;
    seen.add(key);
    candidates.push({ url: url.toString(), kind: CRAWL_PAGE_PATTERNS[rank]!.kind, rank });
  }

  candidates.sort((a, b) => a.rank - b.rank);
  const firstOfKind = candidates.filter((c, i) => candidates.findIndex((o) => o.kind === c.kind) === i);
  const rest = candidates.filter((c) => !firstOfKind.includes(c));
  return [...firstOfKind, ...rest].slice(0, max).map(({ url, kind }) => ({ url, kind }));
}

// ─── Fetching ───────────────────────────────────────────────────────────────

const robotsCache = new Map<string, Promise<Robots | null>>();

function loadRobots(origin: string): Promise<Robots | null> {
  let robots = robotsCache.get(origin);
  if (!robots) {
    robots = (async () => {
      const robotsUrl = `${origin}/robots.txt`;
      try {
        await hostLimiter.acquire(new URL(origin).host);
        const res = await fetchWithTimeout(robotsUrl, { timeoutMs: PAGE_TIMEOUT_MS });
        if (!res.ok) return null; // no robots.txt: everything allowed
        return robotsParser(robotsUrl, (await res.text()).slice(0, 200_000));
      } catch {
        return null;
      }
    })();
    robotsCache.set(origin, robots);
  }
  return robots;
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}

export interface FetchedPage {
  url: string;
  html: string;
}

/**
 * GETs an HTML page if robots.txt allows it, waiting for the site's rate-limit slot.
 * Returns null for non-HTML, non-2xx or disallowed pages; throws on network failures.
 */
export async function fetchHtml(pageUrl: string, timeoutMs = PAGE_TIMEOUT_MS): Promise<FetchedPage | null> {
  const { origin, host } = new URL(pageUrl);
  const robots = await loadRobots(origin);
  if (robots && robots.isAllowed(pageUrl, USER_AGENT) === false) {
    log.debug({ url: pageUrl }, 'Disallowed by robots.txt');
    return null;
  }
  await hostLimiter.acquire(host);
  const res = await fetchWithTimeout(pageUrl, {
    timeoutMs,
    redirect: 'follow',
    headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en' },
  });
  if (!res.ok || !(res.headers.get('content-type') ?? 'text/html').includes('html')) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  return { url: res.url || pageUrl, html: await readCapped(res) };
}

/** Homepage, retrying over http:// when the https:// version is broken (expired certs are common). */
async function fetchHomepage(website: string): Promise<FetchedPage> {
  const attempts = website.startsWith('https://') ? [website, website.replace(/^https:/, 'http:')] : [website];
  let lastError = 'no response';
  for (const url of attempts) {
    try {
      const page = await fetchHtml(url, HOMEPAGE_TIMEOUT_MS);
      if (page) return page;
      lastError = 'not an HTML page, an error status, or blocked by robots.txt';
    } catch (error) {
      lastError = (error as Error).cause instanceof Error ? ((error as Error).cause as Error).message : (error as Error).message;
    }
  }
  throw new CrawlError(`Homepage unreachable (${lastError})`);
}

/** Crawls the homepage plus up to MAX_EXTRA_PAGES useful internal pages. */
export async function crawlSite(website: string, companyName = '', maxExtraPages = MAX_EXTRA_PAGES): Promise<CrawlResult> {
  const home = await fetchHomepage(website);
  const homePage = parsePage(home.html, home.url, companyName);
  const pages: CrawledPage[] = [{ ...homePage, kind: 'home' }];

  for (const target of pickPagesToCrawl(homePage.links, home.url, maxExtraPages)) {
    try {
      const fetched = await fetchHtml(target.url);
      if (fetched) pages.push({ ...parsePage(fetched.html, fetched.url, companyName), kind: target.kind });
    } catch (error) {
      log.debug({ url: target.url, reason: (error as Error).message }, 'Page fetch failed');
    }
  }
  return { url: home.url, host: new URL(home.url).hostname, pages };
}
