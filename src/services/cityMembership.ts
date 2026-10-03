import { CITY_FRINGE_KM, KNOWN_CITY_NAMES } from '../config/keywords.js';
import {
  cityNamedByLocality,
  localityMentionsCity,
  localityMentionsOtherCity,
  normalizeCityName,
} from '../utils/cityMatch.js';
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
  | { keep: true; reason: 'locality' | 'inside boundary' | 'near boundary' | 'inside box' | 'no location' }
  | { keep: false; reason: 'in another city' | 'other city' | 'outside boundary' | 'outside box' };

/**
 * Builds the check that decides whether a place found while searching around `city` belongs to it.
 * Sources search a generous window, so neighbouring cities show up and are filtered out here.
 * Every place ends up in at most one saved city, whatever order cities are discovered in:
 *
 * 1. Its locality names one of your saved cities (or a satellite of one) -> that city.
 *    Listing coordinates are often off ("Sector 2, Noida" pinned in South Delhi); the address wins.
 * 2. It lies inside a saved city's official limits -> that city.
 * 3. Its locality loosely mentions this city -> keep.
 * 4. Its locality is another known Indian city ("Thane") -> leave out.
 * 5. Otherwise (neighbourhood-only locality, or none), decide by position: cities with official
 *    limits keep neighbourhood listings within CITY_FRINGE_KM of them (Electronic City, Siruseri);
 *    cities without limits keep anything inside their box.
 *
 * Registry (MCA) and GitHub results have neither coordinates nor locality and were already
 * matched by their address text, so they're kept.
 */
export function createMembershipCheck(
  city: MembershipCity,
  allCities: readonly MembershipCity[],
): (place: PlaceLocation) => Membership {
  const cities = allCities.some((c) => c.id === city.id) ? allCities : [...allCities, city];
  const boundaries = cities.map((c) => ({ id: c.id, boundary: parseBoundary(c.boundary) }));
  const ownBoundary = boundaries.find((b) => b.id === city.id)?.boundary ?? null;
  const savedNames = cities.filter((c) => c.id !== city.id).map((c) => c.name);
  const otherNames = [...new Set([...KNOWN_CITY_NAMES, ...savedNames.map(normalizeCityName)])].filter(
    (name) => name !== normalizeCityName(city.name),
  );
  const box = cityBBox(city);

  return (place) => {
    const locality = place.locality?.trim() || null;
    const hasPoint = Number.isFinite(place.lat) && Number.isFinite(place.lng);
    const lat = place.lat ?? 0;
    const lng = place.lng ?? 0;

    if (locality) {
      const named = cityNamedByLocality(locality, cities);
      if (named) return named.id === city.id ? { keep: true, reason: 'locality' } : { keep: false, reason: 'in another city' };
    }
    if (hasPoint) {
      const containing = boundaries.find((b) => b.boundary && pointInBoundary(lat, lng, b.boundary));
      if (containing) {
        return containing.id === city.id ? { keep: true, reason: 'inside boundary' } : { keep: false, reason: 'in another city' };
      }
    }
    if (locality) {
      if (localityMentionsCity(locality, city.name, otherNames, savedNames)) return { keep: true, reason: 'locality' };
      if (localityMentionsOtherCity(locality, city.name, otherNames, savedNames)) return { keep: false, reason: 'other city' };
    }
    if (!hasPoint) return { keep: true, reason: 'no location' };
    if (ownBoundary) {
      const nearLimits = locality !== null && distanceToBoundaryKm(lat, lng, ownBoundary) <= CITY_FRINGE_KM;
      return nearLimits ? { keep: true, reason: 'near boundary' } : { keep: false, reason: 'outside boundary' };
    }
    return pointInArea(lat, lng, box) ? { keep: true, reason: 'inside box' } : { keep: false, reason: 'outside box' };
  };
}

/** The saved city a stored company's locality names, if it differs from the one it's filed under. */
export function cityForLocality<T extends { id: number; name: string }>(
  locality: string | null,
  currentCityId: number | null,
  cities: readonly T[],
): T | null {
  if (!locality) return null;
  const named = cityNamedByLocality(locality, cities);
  return named && named.id !== currentCityId ? named : null;
}
