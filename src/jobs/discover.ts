import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { prisma, type City } from '../db/client.js';
import { activeField } from '../services/activeProfile.js';
import { searchMaps } from '../services/appSettings.js';
import { backfillCityBoundary, findCityByName, getActiveCities, getAllCities } from '../services/cities.js';
import { createMembershipCheck } from '../services/cityMembership.js';
import { reassignByLocality, upsertCompanies } from '../services/companies.js';
import { loadProfile } from '../services/profile.js';
import { createSources, isSourceName, SOURCE_NAMES, type CompanyInput, type Source, type SourceName } from '../sources/index.js';
import { withDbRetry } from '../utils/dbRetry.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { homeCountry, remoteIn, type Home } from '../utils/jobPlace.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';

const log = createLogger('discover');

export interface DiscoverOptions {
  /** Limit to one (active) city; default: all active cities. */
  city?: string;
  /** Limit to one source; default: every enabled source. */
  source?: SourceName;
  /** Search the map sources too, or not, whatever the setting says (services/appSettings.ts searchMaps). */
  maps?: boolean;
  /** data.gov.in company master CSV for the MCA source. */
  mcaFile?: string;
  /** CSV of startups for the list source (sources/startupList.ts). */
  listFile?: string;
  /** Every company on that list builds its own product. */
  listProduct?: boolean;
  /** Stops before the next source when aborted (the UI's cancel button). */
  signal?: AbortSignal;
  onProgress?: (event: DiscoverProgress) => void;
}

export type DiscoverProgress =
  | { type: 'fetching'; city: string; sources: string[]; steps: number }
  | { type: 'source-start'; city: string; source: string; step: number; steps: number }
  | { type: 'source-done'; result: DiscoverResult; step: number; steps: number };

export interface DiscoverResult {
  city: string;
  source: string;
  found: number;
  /** Found while searching around the city, but located in another city. */
  outside: number;
  created: number;
  merged: number;
  unchanged: number;
  skipped: number;
  status: string;
}

async function resolveCities(cityName: string | undefined): Promise<City[]> {
  if (cityName) {
    const city = await findCityByName(cityName);
    if (!city) {
      throw new UserError(`"${cityName}" isn't a saved city yet. Add it first: npm run city:add -- "${cityName}"`);
    }
    if (!city.active) {
      throw new UserError(`"${city.name}" is disabled. Enable it with: npm run city:enable -- "${city.name}"`);
    }
    return [city];
  }
  const cities = await getActiveCities();
  if (cities.length === 0) throw new UserError('No active cities. Add one first: npm run city:add -- "Pune"');
  return cities;
}

/** The enabled sources that list companies of your field, in the field's order; `maps`: with its map sources. */
export function selectSources(options: DiscoverOptions, activeCities: readonly City[], maps = true): Source[] {
  const sources = createSources({ cities: activeCities, mcaFile: options.mcaFile, listFile: options.listFile, listProduct: options.listProduct });
  if (options.source) {
    const source = sources.find((s) => s.name === options.source)!;
    if (!source.isEnabled()) throw new UserError(`Source "${source.name}" needs ${source.requirement}.`);
    return [source];
  }
  for (const source of sources.filter((s) => !s.isEnabled())) {
    log.info(`Skipping ${source.name}: ${source.requirement} not set`);
  }
  const { sources: listed, companies, targeting } = activeField();
  const enabled = sources.filter((s) => s.isEnabled());
  for (const source of enabled.filter((s) => !listed.includes(s.name))) log.info(`Skipping ${source.name}: it doesn't list ${companies}`);
  const off = maps ? [] : (targeting?.maps.sources ?? []);
  if (off.length > 0) log.info(`Skipping ${off.join(', ')}: searching maps is off (Setup, or --maps for one run)`);
  return listed.flatMap((name) => enabled.filter((s) => s.name === name && !off.includes(name)));
}

/** Your country and cities, for companies hiring outside those cities. Null when your field doesn't look for them. */
export function homeOf(cities: readonly City[]): Home | null {
  if (!activeField().targeting?.outsideCities) return null;
  const country = homeCountry(cities);
  if (!country) log.info('Your cities have no country saved, so companies outside them are not searched');
  return country ? { country, cities } : null;
}

/** Cities saved before boundaries were stored get them on their next discovery run. */
async function withBoundary(city: City): Promise<City> {
  try {
    const updated = await backfillCityBoundary(city);
    if (updated !== city) log.info(`${city.name}: saved OSM city limits`);
    return updated;
  } catch (error) {
    log.warn({ city: city.name, reason: errorMessage(error) }, 'Could not fetch city limits; using the city box');
    return city;
  }
}

/**
 * Runs every selected source for every selected city and stores the results.
 * A failing source is logged and skipped; the others still run.
 */
