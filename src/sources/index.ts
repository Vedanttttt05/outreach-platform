import { env } from '../config/env.js';
import type { City } from '../db/client.js';
import { FoursquareSource } from './foursquare.js';
import { GeoapifySource } from './geoapify.js';
import { GitHubSource } from './github.js';
import { McaSource } from './mca.js';
import { OverpassSource } from './overpass.js';
import { OvertureSource } from './overture.js';
import { YcSource } from './yc.js';
import type { Source } from './types.js';

export type { CompanyInput, Source } from './types.js';

export const SOURCE_NAMES = ['overpass', 'overture', 'geoapify', 'foursquare', 'yc', 'mca', 'github'] as const;
export type SourceName = (typeof SOURCE_NAMES)[number];

export const isSourceName = (value: string): value is SourceName =>
  (SOURCE_NAMES as readonly string[]).includes(value);

export interface SourceOptions {
  /** All active cities; MCA rows are matched against these by address. */
  cities: readonly City[];
  /** data.gov.in company master CSV; enables the MCA source. */
  mcaFile?: string;
}

/** Every discovery source, in run order. Disabled ones (missing key/file) report isEnabled() = false. */
export function createSources({ cities, mcaFile }: SourceOptions): Source[] {
  return [
    new OverpassSource(),
    new OvertureSource(),
    new GeoapifySource(env.GEOAPIFY_API_KEY),
    new FoursquareSource(env.FOURSQUARE_API_KEY),
    // After the map sources, so a startup they already list gets its product and hiring details merged in.
    new YcSource(),
    new McaSource(mcaFile, cities),
    new GitHubSource(env.GITHUB_TOKEN),
  ];
}
