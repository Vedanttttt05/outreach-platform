import { fetchJson, HttpError } from '../utils/http.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { fetchHtml, parsePage, type FetchedPage } from './crawler.js';
import { registrableDomain } from './productSignals.js';

// Job boards whose openings anyone can read without a key: Greenhouse, Lever and Ashby publish them as JSON
// for the careers pages of the companies that use them. Other boards (Workday, Darwinbox, Keka...) don't.

const log = createLogger('boards');

export type BoardName = 'greenhouse' | 'lever' | 'lever-eu' | 'ashby';

/** One company's board: "cred" on Lever. */
export interface BoardRef {
  board: BoardName;
  handle: string;
}

export interface BoardJob {
  /** The job's id on the board. */
  key: string;
  title: string;
  /** Where to apply. */
  url: string;
  /** As the board shows it: "Bengaluru". */
  location: string | null;
  /** The same with the country, when the board gives it apart: "Bengaluru, IN". */
  place: string | null;
  /** Department and team. */
  department: string;
  postedAt: Date | null;
  /** The company as its board names it (Greenhouse only). */
  company: string | null;
}

// ─── Finding a company's board ──────────────────────────────────────────────

/** How pages link to a board or build one in; each captures the company's name there. */
const BOARD_LINKS: ReadonlyArray<readonly [BoardName, RegExp]> = [
  ['greenhouse', /\bgreenhouse\.io\/embed\/job_(?:board|app)(?:\/js)?\?(?:[^"'\s<>]*?&(?:amp;)?)?for=([\w-]+)/gi],
  ['greenhouse', /\bboards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/gi],
  ['greenhouse', /\b(?:job-)?boards(?:\.eu)?\.greenhouse\.io\/(?!embed\b|v1\b)([\w-]+)/gi],
  ['lever', /\b(?:jobs\.lever\.co|api\.lever\.co\/v0\/postings)\/([\w.-]+)/gi],
  ['lever-eu', /\b(?:jobs\.eu\.lever\.co|api\.eu\.lever\.co\/v0\/postings)\/([\w.-]+)/gi],
  ['ashby', /\b(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com\/posting-api\/job-board)\/([\w.%-]+)/gi],
];

/** The board a page (or a pasted link) points to: the one it names most. */
export function boardIn(text: string): BoardRef | null {
  // Links inside scripts have their slashes escaped: "https:\/\/jobs.lever.co\/acme".
  const plain = text.replace(/\\\//g, '/');
  const counts = new Map<string, { ref: BoardRef; count: number }>();
  for (const [board, pattern] of BOARD_LINKS) {
    for (const [, handle] of plain.matchAll(pattern)) {
      const key = `${board} ${handle!.toLowerCase()}`;
      const seen = counts.get(key);
      if (seen) seen.count++;
      else counts.set(key, { ref: { board, handle: handle! }, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.ref ?? null;
}

const CAREERS = /\b(?:careers?|jobs?|join[\s-]?(?:us|our team)|work[\s-]with[\s-]us|we[’']?re[\s-]hiring|hiring|open[\s-](?:roles|positions)|openings)\b/i;
const NOT_CAREERS = /\.(?:pdf|docx?)(?:[?#]|$)|\/(?:blogs?|news|press|articles?|tag)\//i;
const MAX_CAREERS_PAGES = 3;

/** A site's own careers pages, from the links on its homepage: on the same domain or a subdomain of it. */
export function careersLinks(page: FetchedPage): string[] {
  const home = new URL(page.url);
  const found = new Map<string, string>();
  for (const link of parsePage(page.html, page.url).links) {
    const url = URL.parse(link.url);
    if (!url || !url.protocol.startsWith('http') || registrableDomain(url.hostname) !== registrableDomain(home.hostname)) continue;
    if (!CAREERS.test(`${url.hostname.replace(/\./g, ' ')} ${url.pathname.replace(/[/_-]+/g, ' ')} ${link.text}`) || NOT_CAREERS.test(url.pathname)) continue;
    url.hash = '';
    const key = url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '');
    if (!found.has(key) && key !== home.hostname.replace(/^www\./, '')) found.set(key, url.href);
  }
  return [...found.values()].slice(0, MAX_CAREERS_PAGES);
}

export interface SiteJobs {
  ref: BoardRef | null;
  careersUrl: string | null;
  /** The homepage, when it could be opened. */
  home: FetchedPage | null;
}

/** Reads a site's homepage and careers pages for the job board they use. */
export async function findBoard(website: string): Promise<SiteJobs> {
  const open = (url: string) =>
    fetchHtml(url).catch((error: unknown) => {
      log.debug({ url, reason: errorMessage(error) }, 'Page failed');
      return null;
    });
  const home = await open(website);
  if (!home) return { ref: null, careersUrl: null, home };
  const linked = careersLinks(home);
  const onHome = boardIn(home.html);
  if (onHome) return { ref: onHome, careersUrl: linked[0] ?? null, home };
  let careersUrl: string | null = null;
  // Sites built in the browser link nothing: the usual address is worth one try.
  for (const url of linked.length > 0 ? linked : [new URL('/careers', home.url).href]) {
    const page = await open(url);
    if (!page) continue;
    careersUrl ??= page.url;
    const ref = boardIn(page.html);
    if (ref) return { ref, careersUrl: page.url, home };
  }
  return { ref: null, careersUrl, home };
}

// ─── Reading it ─────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item): item is Json => typeof item === 'object' && item !== null) : []);
const object = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim() : '');
const joined = (values: unknown[], separator: string) => [...new Set(values.map(text).filter(Boolean))].join(separator);

function toDate(value: unknown): Date | null {
  const date = new Date(typeof value === 'number' ? value : text(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

const greenhouseJobs = (data: unknown): BoardJob[] =>
  objects(object(data).jobs).map((job) => {
    const location = text(object(job.location).name) || null;
    return {
      key: text(job.id), title: text(job.title), url: text(job.absolute_url), location, place: location,
      department: joined(objects(job.departments).map((d) => d.name), ' '), postedAt: toDate(job.first_published), company: text(job.company_name) || null,
    };
  });

const leverJobs = (data: unknown): BoardJob[] =>
  objects(data).map((job) => {
    const { location, allLocations, department, team } = object(job.categories);
    const where = [location, ...(Array.isArray(allLocations) ? allLocations : [])];
    return {
      key: text(job.id), title: text(job.text), url: text(job.hostedUrl), location: joined(where, ' / ') || null,
      place: joined([...where, job.country, job.workplaceType], ' / ') || null, department: joined([department, team], ' '), postedAt: toDate(job.createdAt), company: null,
    };
  });

const ashbyJobs = (data: unknown): BoardJob[] =>
  objects(object(data).jobs)
    .filter((job) => job.isListed !== false)
    .map((job) => {
      const country = (at: Json) => object(object(at.address).postalAddress).addressCountry;
      const others = objects(job.secondaryLocations);
      const where = [job.location, ...others.map((other) => other.location)];
      return {
        key: text(job.id), title: text(job.title), url: text(job.jobUrl), location: joined(where, ' / ') || null,
        place: joined([...where, country(job), ...others.map(country), job.isRemote === true ? 'Remote' : ''], ' / ') || null,
        department: joined([job.department, job.team], ' '), postedAt: toDate(job.publishedAt), company: null,
      };
    });

const READERS: Record<BoardName, { api: (handle: string) => string; page: (handle: string) => string; jobs: (data: unknown) => BoardJob[] }> = {
  greenhouse: { api: (h) => `https://boards-api.greenhouse.io/v1/boards/${h}/jobs`, page: (h) => `https://job-boards.greenhouse.io/${h}`, jobs: greenhouseJobs },
  lever: { api: (h) => `https://api.lever.co/v0/postings/${h}?mode=json`, page: (h) => `https://jobs.lever.co/${h}`, jobs: leverJobs },
  'lever-eu': { api: (h) => `https://api.eu.lever.co/v0/postings/${h}?mode=json`, page: (h) => `https://jobs.eu.lever.co/${h}`, jobs: leverJobs },
  ashby: { api: (h) => `https://api.ashbyhq.com/posting-api/job-board/${h}`, page: (h) => `https://jobs.ashbyhq.com/${h}`, jobs: ashbyJobs },
};

export const isBoardName = (value: string | null): value is BoardName => value !== null && value in READERS;

/** The board's own page, for people. */
export const boardPage = ({ board, handle }: BoardRef): string => READERS[board].page(handle);

/** Big boards take a while to answer. */
const BOARD_TIMEOUT_MS = 30_000;

/** Every job on the board; null when there is no such board (any more). */
export async function readBoard({ board, handle }: BoardRef): Promise<BoardJob[] | null> {
  // As it was in the link ("Acme%20Inc"), and nothing that leaves the board's address.
  const name = encodeURIComponent(decodeURIComponent(handle));
  try {
    const data = await fetchJson<unknown>(READERS[board].api(name), { timeoutMs: BOARD_TIMEOUT_MS });
    return READERS[board].jobs(data).filter((job) => job.key && job.title && /^https?:\/\//.test(job.url));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}