export async function discover(options: DiscoverOptions = {}): Promise<DiscoverResult[]> {
  const cities = await resolveCities(options.city);
  const activeCities = options.city ? await getActiveCities() : cities;
  const sources = selectSources(options, activeCities, options.maps ?? (await searchMaps()));
  // Searching one city is about that city.
  const home = options.city ? null : homeOf(activeCities);
  const outside = home ? sources.filter((s) => s.discoverOutside) : [];
  const results: DiscoverResult[] = [];
  const signal = options.signal ?? shutdownSignal;
  const steps = cities.length * sources.length + outside.length;

  /** Saves what one source found and reports it. False when the source failed: the others still run. */
  const store = async (
    place: string,
    source: Source,
    found: PromiseSettledResult<CompanyInput[]>,
    keep: (company: CompanyInput) => boolean,
    cityId: number | null,
  ): Promise<boolean> => {
    options.onProgress?.({ type: 'source-start', city: place, source: source.name, step: results.length + 1, steps });
    const result: DiscoverResult = { city: place, source: source.name, found: 0, outside: 0, created: 0, merged: 0, unchanged: 0, skipped: 0, status: 'ok' };
    try {
      if (found.status === 'rejected') throw found.reason;
      const kept = found.value.filter(keep);
      result.found = found.value.length;
      result.outside = found.value.length - kept.length;
      // A dropped connection retries the batch: rows already written are merged, not duplicated.
      Object.assign(result, await withDbRetry(() => upsertCompanies(kept, cityId)));
    } catch (error) {
      if (error instanceof UserError) throw error; // bad input (e.g. MCA file) affects every city
      result.status = `failed: ${errorMessage(error)}`;
      log.error({ city: place, source: source.name, reason: errorMessage(error) }, 'Source failed; continuing');
      log.debug({ err: error }, 'Source failure details');
    }
    results.push(result);
    options.onProgress?.({ type: 'source-done', result, step: results.length, steps });
    return result.status === 'ok';
  };

  for (const savedCity of cities) {
    const city = await withBoundary(savedCity);
    // All saved cities (active or not): a place inside another city's limits belongs there.
    const belongsToCity = createMembershipCheck(city, await getAllCities());
    // The sources are separate services, so they're searched at the same time; saving stays one
    // source at a time, in order, so duplicates across sources merge the same way every run.
    if (signal.aborted) return results;
    options.onProgress?.({ type: 'fetching', city: city.name, sources: sources.map((s) => s.name), steps });
    log.info(`${city.name}: searching ${sources.map((s) => s.name).join(', ')}...`);
    const fetched = await Promise.allSettled(sources.map((source) => source.discover(city)));
    let succeeded = 0;
    for (const [index, source] of sources.entries()) {
      if (signal.aborted) return results;
      if (await store(city.name, source, fetched[index]!, (company) => belongsToCity(company).keep, city.id)) succeeded++;
    }
    if (succeeded > 0) {
      await prisma.city.update({ where: { id: city.id }, data: { lastDiscoveredAt: new Date() } });
    }
  }

  if (home && outside.length > 0 && !signal.aborted) {
    const place = remoteIn(home.country);
    options.onProgress?.({ type: 'fetching', city: place, sources: outside.map((s) => s.name), steps });
    log.info(`${place}: searching ${outside.map((s) => s.name).join(', ')}...`);
    const fetched = await Promise.allSettled(outside.map((source) => source.discoverOutside!(home)));
    for (const [index, source] of outside.entries()) {
      if (signal.aborted) return results;
      await store(place, source, fetched[index]!, () => true, null);
    }
  }

  const moved = await reassignByLocality();
  if (moved > 0) log.info(`Moved ${moved} companies to the saved city their address names`);
  return results;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run discover                                      all active cities, all enabled sources
  npm run discover -- --city "Pune"                     one city
  npm run discover -- --source overpass                 one source: ${SOURCE_NAMES.join(', ')}
  npm run discover -- --maps                            with the map sources, when they're off on the Setup page
  npm run discover -- --source mca --file data/mca.csv  import a data.gov.in company master CSV
  npm run discover -- --source list --file startups.csv  import a list of startups (name, website, city)
  npm run discover -- --source list --file portfolio.csv --product  ...that all build their own product`;

function parseCli(): DiscoverOptions | null {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        city: { type: 'string' },
        source: { type: 'string' },
        file: { type: 'string' },
        product: { type: 'boolean' },
        maps: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }

  const { city, source, file, product, maps, help } = parsed.values;
  if (help) return null;
  if (source !== undefined && !isSourceName(source)) {
    throw new UserError(`Unknown source "${source}". Valid sources: ${SOURCE_NAMES.join(', ')}`);
  }
  const readsFile = source === 'mca' || source === 'list';
  if (readsFile && !file) throw new UserError(`The ${source} source needs --file <path.csv>.\n\n${USAGE}`);
  if (file && !readsFile) throw new UserError('--file goes with --source mca or --source list.');

  // npm runs scripts from the project root; resolve relative paths against where npm was invoked.
  const path = file ? resolve(process.env.INIT_CWD ?? process.cwd(), file) : undefined;
  if (path && !existsSync(path)) throw new UserError(`File not found: ${path}`);

  return {
    city,
    source,
    mcaFile: source === 'mca' ? path : undefined,
    listFile: source === 'list' ? path : undefined,
    listProduct: product,
    maps,
  };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    const results = await discover(options);
    console.log(`\n${renderTable(results)}`);
    const created = results.reduce((sum, r) => sum + r.created, 0);
    const merged = results.reduce((sum, r) => sum + r.merged, 0);
    log.info(`Done: ${created} new companies, ${merged} updated.`);
  });
}
