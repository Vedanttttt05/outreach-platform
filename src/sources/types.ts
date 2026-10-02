import type { City, CompanySource } from '../db/client.js';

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
}

export interface Source {
  /** CLI name, used with `--source`. */
  readonly name: string;
  /** What the source needs to run (env var / flag), shown when it is skipped. */
  readonly requirement?: string;
  isEnabled(): boolean;
  discover(city: City): Promise<CompanyInput[]>;
}
