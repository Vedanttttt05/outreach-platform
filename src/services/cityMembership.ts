import { CITY_FRINGE_KM, KNOWN_CITY_NAMES } from '../config/keywords.js';
import { localityMentionsCity, localityMentionsOtherCity, normalizeCityName } from '../utils/cityMatch.js';
import {
  cityBBox,
  distanceToBoundaryKm,
  parseBoundary,
  pointInArea,
  pointInBoundary,
  type CityGeometry,
} from '../utils/geo.js';

export interface MembershipCity extends CityGeometry {
  id: number;
  name: string;
  /** Stored GeoJSON (validated here). */
  boundary: unknown;
}

/** Where a discovered place says it is. */
export interface PlaceLocation {
  /** City-level address field from the source (Overture locality, OSM addr:city...). */
  locality?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export type Membership =
  | { keep: true; reason: 'inside boundary' | 'locality' | 'near boundary' | 'inside box' | 'no location' }
  | { keep: false; reason: 'in another city' | 'other city' | 'outside boundary' | 'outside box' };

/**
 * Builds the check that decides whether a place found while searching around `city` belongs to it.
 * Sources search a generous window, so neighbouring cities show up and are filtered out here:
 *
 * 1. Inside this city's official limits -> keep. Inside another saved city's limits -> that city's.
 * 2. Locality names this city, an alias, or a satellite in its metro area -> keep
 *    ("Pimpri-Chinchwad" for Pune, Kharghar listings saying "Navi Mumbai").
 * 3. Locality is another city (known Indian city or one you saved) -> leave out ("Thane").
 * 4. Locality is just a neighbourhood, or missing: decide by position. With official limits, keep
 *    neighbourhood listings within CITY_FRINGE_KM of them (Electronic City, Siruseri) but not
 *    anonymous points outside them; without limits, keep anything inside the city's box.
 *
 * Registry (MCA) and GitHub results have neither coordinates nor locality and were already
 * matched by their address text, so they're kept.
 */
export function createMembershipCheck(
  city: MembershipCity,
  allCities: readonly MembershipCity[],
): (place: PlaceLocation) => Membership {
  const boundary = parseBoundary(city.boundary);
  const others = allCities.filter((other) => other.id !== city.id);
  const otherBoundaries = others.map((other) => parseBoundary(other.boundary)).filter((b) => b !== null);
  const savedNames = others.map((other) => other.name);
  const otherNames = [...new Set([...KNOWN_CITY_NAMES, ...savedNames.map(normalizeCityName)])].filter(
    (name) => name !== normalizeCityName(city.name),
  );
  const box = cityBBox(city);

  return (place) => {
    const locality = place.locality?.trim() || null;
    const hasPoint = Number.isFinite(place.lat) && Number.isFinite(place.lng);
    const lat = place.lat ?? 0;
    const lng = place.lng ?? 0;

    if (hasPoint) {
      if (boundary && pointInBoundary(lat, lng, boundary)) return { keep: true, reason: 'inside boundary' };
      if (otherBoundaries.some((b) => pointInBoundary(lat, lng, b))) return { keep: false, reason: 'in another city' };
    }
    if (locality) {
      if (localityMentionsCity(locality, city.name, otherNames, savedNames)) return { keep: true, reason: 'locality' };
      if (localityMentionsOtherCity(locality, city.name, otherNames, savedNames)) return { keep: false, reason: 'other city' };
    }
    if (!hasPoint) return { keep: true, reason: 'no location' };
    if (boundary) {
      const nearLimits = locality !== null && distanceToBoundaryKm(lat, lng, boundary) <= CITY_FRINGE_KM;
      return nearLimits ? { keep: true, reason: 'near boundary' } : { keep: false, reason: 'outside boundary' };
    }
    return pointInArea(lat, lng, box) ? { keep: true, reason: 'inside box' } : { keep: false, reason: 'outside box' };
  };
}
