import type { City } from '../db/client.js';
import { distanceKm } from '../utils/geo.js';
import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('wikidata');

const API_URL = 'https://www.wikidata.org/w/api.php';
const SPARQL_URL = 'https://query.wikidata.org/sparql';
/** The query service takes 30-100 s for a big city; a query that timed out is tried once more. */
const QUERY_TIMEOUT_MS = 150_000;
const QUERY_RETRY = { retries: 1, baseDelayMs: 10_000 };
/** The city's item must be this close to the saved city's center. */
const MAX_CITY_DISTANCE_KM = 30;
const MAX_EMPLOYEES = 1_000;

/** Industries and kinds of company (labels of P452 and P31, lowercase) that make a tech company. */
const TECH_WORDS =
  /software|internet|saas|e-?commerce|online|fintech|financial technology|educational technology|edtech|health technology|healthtech|artificial intelligence|machine learning|cloud|computer security|cybersecurity|information technology|technology company|startup|dot-com|\bweb\b|mobile app|video game|payment|\bdata\b|analytics|robotics|internet of things|aggregator|platform|marketplace/;
/** ...and those that don't, even with a tech label: IT services and outsourcing, news, banks. */
const OTHER_WORDS =
  /consult|service management|outsourc|staffing|business process|news|newspaper|television|broadcast|magazine|publish|media company|\bbank\b|public company|subsidiary|conglomerate|multinational/;
/** Search results that aren't the city itself ("district of Karnataka, India"). */
const NOT_A_CITY = /^(?:district|division|subdivision|taluka|tehsil|railway|airport|area of|local governing)/i;

const UNLABELLED = /^Q\d+$/;

interface SearchHit {
  id?: string;
  description?: string;
}

interface WikidataEntity {
  claims?: { P625?: Array<{ mainsnak?: { datavalue?: { value?: { latitude?: number; longitude?: number } } } }> };
}

export type SparqlRow = Record<string, { value?: string } | undefined>;

/** The first search result that is a place near the saved city's center, and not its district. */
export function pickCityItem(
  hits: readonly SearchHit[],
  entities: Readonly<Record<string, WikidataEntity | undefined>>,
  lat: number,
  lng: number,
): string | null {
  const isNear = (entity: WikidataEntity | undefined) =>
    (entity?.claims?.P625 ?? []).some((claim) => {
      const point = claim.mainsnak?.datavalue?.value;
      if (typeof point?.latitude !== 'number' || typeof point.longitude !== 'number') return false;
      return distanceKm(lat, lng, point.latitude, point.longitude) <= MAX_CITY_DISTANCE_KM;
    });
  return hits.find((hit) => hit.id && !NOT_A_CITY.test(hit.description ?? '') && isNear(entities[hit.id]))?.id ?? null;
}

/**
 * Companies with their headquarters in the city (or in a part of it), a website, and not dissolved.
 * One row per industry and kind: grouped here, which keeps the query light for the service.
 */
const companyQuery = (cityItem: string) => `SELECT ?company ?companyLabel ?companyDescription ?website ?industryLabel ?typeLabel ?employees ?exchange ?parent WHERE {
  { ?company wdt:P159 wd:${cityItem} . } UNION { ?company wdt:P159 ?hq . ?hq wdt:P131 wd:${cityItem} . }
  ?company wdt:P856 ?website .
  FILTER NOT EXISTS { ?company wdt:P576 ?dissolved . }
  OPTIONAL { ?company wdt:P452 ?industry . }
  OPTIONAL { ?company wdt:P31 ?type . }
  OPTIONAL { ?company wdt:P1128 ?employees . }
  OPTIONAL { ?company wdt:P414 ?exchange . }
  OPTIONAL { ?company wdt:P749 ?parent . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;

interface Entry {
  name: string;
  description: string | null;
  website: string;
  labels: Set<string>;
  employees: number;
  big: boolean;
}

const valueOf = (row: SparqlRow, key: string): string | null => row[key]?.value?.trim() || null;

/** The query's rows as companies: tech ones only, without big or listed ones. */
export function techCompanies(rows: readonly SparqlRow[], cityName: string): CompanyInput[] {
  const entries = new Map<string, Entry>();
  for (const row of rows) {
    const key = valueOf(row, 'company');
    const name = valueOf(row, 'companyLabel');
    const website = valueOf(row, 'website');
    // Items without an English label come back as their id ("Q123").
    if (!key || !name || !website || UNLABELLED.test(name)) continue;
    let entry = entries.get(key);
    if (!entry) {
      entry = { name, website, description: valueOf(row, 'companyDescription'), labels: new Set(), employees: 0, big: false };
      entries.set(key, entry);
    }
    for (const labelKey of ['industryLabel', 'typeLabel']) {
      const label = valueOf(row, labelKey);
      if (label && !UNLABELLED.test(label)) entry.labels.add(label.toLowerCase());
    }
    const employees = Number(valueOf(row, 'employees') ?? 0);
    if (Number.isFinite(employees)) entry.employees = Math.max(entry.employees, employees); // a malformed count is ignored
    if (valueOf(row, 'exchange') || valueOf(row, 'parent')) entry.big = true;
  }

  return [...entries.values()].flatMap((entry) => {
    const labels = [...entry.labels];
    const isTech = labels.some((label) => TECH_WORDS.test(label)) && !labels.some((label) => OTHER_WORDS.test(label));
    if (entry.big || entry.employees > MAX_EMPLOYEES || !isTech) return [];
    const what = labels.filter((label) => TECH_WORDS.test(label)).join('; ');
    return [
      {
        name: entry.name,
        source: 'WIKIDATA' as const,
        website: entry.website,
        description: [entry.description, what].filter(Boolean).join('. ') || null,
        locality: cityName,
      },
    ];
  });
}

/**
 * Technology companies Wikidata places in the city: entries with a website and a software, internet or
 * other tech industry (the open knowledge base behind Wikipedia; no key). Startups that map listings miss
 * often have one. Listed companies, subsidiaries and companies with over 1,000 people are left out: their
 * inboxes don't answer internship emails.
 */
export class WikidataSource implements Source {
  readonly name = 'wikidata';

  isEnabled(): boolean {
    return true;
  }

  private async cityItem(city: City): Promise<string | null> {
    const search = new URLSearchParams({ action: 'wbsearchentities', search: city.name, language: 'en', type: 'item', limit: '7', format: 'json' });
    const hits = (await fetchJson<{ search?: SearchHit[] }>(`${API_URL}?${search}`)).search ?? [];
    const ids = hits.flatMap((hit) => (hit.id ? [hit.id] : []));
    if (ids.length === 0) return null;
    const lookup = new URLSearchParams({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims', format: 'json' });
    const { entities = {} } = await fetchJson<{ entities?: Record<string, WikidataEntity> }>(`${API_URL}?${lookup}`);
    return pickCityItem(hits, entities, city.lat, city.lng);
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const item = await this.cityItem(city);
    if (!item) {
      log.warn({ city: city.name }, `Wikidata: no item for ${city.name} near its center; skipped`);
      return [];
    }
    const result = await fetchJson<{ results?: { bindings?: SparqlRow[] } }>(
      `${SPARQL_URL}?${new URLSearchParams({ query: companyQuery(item), format: 'json' })}`,
      { headers: { Accept: 'application/sparql-results+json' }, timeoutMs: QUERY_TIMEOUT_MS },
      QUERY_RETRY,
    );
    const companies = techCompanies(result.results?.bindings ?? [], city.name);
    log.info({ city: city.name, item }, `Wikidata: ${companies.length} tech companies in ${city.name}`);
    return companies;
  }
}
