import * as cheerio from 'cheerio';
import { hostMatches } from '../config/domains.js';
import { STARTUP_JOB_BOARDS } from '../config/product.js';
import type { City } from '../db/client.js';
import { extractEmailsFromText, isFreeEmail } from '../services/emailExtractor.js';
import { registrableDomain } from '../services/productSignals.js';
import { textMentionsCity } from '../utils/cityMatch.js';
import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('hn');

const SEARCH_URL = 'https://hn.algolia.com/api/v1/search_by_date';
const itemUrl = (id: number) => `https://hn.algolia.com/api/v1/items/${id}`;
const hnPage = (id: number) => `https://news.ycombinator.com/item?id=${id}`;
/** Threads read: one a month. */
const MONTHS = 6;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const CACHE_MS = 60 * 60_000;
const THREAD_TITLE = /^Ask HN: Who is hiring\?/i;

/** Job boards and careers sites: where to apply, not the company's own site. */
const JOB_BOARDS = [
  ...STARTUP_JOB_BOARDS, 'keka.com', 'darwinbox.in', 'darwinbox.com', 'zohorecruit.com', 'zohorecruit.in',
  'freshteam.com', 'naukri.com', 'instahyre.com', 'cutshort.io', 'internshala.com', 'hirist.tech', 'workday.com',
  'myworkdayjobs.com', 'bamboohr.com', 'jobvite.com', 'icims.com', 'recruiterbox.com',
];
/** Links that aren't the company's own site. */
const NOT_COMPANY_HOSTS = [
  'ycombinator.com', 'linkedin.com', 'twitter.com', 'x.com', 'github.com', 'google.com', 'forms.gle',
  'notion.site', 'notion.so', 'medium.com', 'youtube.com', 'calendly.com', 'docs.google.com', 'typeform.com',
  ...JOB_BOARDS,
];
const CAREERS_PATH = /career|jobs?\b|join|hiring|openings|apply/i;
const DOMAIN_NAME = /^([a-z0-9][a-z0-9-]*)\.(?:[a-z]{2,}\.)?[a-z]{2,}$/i;

/** A top-level comment of a hiring thread: its id and HTML text. */
export interface HiringPost {
  id: number;
  html: string;
}

/** Visible text: tags become spaces (so "<p>" doesn't glue words together), then entities are decoded. */
const textOf = (html: string) => cheerio.load(html.replace(/<[^>]*>/g, ' ')).text().replace(/\s+/g, ' ').trim();

function linksOf(html: string): URL[] {
  const $ = cheerio.load(html);
  return $('a[href]')
    .map((_, el) => $(el).attr('href') ?? '')
    .get()
    .filter((href) => href.startsWith('http') && URL.canParse(href))
    .map((href) => new URL(href));
}

/**
 * A post in the usual "Company | Role | Location | ..." shape as a company: its name, site, contact
 * emails and where to apply. Null for posts in another shape (or job seekers' comments).
 */
export function parsePost(post: HiringPost): CompanyInput | null {
  const header = textOf(post.html.split('<p>')[0]!);
  if (!header.includes('|')) return null;
  let name = header
    .split('|')[0]!
    .replace(/\([^)]*\)|https?:\/\/\S+/g, '')
    .replace(/^[\s\-–:]+|[\s\-–:]+$/g, '');
  if (name.length < 2 || name.length > 60) return null;

  const text = textOf(post.html);
  const emails = extractEmailsFromText(text);
  const links = linksOf(post.html);
  const own = links.filter((link) => !hostMatches(link.hostname, NOT_COMPANY_HOSTS));
  // The site the post links, preferring one on the domain of its contact email; else that domain.
  const mailDomains = emails.filter((email) => !isFreeEmail(email)).map((email) => registrableDomain(email.split('@')[1]!));
  const site = own.find((link) => mailDomains.includes(registrableDomain(link.hostname))) ?? own[0];
  let website = site?.origin ?? (mailDomains[0] ? `https://${mailDomains[0]}` : null);
  const domain = name.match(DOMAIN_NAME)?.[1];
  if (domain) {
    // "Wipro.com | ...": the name is the site.
    website ??= `https://${name.toLowerCase()}`;
    name = domain === domain.toLowerCase() ? domain.charAt(0).toUpperCase() + domain.slice(1) : domain;
  }
  const jobs = links.find((link) => hostMatches(link.hostname, JOB_BOARDS)) ?? own.find((link) => CAREERS_PATH.test(link.pathname));
  const body = text.slice(header.length).trim();
  return {
    name,
    source: 'HN',
    website,
    description: body ? `${header}. ${body.slice(0, 400)}`.replace(/^[. ]+|[. ]+$/g, '') : header,
    emails,
    hiring: true,
    jobsUrl: jobs?.href ?? hnPage(post.id),
  };
}

/** Companies whose post names the city (or another name for it: Bangalore, Gurgaon...). */
export function postsInCity(posts: readonly HiringPost[], cityName: string): CompanyInput[] {
  const found = new Map<string, CompanyInput>();
  for (const post of posts) {
    if (!textMentionsCity(textOf(post.html), cityName)) continue;
    const company = parsePost(post);
    // The newest post of a company that posts every month wins.
    if (company && !found.has(company.name.toLowerCase())) found.set(company.name.toLowerCase(), { ...company, locality: cityName });
  }
  return [...found.values()];
}

interface HnSearch {
  hits?: Array<{ objectID?: string; title?: string | null }>;
}

interface HnThread {
  children?: Array<{ id?: number; text?: string | null }>;
}

/** The newest monthly threads, from a search of the "whoishiring" account's stories. */
export const threadIds = (search: HnSearch, months = MONTHS): number[] =>
  (search.hits ?? [])
    .filter((hit) => THREAD_TITLE.test(hit.title ?? '') && /^\d+$/.test(hit.objectID ?? ''))
    .map((hit) => Number(hit.objectID))
    .slice(0, months);

export const topLevelPosts = (thread: HnThread): HiringPost[] =>
  (thread.children ?? []).flatMap((child) =>
    typeof child?.text === 'string' && typeof child.id === 'number' ? [{ id: child.id, html: child.text }] : [],
  );

async function download(): Promise<HiringPost[]> {
  const query = new URLSearchParams({ tags: 'story,author_whoishiring', query: 'hiring', hitsPerPage: '30' });
  const posts: HiringPost[] = [];
  // Newest thread first, so a company that posts every month keeps its latest post.
  for (const id of threadIds(await fetchJson<HnSearch>(`${SEARCH_URL}?${query}`))) {
    posts.push(...topLevelPosts(await fetchJson<HnThread>(itemUrl(id), { timeoutMs: DOWNLOAD_TIMEOUT_MS })));
  }
  return posts;
}

let cache: { at: number; posts: Promise<HiringPost[]> } | null = null;

/** Every post of the last MONTHS threads, shared by every city in a run. */
function loadHiringPosts(): Promise<HiringPost[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const posts = download();
    cache = { at: Date.now(), posts };
    posts.catch(() => {
      cache = null;
    });
  }
  return cache.posts;
}

/**
 * Companies hiring in the city, from Hacker News "Ask HN: Who is hiring?" threads of the last few months
 * (the public HN Algolia API; no key). Mostly startups with a product of their own, hiring right now, and
 * the post often says whom to email.
 */
export class HnSource implements Source {
  readonly name = 'hn';

  isEnabled(): boolean {
    return true;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const posts = await loadHiringPosts();
    const companies = postsInCity(posts, city.name);
    log.info({ city: city.name, posts: posts.length }, `HN: ${companies.length} companies hiring in ${city.name}`);
    return companies;
  }
}
