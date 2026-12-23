import * as cheerio from 'cheerio';
import { CITY_ALIASES } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { fetchHtml } from '../services/crawler.js';
import { rolesIn } from '../services/linkedin.js';
import type { Person } from '../services/people.js';
import { normalizeCityName } from '../utils/cityMatch.js';
import { requestJson } from '../utils/http.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { normalizeWebsite } from '../utils/normalize.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('yc');

/**
 * Y Combinator's public company directory, as the open yc-oss project republishes it every day
 * (https://github.com/yc-oss/api). No key; about 10 MB, downloaded once per run.
 */
export const YC_COMPANIES_URL = 'https://yc-oss.github.io/api/companies/all.json';
const DOWNLOAD_TIMEOUT_MS = 60_000;
const CACHE_MS = 60 * 60_000;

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

/** YC startups still operating in this city: product companies, with their YC jobs page when hiring. */
export function ycCompaniesIn(companies: readonly YcCompany[], cityName: string): CompanyInput[] {
  const name = normalizeCityName(cityName);
  const names = new Set([name, ...(CITY_ALIASES[name] ?? [])]);
  return companies
    .filter((c) => c.name && c.status === 'Active' && locationCities(c.all_locations ?? '').some((city) => names.has(city)))
    .map((c) => ({
      name: c.name!,
      source: 'YC' as const,
      website: c.website ?? null,
      description: [c.one_liner, c.long_description].filter(Boolean).join('. ') || null,
      locality: cityName,
      productCompany: true,
      hiring: c.isHiring ?? null,
      jobsUrl: c.isHiring && c.url ? `${c.url.replace(/\/+$/, '')}/jobs` : null,
    }));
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
  let founders: unknown;
  try {
    const page = JSON.parse(cheerio.load(html)('[data-page]').attr('data-page') ?? '') as { props?: { company?: { founders?: unknown } } };
    founders = page.props?.company?.founders;
  } catch {
    return [];
  }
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
    return companies;
  }
}
