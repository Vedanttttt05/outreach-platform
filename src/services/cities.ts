import { Prisma, prisma, type City } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { parseBoundary, pointInBoundary } from '../utils/geo.js';
import { geocodeCity, type GeocodeResult } from './geocoder.js';

/** How far around the center sources search (km). Wide on purpose: membership rules do the filtering. */
export const DEFAULT_RADIUS_KM = 25;

/** A city filter: a saved city's id, or the companies outside all of them. */
export const OUTSIDE = 'outside';
export type CityFilter = number | typeof OUTSIDE;
export const inCity = (city: CityFilter | undefined): Prisma.CompanyWhereInput => (city === undefined ? {} : { cityId: city === OUTSIDE ? null : city });

/**
 * The name a city is stored under: the first comma-separated part of the query, so
 * `city:add -- "Pune, India"` (disambiguation for the geocoder) is saved as "Pune".
 */
export function cityNameFromQuery(query: string): string {
  return (query.split(',')[0] ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Prefers OpenStreetMap's spelling when it is the same name ("pune" -> "Pune"), but keeps the
 * user's name when OSM resolved to something else (e.g. "Bombay" -> "Mumbai").
 */
export function canonicalCityName(requested: string, geo: GeocodeResult): string {
  const osmName = cityNameFromQuery(geo.displayName);
  return osmName.toLowerCase() === requested.toLowerCase() ? osmName : requested;
}

/** Case-insensitive lookup, so `city:disable -- pune` finds "Pune". */
export function findCityByName(name: string): Promise<City | null> {
  return prisma.city.findFirst({ where: { name: { equals: name.trim(), mode: 'insensitive' } } });
}

export async function getCityOrThrow(name: string): Promise<City> {
  const city = await findCityByName(name);
  if (!city) throw new UserError(`No city named "${name}". Run \`npm run city:list\` to see saved cities.`);
  return city;
}

export function listCitiesWithCounts() {
  return prisma.city.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { companies: true } } },
  });
}

export function getActiveCities(): Promise<City[]> {
  return prisma.city.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
}

export function getAllCities(): Promise<City[]> {
  return prisma.city.findMany({ orderBy: { name: 'asc' } });
}

export async function createCity(name: string, geo: GeocodeResult, radiusKm = DEFAULT_RADIUS_KM): Promise<City> {
  if (await findCityByName(name)) throw new UserError(`City "${name}" already exists.`);
  return prisma.city.create({
    data: {
      name,
      state: geo.state,
      country: geo.country,
      lat: geo.lat,
      lng: geo.lng,
      bboxSouth: geo.bbox.south,
      bboxWest: geo.bbox.west,
      bboxNorth: geo.bbox.north,
      bboxEast: geo.bbox.east,
      boundary: geo.boundary ?? Prisma.DbNull,
      radiusKm,
    },
  });
}

/**
 * Fetches city limits for a city saved without them (e.g. before boundaries were stored). The
 * boundary is only accepted if it contains the city's saved center, so a re-geocode can't swap
 * in a different place. Returns the city unchanged when OSM has no boundary.
 */
export async function backfillCityBoundary(city: City): Promise<City> {
  if (parseBoundary(city.boundary)) return city;
  const geo = await geocodeCity([city.name, city.state, city.country].filter(Boolean).join(', '));
  if (!geo?.boundary || !pointInBoundary(city.lat, city.lng, geo.boundary)) return city;
  return prisma.city.update({
    where: { id: city.id },
    data: {
      boundary: geo.boundary,
      bboxSouth: geo.bbox.south,
      bboxWest: geo.bbox.west,
      bboxNorth: geo.bbox.north,
      bboxEast: geo.bbox.east,
    },
  });
}

export async function setCityActive(name: string, active: boolean): Promise<{ city: City; changed: boolean }> {
  const city = await getCityOrThrow(name);
  if (city.active === active) return { city, changed: false };
  const updated = await prisma.city.update({ where: { id: city.id }, data: { active } });
  return { city: updated, changed: true };
}

/**
 * Cities with companies are kept so lead history (and the "never email twice" guarantee)
 * survives; they should be disabled instead.
 */
export async function assertCityRemovable(city: City): Promise<void> {
  const companyCount = await prisma.company.count({ where: { cityId: city.id } });
  if (companyCount > 0) {
    throw new UserError(
      `"${city.name}" has ${companyCount} compan${companyCount === 1 ? 'y' : 'ies'} linked to it and can't be removed ` +
        `without losing lead history. Use \`npm run city:disable -- "${city.name}"\` to stop discovery instead.`,
    );
  }
}

export async function removeCity(city: City): Promise<void> {
  await assertCityRemovable(city);
  // The FK is ON DELETE RESTRICT, so a company inserted concurrently still blocks the delete.
  await prisma.city.delete({ where: { id: city.id } });
}
