import { CITY_ALIASES } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { normalizeCityName } from '../utils/cityMatch.js';
import { requestJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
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
