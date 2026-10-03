import {
  COMPANY_NAME_KEYWORDS,
  NON_COMPANY_NAME_REGEX,
  OSM_CRAFT_VALUES,
  OSM_EXCLUDED_AMENITIES,
  OSM_EXCLUDED_KEYS,
  OSM_EXCLUDED_OFFICES,
  OSM_OFFICE_VALUES,
} from '../config/keywords.js';
import type { City } from '../db/client.js';
import { searchArea, type Area } from '../utils/geo.js';
import { fetchJson, isTransientHttpError } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import { withRetry } from '../utils/retry.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('overpass');

/** Public instances, tried in turn when one is overloaded (504/429 are common on the main one). */
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  // Slower and updated less often; last resort.
  'https://overpass.kumi.systems/api/interpreter',
];

// Fair use: at most one query every 10 seconds, across all endpoints.
const overpassLimiter = new RateLimiter(10_000);

/** Server-side query budget; the HTTP timeout leaves room for queueing on top of it. */
const QUERY_TIMEOUT_SEC = 90;
const HTTP_TIMEOUT_MS = 150_000;

type Tags = Record<string, string | undefined>;

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Tags;
  /** Nodes carry coordinates; ways/relations get a `center` from `out center`. */
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
}

interface OverpassResponse {
  elements: OverpassElement[];
  /** Present when the server hit a runtime error (timeout, memory); results may be partial. */
  remark?: string;
}

/** Big areas time out on the public servers, so windows wider than this are queried in tiles. */
const MAX_TILE_KM = 35;
const KM_PER_DEG_LAT = 111.32;

/** Splits an area into a grid of tiles no wider or taller than `maxKm`. */
export function tileArea(area: Area, maxKm = MAX_TILE_KM): Area[] {
  const midLat = ((area.north + area.south) / 2) * (Math.PI / 180);
  const rows = Math.max(1, Math.ceil(((area.north - area.south) * KM_PER_DEG_LAT) / maxKm));
  const cols = Math.max(1, Math.ceil(((area.east - area.west) * KM_PER_DEG_LAT * Math.cos(midLat)) / maxKm));
  const dLat = (area.north - area.south) / rows;
  const dLng = (area.east - area.west) / cols;
  const tiles: Area[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      tiles.push({
        south: area.south + r * dLat,
        north: area.south + (r + 1) * dLat,
        west: area.west + c * dLng,
        east: area.west + (c + 1) * dLng,
      });
    }
  }
  return tiles;
}

/** Escapes a literal for use inside an Overpass QL regex string ("..."). */
function overpassRegexLiteral(term: string): string {
  const regexEscaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return regexEscaped.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Companies by name keyword, IT-ish office tags, or craft=software, within the search area. */
export function buildOverpassQuery(area: Area): string {
  const box = `(${area.south},${area.west},${area.north},${area.east})`;
  const names = COMPANY_NAME_KEYWORDS.map(overpassRegexLiteral).join('|');
  return [
    `[out:json][timeout:${QUERY_TIMEOUT_SEC}];`,
    '(',
    `  nwr["name"~"${names}",i]${box};`,
    `  nwr["office"~"^(${OSM_OFFICE_VALUES.join('|')})$"]${box};`,
    `  nwr["craft"~"^(${OSM_CRAFT_VALUES.join('|')})$"]${box};`,
    ');',
    'out tags center;',
  ].join('\n');
}

const hasLatinLetters = (s: string) => /[a-z]/i.test(s);

/** Prefers `name`, falling back to the English name when `name` is in another script. */
function pickName(tags: Tags): string | undefined {
  const name = tags.name?.trim();
  if (name && hasLatinLetters(name)) return name;
  return tags['name:en']?.trim() || tags.int_name?.trim() || name || undefined;
}

/** Why an element is not a plausible employer, or null if it should be kept. */
export function exclusionReason(tags: Tags, name: string): string | null {
  const isOfficeOrCraft = Boolean(tags.office || tags.craft);
  const excludedKey = OSM_EXCLUDED_KEYS.find((key) => tags[key]);
  if (excludedKey) return `${excludedKey}=${tags[excludedKey]}`;
  if (tags.shop && !isOfficeOrCraft) return `shop=${tags.shop}`;
  if (tags.amenity && !isOfficeOrCraft && OSM_EXCLUDED_AMENITIES.includes(tags.amenity)) return `amenity=${tags.amenity}`;
  if (tags.office && OSM_EXCLUDED_OFFICES.includes(tags.office)) return `office=${tags.office}`;
  if (NON_COMPANY_NAME_REGEX.test(name)) return 'name looks like a place';
  return null;
}

function buildAddress(tags: Tags): string | null {
  if (tags['addr:full']) return tags['addr:full'];
  const parts = [
    tags['addr:housename'],
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] ?? tags['addr:neighbourhood'],
    tags['addr:city'],
    tags['addr:postcode'],
  ]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? [...new Set(parts)].join(', ') : null;
}

