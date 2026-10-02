import {
  FOURSQUARE_QUERIES,
  FOURSQUARE_RELEVANT_CATEGORY_REGEX,
  matchesCompanyNameKeywords,
  NON_COMPANY_NAME_REGEX,
  RETAIL_CATEGORY_REGEX,
} from '../config/keywords.js';
import type { City } from '../db/client.js';
import { nextLinkFromHeader, requestJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('foursquare');

// Foursquare Places API (2025+): service key as Bearer token, date-based version header.
const SEARCH_URL = 'https://places-api.foursquare.com/places/search';
const API_VERSION = '2025-06-17';
/** "Pro" fields only; description/hours etc. are Premium and billed separately. */
const FIELDS = 'fsq_place_id,name,location,categories,website,tel,email';
const PAGE_LIMIT = 50;
const MAX_PAGES_PER_QUERY = 3;
const MAX_RADIUS_M = 100_000;

const foursquareLimiter = new RateLimiter(1_000);

export interface FoursquarePlace {
  fsq_place_id: string;
  name?: string;
  location?: { formatted_address?: string; address?: string; locality?: string };
  categories?: Array<{ name?: string }>;
  website?: string;
  tel?: string;
  email?: string;
}

interface SearchResponse {
  results: FoursquarePlace[];
}

/** Keeps software/IT places; drops computer shops that merely share a name keyword. */
export function isRelevantFoursquarePlace(place: FoursquarePlace): boolean {
  const name = place.name ?? '';
  if (!name || NON_COMPANY_NAME_REGEX.test(name)) return false;
  const categories = (place.categories ?? []).map((c) => c.name ?? '').filter(Boolean);
  if (categories.some((c) => FOURSQUARE_RELEVANT_CATEGORY_REGEX.test(c))) return true;
  const retailOnly = categories.length > 0 && categories.every((c) => RETAIL_CATEGORY_REGEX.test(c));
  return matchesCompanyNameKeywords(name) && !retailOnly;
}

export function mapFoursquarePlace(place: FoursquarePlace): CompanyInput {
  return {
    name: place.name!,
    source: 'FOURSQUARE',
    website: place.website ?? null,
    phone: place.tel ?? null,
    emails: place.email ? [place.email] : [],
    address: place.location?.formatted_address ?? place.location?.address ?? null,
  };
}

export class FoursquareSource implements Source {
  readonly name = 'foursquare';
  readonly requirement = 'FOURSQUARE_API_KEY';

  constructor(private readonly apiKey: string | undefined) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  private async search(query: string, city: City): Promise<FoursquarePlace[]> {
    const url = new URL(SEARCH_URL);
    url.search = new URLSearchParams({
      query,
      ll: `${city.lat},${city.lng}`,
      radius: String(Math.min(city.radiusKm * 1000, MAX_RADIUS_M)),
      limit: String(PAGE_LIMIT),
      fields: FIELDS,
    }).toString();

    const places: FoursquarePlace[] = [];
    let next: string | null = url.toString();
    for (let page = 0; next && page < MAX_PAGES_PER_QUERY; page++) {
      await foursquareLimiter.acquire('foursquare');
      const { data, headers }: { data: SearchResponse; headers: Headers } = await requestJson<SearchResponse>(next, {
        headers: { Authorization: `Bearer ${this.apiKey}`, 'X-Places-Api-Version': API_VERSION },
      });
      places.push(...data.results);
      next = nextLinkFromHeader(headers.get('link'));
    }
    return places;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const byId = new Map<string, FoursquarePlace>();
    for (const query of FOURSQUARE_QUERIES) {
      for (const place of await this.search(query, city)) byId.set(place.fsq_place_id, place);
    }

    const companies = [...byId.values()].filter(isRelevantFoursquarePlace).map(mapFoursquarePlace);
    log.info(
      { city: city.name, places: byId.size, kept: companies.length },
      `Foursquare: ${companies.length}/${byId.size} places look like software companies`,
    );
    return companies;
  }
}
