import * as cheerio from 'cheerio';
import { CITY_ALIASES } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { activeField } from '../services/activeProfile.js';
import { fetchHtml } from '../services/crawler.js';
import { rolesIn } from '../services/linkedin.js';
import { isWantedOpening, type FoundOpening } from '../services/openings.js';
import type { Person } from '../services/people.js';
import { normalizeCityName } from '../utils/cityMatch.js';
import { jobPlace, mentionsCountry, remoteIn, type Home } from '../utils/jobPlace.js';
import { requestJson } from '../utils/http.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { normalizeWebsite } from '../utils/normalize.js';
import { runPool } from '../utils/pool.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('yc');

/**
 * Y Combinator's public company directory, as the open yc-oss project republishes it every day
 * (https://github.com/yc-oss/api). No key; about 10 MB, downloaded once per run.
 */
export const YC_COMPANIES_URL = 'https://yc-oss.github.io/api/companies/all.json';
const DOWNLOAD_TIMEOUT_MS = 60_000;
const CACHE_MS = 60 * 60_000;
const YC_SITE = 'https://www.ycombinator.com';
/** Pages read at the same time (the crawler still spaces requests to one site). */
const PAGES_AT_ONCE = 3;

export interface YcCompany {
  name?: string;
  slug?: string;
  website?: string | null;
  /** "Bengaluru, KA, India; Remote" */
  all_locations?: string | null;
  one_liner?: string | null;
  long_description?: string | null;
  isHiring?: boolean;
  /** Active, Inactive, Acquired or Public. */
  status?: string;
  /** The company's YC page: https://www.ycombinator.com/companies/<slug> */
  url?: string | null;
}

/** "Bengaluru, KA, India; Remote" -> ["bengaluru", "remote"]. */
const locationCities = (locations: string): string[] =>
  locations.split(';').map((place) => normalizeCityName(place.split(',')[0] ?? ''));

const isIn = (c: YcCompany, cityName: string): boolean => {
  const name = normalizeCityName(cityName);
  const names = [name, ...(CITY_ALIASES[name] ?? [])];
  return locationCities(c.all_locations ?? '').some((city) => names.includes(city));
};

/** A startup of the directory: a product company, with its YC jobs page when hiring. */
const toCompany = (c: YcCompany, locality: string): CompanyInput => ({
  name: c.name!,
  source: 'YC',
  website: c.website ?? null,
  description: [c.one_liner, c.long_description].filter(Boolean).join('. ') || null,
  locality,
  productCompany: true,
  hiring: c.isHiring ?? null,
  jobsUrl: c.isHiring && c.url ? `${c.url.replace(/\/+$/, '')}/jobs` : null,
});

/** YC startups still operating in this city. */
export const ycCompaniesIn = (companies: readonly YcCompany[], cityName: string): CompanyInput[] =>
  companies.filter((c) => c.name && c.status === 'Active' && isIn(c, cityName)).map((c) => toCompany(c, cityName));

/** The ones outside your cities: based elsewhere in your country, or with a job there (`hiringHere`: their slugs). */
export function ycCompaniesOutside(companies: readonly YcCompany[], home: Home, hiringHere: ReadonlySet<string>): CompanyInput[] {
  const { country, cities } = home;
  return companies.flatMap((c) => {
    if (!c.name || c.status !== 'Active' || cities.some((city) => isIn(c, city.name))) return [];
    // "Jaipur, RJ, India": its city. "India; Remote" and "MH, India" have none.
    const based = country ? (c.all_locations ?? '').split(';').find((place) => mentionsCountry(place, country)) : undefined;
    if (!based && !hiringHere.has(c.slug ?? '')) return [];
    const city = based?.split(',')[0]!.trim() ?? '';
    return [toCompany(c, based?.includes(',') && city.length > 3 ? city : remoteIn(country))];
  });
}

// ─── Jobs ───────────────────────────────────────────────────────────────────

/** A job on one of YC's jobs pages. */
export interface YcPosting {
  title: string;
  /** The company's slug in the directory. */
  company: string;
  url: string;
  location: string | null;
  /** The kind of work as YC files it: "eng Full stack". */
  department: string;
  /** Years of experience asked for (0: new grads are fine); null when it doesn't say. */
  years: number | null;
}

/** The data a YC page is made from. */
function pageProps(html: string): Record<string, unknown> {
  try {
    const page = JSON.parse(cheerio.load(html)('[data-page]').attr('data-page') ?? '') as { props?: Record<string, unknown> } | null;
    return page?.props ?? {};
  } catch {
    return {};
  }
}

const textIn = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** The jobs on a YC page (one startup's, or everyone's in a country). Ones over a year old are left out: nobody took them down. */
export function postingsOnPage(html: string): YcPosting[] {
  const { jobPostings } = pageProps(html);
  if (!Array.isArray(jobPostings)) return [];
  return jobPostings.flatMap((job: Record<string, unknown> | null) => {
    const title = textIn(job?.title);
    const company = textIn(job?.companyUrl).split('/').at(-1) ?? '';
    if (!job || !title || !company || /\byears?\b/.test(textIn(job.createdAt))) return [];
    const experience = textIn(job.minExperience);
    return [
      {
        title,
        company,
        url: new URL(textIn(job.url), YC_SITE).href,
        location: textIn(job.location) || null,
        department: [job.role, job.roleSpecificType].map(textIn).filter(Boolean).join(' '),
        years: /^any\b/i.test(experience) ? 0 : Number(experience.match(/^\d+/)?.[0] ?? NaN) || null,
      },
    ];
  });
}

