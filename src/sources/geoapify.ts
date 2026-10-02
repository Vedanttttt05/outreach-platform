import { GEOAPIFY_CATEGORIES, matchesCompanyNameKeywords, NON_COMPANY_NAME_REGEX } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('geoapify');

const PLACES_URL = 'https://api.geoapify.com/v2/places';
const PAGE_SIZE = 500;
/** Caps cost per city: 10 pages x 500 places = at most 250 credits (free plan: 3000/day). */
const MAX_PAGES = 10;

const geoapifyLimiter = new RateLimiter(1_000);

type RawTags = Record<string, unknown>;

export interface GeoapifyFeature {
  properties: {
    name?: string;
    website?: string;
    formatted?: string;
    address_line1?: string;
    address_line2?: string;
    categories?: string[];
    contact?: { phone?: string; email?: string };
    /** Original OpenStreetMap tags, when the place comes from OSM. */
    datasource?: { raw?: RawTags };
  };
}

interface GeoapifyResponse {
  features: GeoapifyFeature[];
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

export function mapGeoapifyFeature(feature: GeoapifyFeature): CompanyInput | null {
  const p = feature.properties;
  const raw = p.datasource?.raw ?? {};
  const name = str(p.name) ?? str(raw.name);
  if (!name || !matchesCompanyNameKeywords(name) || NON_COMPANY_NAME_REGEX.test(name)) return null;

  return {
    name,
    source: 'GEOAPIFY',
    website: str(p.website) ?? str(raw.website) ?? str(raw['contact:website']) ?? null,
    phone: str(p.contact?.phone) ?? str(raw.phone) ?? str(raw['contact:phone']) ?? null,
    emails: [str(p.contact?.email), str(raw.email), str(raw['contact:email'])].filter((e): e is string => Boolean(e)),
    address: str(p.formatted) ?? ([p.address_line1, p.address_line2].filter(Boolean).join(', ') || null),
    description: str(raw.description) ?? null,
  };
}

export class GeoapifySource implements Source {
  readonly name = 'geoapify';
  readonly requirement = 'GEOAPIFY_API_KEY';

  constructor(private readonly apiKey: string | undefined) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const features: GeoapifyFeature[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(PLACES_URL);
      url.search = new URLSearchParams({
        categories: GEOAPIFY_CATEGORIES.join(','),
        filter: `circle:${city.lng},${city.lat},${city.radiusKm * 1000}`,
        bias: `proximity:${city.lng},${city.lat}`,
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
        lang: 'en',
        apiKey: this.apiKey!,
      }).toString();

      await geoapifyLimiter.acquire('geoapify');
      const { features: batch } = await fetchJson<GeoapifyResponse>(url);
      features.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      if (page === MAX_PAGES - 1) log.warn({ city: city.name }, `Stopped after ${MAX_PAGES} pages; results truncated`);
    }

    const companies = features.map(mapGeoapifyFeature).filter((c): c is CompanyInput => c !== null);
    log.info(
      { city: city.name, places: features.length, kept: companies.length },
      `Geoapify: ${companies.length}/${features.length} places match the name keywords`,
    );
    return companies;
  }
}