export type OverpassMapResult = { company: CompanyInput } | { skipped: string };

export function mapOverpassElement(element: OverpassElement): OverpassMapResult {
  const tags = element.tags ?? {};
  const name = pickName(tags);
  if (!name) return { skipped: 'no name' };
  const reason = exclusionReason(tags, name);
  if (reason) return { skipped: reason };

  return {
    company: {
      name,
      source: 'OVERPASS',
      website: tags.website ?? tags['contact:website'] ?? tags.url ?? null,
      emails: [tags.email, tags['contact:email']].filter((e): e is string => Boolean(e)),
      phone: [tags.phone, tags['contact:phone'], tags['contact:mobile'], tags.mobile].filter(Boolean).join('; ') || null,
      address: buildAddress(tags),
      description: tags.description ?? null,
      lat: element.lat ?? element.center?.lat ?? null,
      lng: element.lon ?? element.center?.lon ?? null,
      locality: tags['addr:city'] ?? null,
    },
  };
}

/** Runs a query, moving to the next public endpoint on each retry. */
function runQuery(query: string): Promise<OverpassResponse> {
  return withRetry(
    (attempt) => {
      const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]!;
      return fetchJson<OverpassResponse>(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: query }).toString(),
          timeoutMs: HTTP_TIMEOUT_MS,
        },
        { retries: 0 },
      );
    },
    {
      baseDelayMs: 15_000,
      maxDelayMs: 60_000,
      shouldRetry: isTransientHttpError,
      onRetry: (error, attempt, delayMs) =>
        log.warn(
          { attempt, delayMs, reason: error instanceof Error ? error.message : String(error) },
          'Overpass busy or unreachable, retrying on the next endpoint',
        ),
    },
  );
}

export class OverpassSource implements Source {
  readonly name = 'overpass';

  isEnabled(): boolean {
    return true;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const tiles = tileArea(searchArea(city));
    const elements = new Map<string, OverpassElement>();
    let failures = 0;
    for (const tile of tiles) {
      try {
        await overpassLimiter.acquire('overpass');
        const response = await runQuery(buildOverpassQuery(tile));
        if (response.remark) log.warn({ remark: response.remark }, 'Overpass reported a problem; results may be partial');
        for (const element of response.elements) elements.set(`${element.type}/${element.id}`, element);
      } catch (error) {
        failures++;
        log.warn({ city: city.name, reason: error instanceof Error ? error.message : String(error) }, `Overpass tile ${failures} failed`);
      }
    }
    if (failures === tiles.length) throw new Error(`Overpass is unavailable (all ${tiles.length} queries failed); try again later`);

    const companies: CompanyInput[] = [];
    const skipped: Record<string, number> = {};
    for (const element of elements.values()) {
      const result = mapOverpassElement(element);
      if ('company' in result) {
        companies.push(result.company);
      } else {
        const bucket = result.skipped.split('=')[0]!;
        skipped[bucket] = (skipped[bucket] ?? 0) + 1;
        log.debug({ id: `${element.type}/${element.id}`, name: element.tags?.name, reason: result.skipped }, 'Skipped');
      }
    }

    log.info(
      { city: city.name, tiles: tiles.length, failedTiles: failures, elements: elements.size, kept: companies.length, skipped },
      `Overpass: ${companies.length}/${elements.size} elements look like companies`,
    );
    return companies;
  }
}
