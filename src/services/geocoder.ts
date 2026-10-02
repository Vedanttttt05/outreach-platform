import { fetchJson } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';

const log = createLogger('geocoder');

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

// Nominatim usage policy: at most 1 request per second, identifying User-Agent (set in http.ts).
const nominatimLimiter = new RateLimiter(1000);

/** Subset of a Nominatim `format=json&addressdetails=1` search result. */
export interface NominatimPlace {
  display_name: string;
  lat: string;
  lon: string;
  /** [south, north, west, east] as strings. */
  boundingbox: [string, string, string, string];
  addresstype?: string;
  type?: string;
  address?: Partial<Record<'city' | 'town' | 'village' | 'county' | 'state' | 'country' | 'country_code', string>>;
}

export interface BoundingBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface GeocodeResult {
  displayName: string;
  lat: number;
  lng: number;
  bbox: BoundingBox;
  state: string | null;
  country: string | null;
  placeType: string | null;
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
  };
}

/** Geocodes a free-form place name with OpenStreetMap Nominatim. Returns null when nothing matches. */
export async function geocodeCity(query: string): Promise<GeocodeResult | null> {
  const url = new URL(NOMINATIM_SEARCH_URL);
  url.search = new URLSearchParams({ q: query, format: 'json', limit: '1', addressdetails: '1' }).toString();

  await nominatimLimiter.acquire('nominatim');
  log.debug({ query }, 'Geocoding');
  // English names, otherwise Indian places can come back in Devanagari.
  const places = await fetchJson<NominatimPlace[]>(url, { headers: { 'Accept-Language': 'en' } });

  const place = places[0];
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
