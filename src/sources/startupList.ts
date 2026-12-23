import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parse } from 'csv-parse';
import type { City } from '../db/client.js';
import { findCityInText, type NamedCity } from '../utils/cityMatch.js';
import { UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('startup-list');

/**
 * Headers are compared lowercase without punctuation ("Company Website" -> "companywebsite"). For each
 * field the first alias found wins, except industry: every industry-like column is read.
 */
const FIELD_ALIASES = {
  name: ['companyname', 'startupname', 'name', 'company', 'startup', 'brandname', 'brand', 'organisation', 'organization', 'legalname'],
  website: ['companywebsite', 'website', 'websiteurl', 'url', 'homepage', 'homepageurl', 'domain', 'web', 'site'],
  city: ['city', 'cityname', 'location', 'hq', 'headquarters', 'headquarter', 'basedin', 'town', 'district'],
  state: ['state', 'statename'],
  address: ['address', 'registeredaddress', 'officeaddress'],
  description: ['description', 'oneliner', 'shortdescription', 'about', 'tagline', 'summary'],
  industry: [
    'focusindustry', 'industry', 'industries', 'focussector', 'sector', 'sectors', 'category', 'categories',
    'vertical', 'servicesprovided', 'services', 'tags',
  ],
  email: ['email', 'emails', 'contactemail', 'emailid', 'emailaddress'],
} as const;

export type ListField = keyof typeof FIELD_ALIASES;
export type ListRecord = Partial<Record<ListField, string>>;

/** With an industry column, rows must name a tech field: software, AI, SaaS, fintech, an app... */
const TECH_INDUSTRY =
  /\b(?:ai|artificial intelligence|machine learning|ml|nlp|computer vision|software|saas|it|information technology|internet|technology|tech|apps?|platform|analytics|big data|data|cloud|cyber ?security|security|fintech|finance technology|financial technology|edtech|education technology|healthtech|health ?tech|iot|internet of things|e-?commerce|marketplace|robotics|drones?|ar|vr|ar ?vr|blockchain|enterprise|gaming|games|automation|devops|apis?|digital)\b/i;

const headerKey = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Maps raw CSV headers to fields (null = ignore column). Throws without a name and a city or address column. */
export function mapListHeaders(headers: readonly string[]): Array<ListField | null> {
  const keys = headers.map(headerKey);
  const columns: Array<ListField | null> = headers.map(() => null);
  for (const [field, aliases] of Object.entries(FIELD_ALIASES) as Array<[ListField, readonly string[]]>) {
    const matching = aliases.flatMap((alias) => keys.flatMap((key, i) => (key === alias && columns[i] === null ? [i] : [])));
    for (const index of field === 'industry' ? matching : matching.slice(0, 1)) columns[index] = field;
  }
  if (!columns.includes('name') || !(columns.includes('city') || columns.includes('address'))) {
    throw new UserError(`This list needs a company name column and a city (or address) column.\nHeaders found: ${headers.join(', ')}`);
  }
  return columns;
}

export type ListEvaluation<C> = { city: C; company: CompanyInput } | { skipped: 'name' | 'industry' | 'city' };

/** Applies the import filters to one row. Pure, so it can be unit-tested without files. */
export function evaluateListRecord<C extends NamedCity>(
  record: ListRecord,
  cities: readonly C[],
  { hasIndustry, product }: { hasIndustry: boolean; product: boolean },
): ListEvaluation<C> {
  const name = record.name?.trim();
  if (!name) return { skipped: 'name' };
  const industry = record.industry?.trim() ?? '';
  if (hasIndustry && !TECH_INDUSTRY.test(industry)) return { skipped: 'industry' };
  const city = findCityInText([record.city, record.address, record.state].filter(Boolean).join(', '), cities);
  if (!city) return { skipped: 'city' };
  return {
    city,
    company: {
      name,
      source: 'CSV',
      website: record.website || null,
      description: [record.description, industry].filter(Boolean).join('. ') || null,
      address: record.address || null,
      emails: record.email ? [record.email] : [],
      locality: city.name,
      productCompany: product,
    },
  };
}

/** The file's text: UTF-8 (with or without a BOM), else Windows-1252 (Excel's "CSV" on Windows). */
async function readText(filePath: string): Promise<string> {
  const data = await readFile(filePath);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

/**
 * Startups from a list you download as CSV: the DPIIT list of recognised startups (Startup India, e.g. from
 * dataful.in), an accelerator's portfolio, or any list with a name, website and city column. Rows are matched
 * to your saved cities by their city or address; a list with an industry or sector column keeps only tech
 * startups. The file is parsed once and bucketed by city on the first discover() call.
 */
export class StartupListSource implements Source {
  readonly name = 'list';
  readonly requirement = '--file <startups.csv>';
  private loading?: Promise<Map<number, CompanyInput[]>>;

  constructor(
    private readonly filePath: string | undefined,
    private readonly cities: ReadonlyArray<Pick<City, 'id' | 'name'>>,
    /** Every company on the list builds its own product (an accelerator's portfolio, say). */
    private readonly product = false,
  ) {}

  isEnabled(): boolean {
    return Boolean(this.filePath);
  }

  async discover(city: Pick<City, 'id'>): Promise<CompanyInput[]> {
    this.loading ??= this.load(this.filePath!);
    return (await this.loading).get(city.id) ?? [];
  }

  private async load(filePath: string): Promise<Map<number, CompanyInput[]>> {
    if (!existsSync(filePath)) throw new UserError(`List not found: ${filePath}`);
    const rows = parse(await readText(filePath), { trim: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true });

    let columns: Array<ListField | null> | null = null;
    let hasIndustry = false;
    const byCity = new Map<number, CompanyInput[]>();
    const counts = { rows: 0, kept: 0, name: 0, industry: 0, city: 0 };
    for await (const row of rows as AsyncIterable<string[]>) {
      if (!columns) {
        columns = mapListHeaders(row);
        hasIndustry = columns.includes('industry');
        continue;
      }
      if (row.every((cell) => cell === '')) continue;
      counts.rows++;
      const record: ListRecord = {};
      for (const [i, field] of columns.entries()) {
        const cell = row[i];
        if (field && cell) record[field] = record[field] ? `${record[field]}, ${cell}` : cell;
      }
      const result = evaluateListRecord(record, this.cities, { hasIndustry, product: this.product });
      if ('skipped' in result) {
        counts[result.skipped]++;
        continue;
      }
      counts.kept++;
      byCity.set(result.city.id, [...(byCity.get(result.city.id) ?? []), result.company]);
    }
    if (!columns) throw new UserError(`The list is empty: ${filePath}`);

    log.info(
      { file: filePath, ...counts },
      `List: kept ${counts.kept} of ${counts.rows} rows (in a saved city${hasIndustry ? ', tech industries' : ''})`,
    );
    return byCity;
  }
}
