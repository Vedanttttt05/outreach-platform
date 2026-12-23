import { DuckDBInstance, listValue, type DuckDBConnection } from '@duckdb/node-api';
import { OVERTURE_MIN_CONFIDENCE } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { activeField, isNonCompanyName, matchesCompanyName } from '../services/activeProfile.js';
import { searchArea } from '../utils/geo.js';
import { errorMessage } from '../utils/errors.js';
import { fetchWithTimeout, HttpError } from '../utils/http.js';
import { onShutdown } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { normalizeWebsite } from '../utils/normalize.js';
import { withRetry } from '../utils/retry.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('overture');

/**
 * Overture Maps publishes open places data (Meta, Microsoft, AWS, TomTom...) as GeoParquet in a
 * public S3 bucket. DuckDB reads only the row groups whose bounding boxes overlap the city, so a
 * city query transfers a few MB and needs no API key.
 */
const BUCKET = 'overturemaps-us-west-2';
const RELEASES_URL = `https://${BUCKET}.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`;
/** Release names come from the bucket listing; validated before being put in a SQL string. */
const RELEASE_NAME = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export interface OverturePlace {
  name: string | null;
  category: string | null;
  basicCategory: string | null;
  websites: string[];
  emails: string[];
  phones: string[];
  street: string | null;
  locality: string | null;
  postcode: string | null;
  lat: number | null;
  lng: number | null;
}

export type OvertureEvaluation = { company: CompanyInput } | { skipped: 'no latin name' | 'not a company' | 'category' };

/** Keeps places in the field's categories, plus keyword-named offices; drops shops, schools and the like. */
export function evaluateOverturePlace(place: OverturePlace): OvertureEvaluation {
  const name = place.name?.trim();
  if (!name || !/[a-z]/i.test(name)) return { skipped: 'no latin name' };
  if (isNonCompanyName(name)) return { skipped: 'not a company' };

  const { categories, officeCategories, categoryPattern } = activeField().overture;
  const inCategory =
    place.category !== null &&
    (categories.includes(place.category) || (categoryPattern !== undefined && new RegExp(categoryPattern).test(place.category)));
  const keywordOffice =
    matchesCompanyName(name) &&
    (place.basicCategory === null || officeCategories.includes(place.basicCategory));
  if (!inCategory && !keywordOffice) return { skipped: 'category' };

  return {
    company: {
      name,
      source: 'OVERTURE',
      // Listings often put a Facebook/Instagram page first; prefer the company's own site.
      website: place.websites.find((url) => normalizeWebsite(url)) ?? null,
      emails: place.emails,
      phone: place.phones.join('; ') || null,
      address: [place.street, place.locality, place.postcode].filter(Boolean).join(', ') || null,
      lat: place.lat,
      lng: place.lng,
      locality: place.locality,
    },
  };
}

/** Name prefilter for SQL: a superset of the keyword rule ("... pvt" also as "... private"). */
function namePrefilterRegex(): string {
  const terms = activeField().nameKeywords.flatMap((k) => (k.endsWith(' pvt') ? [k, k.replace(/ pvt$/, ' private')] : [k]));
  return terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
}

/** Newest release folder in the bucket, e.g. "2026-09-23.1". */
export async function latestOvertureRelease(): Promise<string> {
  const xml = await withRetry(async () => {
    const res = await fetchWithTimeout(RELEASES_URL, { timeoutMs: 30_000 });
    if (!res.ok) throw new HttpError(res.status, RELEASES_URL);
    return res.text();
  });
  const releases = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]!).sort();
  const latest = releases.filter((r) => RELEASE_NAME.test(r)).at(-1);
  if (!latest) throw new Error('No Overture releases found in the public bucket');
  return latest;
}

/** DuckDB reports S3/HTTP failures as "IO Error: ..." (DNS blips, resets, timeouts, throttling). */
export function isTransientDuckDbError(error: unknown): boolean {
  return /IO Error|Could not resolve|Connection|timed out|timeout|HTTP (?:429|5\d\d)/i.test(errorMessage(error));
}

let connection: Promise<DuckDBConnection> | undefined;

function getConnection(): Promise<DuckDBConnection> {
  connection ??= (async () => {
    const instance = await DuckDBInstance.create(':memory:');
    const conn = await instance.connect();
    // httpfs is downloaded once from DuckDB's extension repository, then cached.
    await conn.run(`INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';`);
    onShutdown(() => {
      conn.closeSync();
      instance.closeSync();
    });
    return conn;
  })();
  return connection;
}

const placesQuery = (release: string) => `
  SELECT
    names."primary"         AS name,
    taxonomy."primary"      AS category,
    basic_category          AS "basicCategory",
    coalesce(websites, [])  AS websites,
    coalesce(emails, [])    AS emails,
    coalesce(phones, [])    AS phones,
    addresses[1].freeform   AS street,
    addresses[1].locality   AS locality,
    addresses[1].postcode   AS postcode,
    bbox.ymin               AS lat,
    bbox.xmin               AS lng
  FROM read_parquet('s3://${BUCKET}/release/${release}/theme=places/type=place/*')
  WHERE bbox.xmin BETWEEN $1 AND $2
    AND bbox.ymin BETWEEN $3 AND $4
    AND confidence >= $5
    AND (operating_status IS NULL OR operating_status = 'open')
    AND (list_contains($6, taxonomy."primary") OR regexp_matches(names."primary", $7, 'i')
      OR regexp_matches(taxonomy."primary", $8))`;

export class OvertureSource implements Source {
  readonly name = 'overture';
  private release?: Promise<string>;

  isEnabled(): boolean {
    return true;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    this.release ??= latestOvertureRelease();
    const release = await this.release;
    const area = searchArea(city);
    const conn = await getConnection();

    const started = Date.now();
    const reader = await withRetry(
      () =>
        conn.runAndReadAll(placesQuery(release), [
          area.west,
          area.east,
          area.south,
          area.north,
          OVERTURE_MIN_CONFIDENCE,
          listValue([...activeField().overture.categories]),
          namePrefilterRegex(),
          // No pattern: one that matches nothing.
          activeField().overture.categoryPattern ?? '^$',
        ]),
      {
        baseDelayMs: 5_000,
        shouldRetry: isTransientDuckDbError,
        onRetry: (error, attempt, delayMs) =>
          log.warn({ attempt, delayMs, reason: errorMessage(error) }, 'Network problem reading Overture data, retrying'),
      },
    );
    const places = reader.getRowObjectsJS() as unknown as OverturePlace[];

    const companies: CompanyInput[] = [];
    const skipped: Record<string, number> = {};
    for (const place of places) {
      const result = evaluateOverturePlace(place);
      if ('company' in result) companies.push(result.company);
      else skipped[result.skipped] = (skipped[result.skipped] ?? 0) + 1;
    }

    log.info(
      { city: city.name, release, places: places.length, kept: companies.length, skipped, ms: Date.now() - started },
      `Overture: ${companies.length}/${places.length} places look like ${activeField().companies}`,
    );
    return companies;
  }
}
