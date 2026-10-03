import {
  GEOAPIFY_CATEGORIES,
  GEOAPIFY_COMPANY_CATEGORIES,
  matchesCompanyNameKeywords,
  NON_COMPANY_NAME_REGEX,
} from '../config/keywords.js';
import type { City } from '../db/client.js';
import { searchArea, tileArea, type Area } from '../utils/geo.js';
import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('geoapify');

const PLACES_URL = 'https://api.geoapify.com/v2/places';
/** Larger pages are slow (~25 s) and sometimes come back empty; 100 per page is reliable. */
const PAGE_SIZE = 100;
/** Caps cost: 10 pages x 100 places per tile = at most 50 credits a tile (free plan: 3000/day). */
const MAX_PAGES_PER_TILE = 10;
/** The API takes 10-25 s per page, well over the default crawl timeout. */
const TIMEOUT_MS = 60_000;

const geoapifyLimiter = new RateLimiter(1_000);

type RawTags = Record<string, unknown>;

export interface GeoapifyFeature {
  properties: {
    name?: string;
    lat?: number;
    lon?: number;
    city?: string;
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

/** The English name when the main one is in another script (Geoapify returns local names as-is). */
function pickName(p: GeoapifyFeature['properties'], raw: RawTags): string | undefined {
  const candidates = [str(p.name), str(raw.name), str(raw['name:en']), str(raw.int_name)];
  return candidates.find((name) => name && /[a-z]/i.test(name));
}

export function mapGeoapifyFeature(feature: GeoapifyFeature): CompanyInput | null {
  const p = feature.properties;
  const raw = p.datasource?.raw ?? {};
  const name = pickName(p, raw);
  if (!name || NON_COMPANY_NAME_REGEX.test(name)) return null;

  // Same rule as Overpass: IT/company offices are kept as-is, other categories need a keyword name.
  const isCompanyOffice = (p.categories ?? []).some((c) => GEOAPIFY_COMPANY_CATEGORIES.includes(c));
  if (!isCompanyOffice && !matchesCompanyNameKeywords(name)) return null;

  return {
    name,
    source: 'GEOAPIFY',
    website: str(p.website) ?? str(raw.website) ?? str(raw['contact:website']) ?? null,
    phone: str(p.contact?.phone) ?? str(raw.phone) ?? str(raw['contact:phone']) ?? null,
    emails: [str(p.contact?.email), str(raw.email), str(raw['contact:email'])].filter((e): e is string => Boolean(e)),
    address: str(p.formatted) ?? ([p.address_line1, p.address_line2].filter(Boolean).join(', ') || null),
    description: str(raw.description) ?? null,
    lat: p.lat ?? null,
    lng: p.lon ?? null,
    locality: str(p.city) ?? str(raw['addr:city']) ?? null,
  };
}

export class GeoapifySource implements Source {
  readonly name = 'geoapify';
  readonly requirement = 'GEOAPIFY_API_KEY';

  constructor(private readonly apiKey: string | undefined) {}

  isEnabled(): boolean {
    return Boolean(this.apiKey);
  }

  private async fetchPage(area: Area, page: number): Promise<GeoapifyFeature[]> {
    const url = new URL(PLACES_URL);
    url.search = new URLSearchParams({
      categories: GEOAPIFY_CATEGORIES.join(','),
      filter: `rect:${area.west},${area.south},${area.east},${area.north}`,
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
      lang: 'en',
      apiKey: this.apiKey!,
    }).toString();
    await geoapifyLimiter.acquire('geoapify');
    return (await fetchJson<GeoapifyResponse>(url, { timeoutMs: TIMEOUT_MS })).features;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    // Smaller tiles answer faster and more reliably than one big rectangle.
    const tiles = tileArea(searchArea(city));
    const features: GeoapifyFeature[] = [];
    for (const tile of tiles) {
      for (let page = 0; page < MAX_PAGES_PER_TILE; page++) {
        let batch = await this.fetchPage(tile, page);
        // Under load the API sometimes answers an empty first page; one retry usually fixes it.
        if (batch.length === 0 && page === 0) batch = await this.fetchPage(tile, page);
        features.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        if (page === MAX_PAGES_PER_TILE - 1) log.warn({ city: city.name }, `Stopped a tile after ${MAX_PAGES_PER_TILE} pages`);
      }
    }

    const companies = features.map(mapGeoapifyFeature).filter((c): c is CompanyInput => c !== null);
    log.info(
      { city: city.name, places: features.length, kept: companies.length },
      `Geoapify: ${companies.length}/${features.length} places look like companies`,
    );
    return companies;
  }
}
