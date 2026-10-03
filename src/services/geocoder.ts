import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { parseBoundary, type Area, type Boundary } from '../utils/geo.js';
import { RateLimiter } from '../utils/rateLimiter.js';

const log = createLogger('geocoder');

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

// Nominatim usage policy: at most 1 request per second, identifying User-Agent (set in http.ts).
const nominatimLimiter = new RateLimiter(1000);

/** City limits are simplified to ~50 m, which keeps a boundary to a few KB. */
const POLYGON_TOLERANCE_DEG = '0.0005';

/** Nominatim address types that describe a city itself (not a district, state or street). */
const CITY_LEVEL_TYPES = new Set(['city', 'town', 'municipality', 'village']);

/** Subset of a Nominatim `format=json&addressdetails=1&polygon_geojson=1` search result. */
export interface NominatimPlace {
  display_name: string;
  lat: string;
  lon: string;
  /** [south, north, west, east] as strings. */
  boundingbox: [string, string, string, string];
  addresstype?: string;
  type?: string;
  geojson?: unknown;
  address?: Partial<Record<'city' | 'town' | 'village' | 'county' | 'state' | 'country' | 'country_code', string>>;
}

export type BoundingBox = Area;

export interface GeocodeResult {
  displayName: string;
  lat: number;
  lng: number;
  bbox: BoundingBox;
  state: string | null;
  country: string | null;
  placeType: string | null;
  /** City limits, when OSM maps the city as a boundary rather than just a point. */
  boundary: Boundary | null;
}

function toNumber(value: string, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Nominatim returned a non-numeric ${field}: "${value}"`);
  return n;
}

export function parseNominatimPlace(place: NominatimPlace): GeocodeResult {
  const [south, north, west, east] = place.boundingbox;
  return {
    displayName: place.display_name,
    lat: toNumber(place.lat, 'lat'),
    lng: toNumber(place.lon, 'lon'),
    bbox: {
      south: toNumber(south, 'bbox south'),
      west: toNumber(west, 'bbox west'),
      north: toNumber(north, 'bbox north'),
      east: toNumber(east, 'bbox east'),
    },
    state: place.address?.state ?? null,
    country: place.address?.country ?? null,
    placeType: place.addresstype ?? place.type ?? null,
    boundary: parseBoundary(place.geojson),
  };
}

const firstSegment = (displayName: string) => displayName.split(',')[0]!.trim().toLowerCase();

/**
 * Picks the result that is the city itself. Nominatim may rank the surrounding district first
 * ("Thane" -> Thane district) or return the city only as a point next to its boundary; prefer a
 * city-level result, and among same-named city-level results the one with a boundary.
 */
export function pickCityResult(places: readonly NominatimPlace[]): NominatimPlace | undefined {
  const cityLevel = places.filter((p) => p.addresstype && CITY_LEVEL_TYPES.has(p.addresstype));
  const first = cityLevel[0];
  if (!first) return places[0];
  const name = firstSegment(first.display_name);
  return (
    cityLevel.find((p) => firstSegment(p.display_name) === name && parseBoundary(p.geojson) !== null) ?? first
  );
}

/** Geocodes a free-form place name with OpenStreetMap Nominatim. Returns null when nothing matches. */
export async function geocodeCity(query: string): Promise<GeocodeResult | null> {
  const url = new URL(NOMINATIM_SEARCH_URL);
  url.search = new URLSearchParams({
    q: query,
    format: 'json',
    limit: '5',
    addressdetails: '1',
    polygon_geojson: '1',
    polygon_threshold: POLYGON_TOLERANCE_DEG,
  }).toString();

  await nominatimLimiter.acquire('nominatim');
  log.debug({ query }, 'Geocoding');
  // English names, otherwise Indian places can come back in Devanagari.
  const places = await fetchJson<NominatimPlace[]>(url, { headers: { 'Accept-Language': 'en' } });

  const place = pickCityResult(places);
  return place ? parseNominatimPlace(place) : null;
}

/** Approximate width × height of a bounding box in km (fine for sanity checks, not navigation). */
export function bboxSizeKm(bbox: BoundingBox): { widthKm: number; heightKm: number } {
  const KM_PER_DEG_LAT = 111.32;
  const midLatRad = (((bbox.north + bbox.south) / 2) * Math.PI) / 180;
  return {
    widthKm: Math.abs(bbox.east - bbox.west) * KM_PER_DEG_LAT * Math.cos(midLatRad),
    heightKm: Math.abs(bbox.north - bbox.south) * KM_PER_DEG_LAT,
  };
}