/** In your country or open to anyone. Titles count too: many say "- India" on a job filed under "Remote (US)". */
const isHere = (job: YcPosting, home: Home) =>
  jobPlace(job.location, home) === 'here' || (home.country !== null && mentionsCountry(job.title, home.country));

/** The jobs for you among them. */
export const ycOpenings = (postings: readonly YcPosting[], home: Home): FoundOpening[] =>
  postings
    .filter((job) => isWantedOpening(job.title, job) && isHere(job, home))
    .map(({ title, url, location }) => ({ title, url, location, source: 'yc' }));

/** The jobs on this page; null when it can't be read. */
async function postingsAt(url: string): Promise<YcPosting[] | null> {
  try {
    const page = await fetchHtml(url);
    return page && postingsOnPage(page.html);
  } catch (error) {
    log.debug({ url, reason: errorMessage(error) }, 'YC jobs page failed');
    return null;
  }
}

/** The startups with their openings for you, from their YC jobs pages. */
async function withPostings(companies: readonly CompanyInput[], home: Home): Promise<CompanyInput[]> {
  const read = [...companies];
  await runPool(companies, PAGES_AT_ONCE, async (company, index) => {
    const postings = company.jobsUrl ? await postingsAt(company.jobsUrl) : [];
    if (postings) read[index] = { ...company, openings: ycOpenings(postings, home) };
  });
  return read;
}

/** Slugs of the startups with a job in your country or open to anyone, from YC's lists of jobs. */
async function slugsHiringHere(home: Home, role: string): Promise<Set<string>> {
  const place = home.country?.toLowerCase().replace(/[^a-z]+/g, '-');
  const pages = [...(place ? [`location/${place}`, `role/${role}/${place}`] : []), 'location/remote', `role/${role}/remote`];
  const slugs = new Set<string>();
  await runPool(pages, PAGES_AT_ONCE, async (page) => {
    const postings = await postingsAt(`${YC_SITE}/jobs/${page}`);
    if (!postings) log.info(`YC has no list of jobs at /jobs/${page}`);
    for (const job of postings ?? []) if (isHere(job, home)) slugs.add(job.company);
  });
  return slugs;
}

let cache: { at: number; companies: Promise<YcCompany[]> } | null = null;

/** The whole directory, shared by every city in a run. */
function loadYcCompanies(): Promise<YcCompany[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const companies = requestJson<YcCompany[]>(YC_COMPANIES_URL, { timeoutMs: DOWNLOAD_TIMEOUT_MS }).then((res) => res.data);
    cache = { at: Date.now(), companies };
    companies.catch(() => {
      cache = null;
    });
  }
  return cache.companies;
}

/** The YC page of the startup whose website is on this domain. */
export const ycPageFor = (companies: readonly YcCompany[], domain: string): string | null =>
  companies.find((c) => c.url && c.website && normalizeWebsite(c.website)?.domain === domain)?.url ?? null;

/** Active founders as a YC company page lists them (name and title). */
export function foundersOnPage(html: string): Person[] {
  const founders = (pageProps(html).company as { founders?: unknown } | null | undefined)?.founders;
  if (!Array.isArray(founders)) return [];
  return founders.flatMap((founder: { full_name?: unknown; title?: unknown; is_active?: unknown } | null) => {
    if (typeof founder?.full_name !== 'string' || !founder.full_name.trim() || founder.is_active === false) return [];
    const role = (typeof founder.title === 'string' ? rolesIn(founder.title) : null) ?? 'Founder';
    return [{ name: founder.full_name.replace(/\s+/g, ' ').trim(), role, source: 'yc' as const, url: null }];
  });
}

/** The founders of the YC startup on this domain, from its public YC page ([] when it isn't one). */
export async function ycFounders(domain: string): Promise<Person[]> {
  try {
    const url = ycPageFor(await loadYcCompanies(), domain);
    const page = url ? await fetchHtml(url) : null;
    return page ? foundersOnPage(page.html) : [];
  } catch (error) {
    log.debug({ domain, reason: errorMessage(error) }, 'YC founders lookup failed');
    return [];
  }
}

/** Product startups from YC's directory; needs no key. */
export class YcSource implements Source {
  readonly name = 'yc';

  isEnabled(): boolean {
    return true;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const companies = ycCompaniesIn(await loadYcCompanies(), city.name);
    log.info({ city: city.name, hiring: companies.filter((c) => c.hiring).length }, `YC: ${companies.length} active startups in ${city.name}`);
    return activeField().targeting ? withPostings(companies, { country: city.country, cities: [city] }) : companies;
  }

  async discoverOutside(home: Home): Promise<CompanyInput[]> {
    const { targeting } = activeField();
    if (!targeting) return [];
    const [directory, hiringHere] = await Promise.all([loadYcCompanies(), slugsHiringHere(home, targeting.openings.ycRole)]);
    const companies = ycCompaniesOutside(directory, home, hiringHere);
    log.info({ hiring: companies.filter((c) => c.hiring).length }, `YC: ${companies.length} active startups outside your cities, based or hiring in ${home.country}`);
    return withPostings(companies, home);
  }
}
