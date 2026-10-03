import { KNOWN_CITY_NAMES } from '../config/keywords.js';
import { localityMentionsCity, localityMentionsOtherCity } from '../utils/cityMatch.js';
import { cityBBox, parseBoundary, pointInArea, pointInBoundary, type CityGeometry } from '../utils/geo.js';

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
  | { keep: true; reason: 'inside boundary' | 'locality' | 'inside box' | 'no location' }
  | { keep: false; reason: 'in another city' | 'outside boundary' | 'other city' | 'outside box' };

/**
 * Builds the check that decides whether a place found while searching around `city` belongs to it.
 * Sources search a generous window, so neighbouring cities show up and are filtered out here:
 *
 * 1. Inside this city's boundary -> keep. Inside another saved city's boundary -> leave it out.
 * 2. Locality names this city -> keep (e.g. Kharghar listings saying "Navi Mumbai").
 * 3. Outside this city's boundary (when it has one) -> leave it out.
 * 4. Locality names a different known city ("Thane") -> leave it out.
 * 5. Otherwise (neighbourhood-only locality, or none) -> keep if inside the city's box.
 *
 * Places without coordinates or locality (registry and GitHub data) are matched by their own
 * address rules, so they are kept.
 */
export function createMembershipCheck(
  city: MembershipCity,
  allCities: readonly MembershipCity[],
): (place: PlaceLocation) => Membership {
  const boundary = parseBoundary(city.boundary);
  const others = allCities.filter((other) => other.id !== city.id);
  const otherBoundaries = others.map((other) => parseBoundary(other.boundary)).filter((b) => b !== null);
  const otherNames = [...new Set([...KNOWN_CITY_NAMES, ...others.map((other) => other.name.toLowerCase())])];
  const box = cityBBox(city);

  return (place) => {
    const locality = place.locality?.trim() || null;
    const hasPoint = typeof place.lat === 'number' && typeof place.lng === 'number';
    const lat = place.lat ?? 0;
    const lng = place.lng ?? 0;

    if (hasPoint) {
      if (boundary && pointInBoundary(lat, lng, boundary)) return { keep: true, reason: 'inside boundary' };
      if (otherBoundaries.some((b) => pointInBoundary(lat, lng, b))) return { keep: false, reason: 'in another city' };
    }
    if (locality && localityMentionsCity(locality, city.name, otherNames)) return { keep: true, reason: 'locality' };
    if (hasPoint && boundary) return { keep: false, reason: 'outside boundary' };
    if (locality && localityMentionsOtherCity(locality, city.name, otherNames)) return { keep: false, reason: 'other city' };
    if (hasPoint) return pointInArea(lat, lng, box) ? { keep: true, reason: 'inside box' } : { keep: false, reason: 'outside box' };
    return { keep: true, reason: 'no location' };
  };
}
