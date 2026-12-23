import { RETAIL_CATEGORY_REGEX } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { activeField, isNonCompanyName, matchesCompanyName } from '../services/activeProfile.js';
import { searchArea } from '../utils/geo.js';
import { nextLinkFromHeader, requestJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('foursquare');

// Foursquare Places API (2025+): service key as Bearer token, date-based version header.
const SEARCH_URL = 'https://places-api.foursquare.com/places/search';
const API_VERSION = '2025-06-17';
/** "Pro" fields only; description/hours etc. are Premium and billed separately. */
const FIELDS = 'fsq_place_id,name,latitude,longitude,location,categories,website,tel,email';
const PAGE_LIMIT = 50;
/** Each page is one API call; ~10 calls per city stays well inside the free monthly allowance. */
const MAX_CATEGORY_PAGES = 6;
const MAX_QUERY_PAGES = 1;
/** For fields searched by text only (no category IDs). */
const MAX_QUERY_PAGES_ALONE = 2;

const foursquareLimiter = new RateLimiter(1_000);

export interface FoursquarePlace {
  fsq_place_id: string;
  name?: string;
  latitude?: number;
  longitude?: number;
  location?: { formatted_address?: string; address?: string; locality?: string };
  categories?: Array<{ name?: string }>;
  website?: string;
  tel?: string;
  email?: string;
}

interface SearchResponse {
  results: FoursquarePlace[];
}

/** Keeps places in the field's categories; drops shops that merely share a name keyword. */
export function isRelevantFoursquarePlace(place: FoursquarePlace): boolean {
  const name = place.name ?? '';
  if (!name || isNonCompanyName(name)) return false;
  const categories = (place.categories ?? []).map((c) => c.name ?? '').filter(Boolean);
  if (categories.some((c) => activeField().foursquare.relevant.test(c))) return true;
  const retailOnly = categories.length > 0 && categories.every((c) => RETAIL_CATEGORY_REGEX.test(c));
  return matchesCompanyName(name) && !retailOnly;
}

export function mapFoursquarePlace(place: FoursquarePlace): CompanyInput {
  return {
    name: place.name!,
    source: 'FOURSQUARE',
    website: place.website ?? null,
    phone: place.tel ?? null,
    emails: place.email ? [place.email] : [],
    address: place.location?.formatted_address ?? place.location?.address ?? null,
    lat: place.latitude ?? null,
    lng: place.longitude ?? null,
    locality: place.location?.locality ?? null,
  };
}

export class FoursquareSource implements Source {
  readonly name = 'foursquare';
  readonly requirement = 'FOURSQUARE_API_KEY';

  constructor(private readonly apiKey: string | undefined) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  /** One search (by text or by categories), following Link-header pagination up to `maxPages`. */
  private async search(city: City, criteria: Record<string, string>, maxPages: number): Promise<FoursquarePlace[]> {
    const area = searchArea(city);
    const url = new URL(SEARCH_URL);
    url.search = new URLSearchParams({
      ...criteria,
      sw: `${area.south},${area.west}`,
      ne: `${area.north},${area.east}`,
      // Chains (Airtel, Samsung, bank branches) are never the small companies this is for.
      exclude_all_chains: 'true',
      limit: String(PAGE_LIMIT),
      fields: FIELDS,
    }).toString();

    const places: FoursquarePlace[] = [];
    let next: string | null = url.toString();
    for (let page = 0; next && page < maxPages; page++) {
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
    const add = (places: FoursquarePlace[]) => places.forEach((place) => byId.set(place.fsq_place_id, place));

    const { queries, categoryIds } = activeField().foursquare;
    const ids = Object.values(categoryIds);
    // Category search finds far more than free text ("software company" matched 1 place in Navi Mumbai).
    if (ids.length > 0) add(await this.search(city, { fsq_category_ids: ids.join(',') }, MAX_CATEGORY_PAGES));
    for (const query of queries) add(await this.search(city, { query }, ids.length > 0 ? MAX_QUERY_PAGES : MAX_QUERY_PAGES_ALONE));

    const companies = [...byId.values()].filter(isRelevantFoursquarePlace).map(mapFoursquarePlace);
    log.info(
      { city: city.name, places: byId.size, kept: companies.length },
      `Foursquare: ${companies.length}/${byId.size} places look like ${activeField().companies}`,
    );
    return companies;
  }
}
