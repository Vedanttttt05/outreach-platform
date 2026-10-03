import { parseArgs } from 'node:util';
import {
  assertCityRemovable,
  canonicalCityName,
  cityNameFromQuery,
  createCity,
  DEFAULT_RADIUS_KM,
  findCityByName,
  getCityOrThrow,
  listCitiesWithCounts,
  removeCity,
  setCityActive,
} from '../services/cities.js';
import { bboxSizeKm, geocodeCity, type GeocodeResult } from '../services/geocoder.js';
import { boundaryPointCount, parseBoundary } from '../utils/geo.js';
import { UserError } from '../utils/errors.js';
import { runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';
import { confirm } from './prompt.js';

const USAGE = `Usage:
  npm run city:add -- "<city>" [--radius <km>]   geocode with OpenStreetMap and save
  npm run city:list                               show all cities
  npm run city:enable -- "<city>"                 include in discovery
  npm run city:disable -- "<city>"                exclude from discovery
  npm run city:remove -- "<city>"                 delete (only if it has no companies)

Tip: add a region to disambiguate, e.g. "Aurangabad, Maharashtra". The part before
the first comma is used as the saved name.`;

function parseCli() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { radius: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
    const [command, ...rest] = positionals;
    // Joining lets unquoted multi-word names work: `npm run city:add -- Navi Mumbai`.
    return { command, name: rest.join(' ').trim(), radius: values.radius, help: values.help };
  } catch (error) {
    throw new UserError(`${(error as Error).message}\n\n${USAGE}`);
  }
}

function requireName(name: string): string {
  if (!name) throw new UserError(`City name is required.\n\n${USAGE}`);
  return name;
}

function parseRadius(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_RADIUS_KM;
  const radius = Number(raw);
  if (!Number.isInteger(radius) || radius < 1 || radius > 100) {
    throw new UserError(`--radius must be a whole number of km between 1 and 100 (got "${raw}").`);
  }
  return radius;
}

function describeGeocode(name: string, geo: GeocodeResult, radiusKm: number): string {
  const { south, west, north, east } = geo.bbox;
  const { widthKm, heightKm } = bboxSizeKm(geo.bbox);
  const f = (n: number) => n.toFixed(4);
  return [
    `Found:     ${geo.displayName}${geo.placeType ? ` (${geo.placeType})` : ''}`,
    `Save as:   ${name}`,
    `State:     ${geo.state ?? '-'}`,
    `Country:   ${geo.country ?? '-'}`,
    `Center:    ${f(geo.lat)}, ${f(geo.lng)}`,
    `BBox:      S ${f(south)}  W ${f(west)}  N ${f(north)}  E ${f(east)}  (~${widthKm.toFixed(0)} x ${heightKm.toFixed(0)} km)`,
    geo.boundary
      ? `Boundary:  OSM city limits (${boundaryPointCount(geo.boundary)} points); companies inside them belong to ${name}`
      : `Boundary:  none in OSM; companies are matched by the city named in their address, then by the box above`,
    `Search:    box widened to ${radiusKm} km around the center (only decides how far sources look)`,
  ].join('\n');
}

async function addCity(query: string, radiusKm: number): Promise<void> {
  const requested = cityNameFromQuery(query);
  if (!requested) throw new UserError('City name is empty.');
  const existing = await findCityByName(requested);
  if (existing) throw new UserError(`City "${existing.name}" already exists.`);

  logger.info(`Looking up "${query}" on OpenStreetMap Nominatim...`);
  const geo = await geocodeCity(query);
  if (!geo) {
    throw new UserError(`Nominatim found nothing for "${query}". Try adding the state, e.g. "${requested}, Maharashtra".`);
  }
  const name = canonicalCityName(requested, geo);

  console.log(`\n${describeGeocode(name, geo, radiusKm)}\n`);
  if (!(await confirm(`Save "${name}"?`, true))) {
    logger.info('Not saved.');
    return;
  }

  const city = await createCity(name, geo, radiusKm);
  logger.info(`Saved city "${city.name}" (id ${city.id}). Run \`npm run discover -- --city "${city.name}"\` next.`);
}

async function listCities(): Promise<void> {
  const cities = await listCitiesWithCounts();
  if (cities.length === 0) {
    console.log('No cities yet. Add one with: npm run city:add -- "Pune"');
    return;
  }
  console.log(
    renderTable(
      cities.map((c) => ({
        id: c.id,
        name: c.name,
        state: c.state,
        country: c.country,
        active: c.active,
        boundary: parseBoundary(c.boundary) !== null,
        radiusKm: c.radiusKm,
        companies: c._count.companies,
        lastDiscovered: c.lastDiscoveredAt,
      })),
    ),
  );
}

async function toggleCity(name: string, active: boolean): Promise<void> {
  const { city, changed } = await setCityActive(name, active);
  const state = active ? 'enabled' : 'disabled';
  logger.info(changed ? `City "${city.name}" ${state}.` : `City "${city.name}" is already ${state}.`);
}

async function deleteCity(name: string): Promise<void> {
  const city = await getCityOrThrow(name);
  await assertCityRemovable(city);
  if (!(await confirm(`Permanently remove city "${city.name}"?`))) {
    logger.info('Not removed.');
    return;
  }
  await removeCity(city);
  logger.info(`City "${city.name}" removed.`);
}

async function main(): Promise<void> {
  const { command, name, radius, help } = parseCli();
  if (help || !command) {
    console.log(USAGE);
    return;
  }

  switch (command) {
    case 'add':
      return addCity(requireName(name), parseRadius(radius));
    case 'list':
      return listCities();
    case 'enable':
      return toggleCity(requireName(name), true);
    case 'disable':
      return toggleCity(requireName(name), false);
    case 'remove':
      return deleteCity(requireName(name));
    default:
      throw new UserError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

runMain(main);
