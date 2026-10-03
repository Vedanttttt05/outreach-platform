import { parseArgs } from 'node:util';
import {
  assertCityRemovable,
  canonicalCityName,
  cityNameFromQuery,
  createCity,
  DEFAULT_RADIUS_KM,
  findCityByName,
  listCitiesWithCounts,
  removeCity,
  setCityActive,
} from '../services/cities.js';
import { bboxSizeKm, geocodeCity, type GeocodeResult } from '../services/geocoder.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { boundaryPointCount, parseBoundary } from '../utils/geo.js';
import { runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';
import { confirm } from './prompt.js';

const USAGE = `Usage:
  npm run city:add -- "<city>" [--radius <km>] [--yes]   geocode with OpenStreetMap and save
  npm run city:list                                       show all cities
  npm run city:enable -- "<city>"                         include in discovery
  npm run city:disable -- "<city>"                        exclude from discovery
  npm run city:remove -- "<city>" [--yes]                 delete (only if it has no companies)

Several cities at once: separate them with ";", e.g.
  npm run city:add -- "Bengaluru; Hyderabad; Chennai" --yes

Tip: add a region to disambiguate, e.g. "Aurangabad, Maharashtra". The part before
the first comma is used as the saved name.`;

function parseCli() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        radius: { type: 'string' },
        yes: { type: 'boolean', short: 'y' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    const [command, ...rest] = positionals;
    // Words are joined so unquoted multi-word names work (`city:add -- Navi Mumbai`); ";" separates cities.
    const names = rest
      .join(' ')
      .split(';')
      .map((name) => name.trim())
      .filter(Boolean);
    return { command, names, radius: values.radius, yes: values.yes ?? false, help: values.help };
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
}

function requireNames(names: string[]): string[] {
  if (names.length === 0) throw new UserError(`City name is required.\n\n${USAGE}`);
  return names;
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
    `Search:    up to ${radiusKm} km around the center (only decides how far sources look)`,
  ].join('\n');
}

async function addCity(query: string, radiusKm: number, yes: boolean): Promise<void> {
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
  if (!yes && !(await confirm(`Save "${name}"?`, true))) {
    logger.info('Not saved.');
    return;
  }

  const city = await createCity(name, geo, radiusKm);
  logger.info(`Saved city "${city.name}" (id ${city.id}).`);
}

/** Runs `action` for each name; keeps going after a failure and reports all failures at the end. */
async function forEachName(names: string[], action: (name: string) => Promise<void>): Promise<void> {
  const failures: string[] = [];
  for (const name of names) {
    try {
      await action(name);
    } catch (error) {
      if (!(error instanceof UserError) || names.length === 1) throw error;
      logger.error(error.message);
      failures.push(name);
    }
  }
  if (failures.length > 0) throw new UserError(`Failed for: ${failures.join(', ')}`);
}

/** Resolves every name up front, so a typo in one name changes nothing. */
async function resolveCities(names: string[]) {
  const cities = await Promise.all(names.map(findCityByName));
  const missing = names.filter((_, i) => !cities[i]);
  if (missing.length > 0) {
    throw new UserError(`No saved city named ${missing.map((m) => `"${m}"`).join(', ')}. Run \`npm run city:list\`.`);
  }
  return cities.map((city) => city!);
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
        active: c.active,
        limits: parseBoundary(c.boundary) !== null,
        radiusKm: c.radiusKm,
        companies: c._count.companies,
        lastDiscovered: c.lastDiscoveredAt,
      })),
    ),
  );
}

async function toggleCities(names: string[], active: boolean): Promise<void> {
  for (const city of await resolveCities(names)) {
    const { changed } = await setCityActive(city.name, active);
    const state = active ? 'enabled' : 'disabled';
    logger.info(changed ? `City "${city.name}" ${state}.` : `City "${city.name}" is already ${state}.`);
  }
}

async function deleteCities(names: string[], yes: boolean): Promise<void> {
  const cities = await resolveCities(names);
  for (const city of cities) await assertCityRemovable(city);
  for (const city of cities) {
    if (!yes && !(await confirm(`Permanently remove city "${city.name}"?`))) {
      logger.info(`"${city.name}" not removed.`);
      continue;
    }
    await removeCity(city);
    logger.info(`City "${city.name}" removed.`);
  }
}

async function main(): Promise<void> {
  const { command, names, radius, yes, help } = parseCli();
  if (help || !command) {
    console.log(USAGE);
    return;
  }

  switch (command) {
    case 'add': {
      const radiusKm = parseRadius(radius);
      await forEachName(requireNames(names), (name) => addCity(name, radiusKm, yes));
      logger.info('Next: npm run discover');
      return;
    }
    case 'list':
      return listCities();
    case 'enable':
      return toggleCities(requireNames(names), true);
    case 'disable':
      return toggleCities(requireNames(names), false);
    case 'remove':
      return deleteCities(requireNames(names), yes);
    default:
      throw new UserError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

runMain(main);
