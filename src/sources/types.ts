import type { City, CompanySource } from '../db/client.js';
import type { FoundOpening } from '../services/openings.js';
import type { Home } from '../utils/jobPlace.js';

/**
 * A company as reported by a source. Values are raw: names, websites, emails and phones
 * are cleaned and normalized centrally when the company is stored.
 */
export interface CompanyInput {
  name: string;
  source: CompanySource;
  website?: string | null;
  description?: string | null;
  address?: string | null;
  phone?: string | null;
  emails?: readonly string[];
  githubOrg?: string | null;
  techStack?: readonly string[];
  lat?: number | null;
  lng?: number | null;
  /** City-level part of the address (e.g. "Navi Mumbai"), used to tell neighbouring cities apart. */
  locality?: string | null;
  /** Builds its own product (YC startups). */
  productCompany?: boolean;
  /** Where to apply (the company's jobs page). */
  jobsUrl?: string | null;
  /** Hiring right now, when the source says so. */
  hiring?: boolean | null;
  /** Its openings for you (services/openings.ts). Leave out when the source didn't look: [] says there are none. */
  openings?: readonly FoundOpening[];
}

export interface Source {
  /** CLI name, used with `--source`. */
  readonly name: string;
  /** What the source needs to run (env var / flag), shown when it is skipped. */
  readonly requirement?: string;
  isEnabled(): boolean;
  discover(city: City): Promise<CompanyInput[]>;
  /** Companies outside your cities that hire in your country or remotely from anywhere (Field.targeting.outsideCities). */
  discoverOutside?(home: Home): Promise<CompanyInput[]>;
}
