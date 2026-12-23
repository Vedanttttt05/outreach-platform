import { createReadStream, existsSync } from 'node:fs';
import { parse } from 'csv-parse';
import { MCA_MAX_COMPANY_AGE_YEARS } from '../config/keywords.js';
import type { City } from '../db/client.js';
import { matchesCompanyName } from '../services/activeProfile.js';
import { findCityInText } from '../utils/cityMatch.js';
import { UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('mca');

/**
 * data.gov.in "Company Master Data" exports exist in several header styles
 * (COMPANY_NAME / CompanyName / Company Name...). Headers are compared lowercase with
 * punctuation removed; for each field the first alias found wins.
 */
const FIELD_ALIASES = {
  name: ['companyname', 'name'],
  status: ['companystatus', 'status'],
  registeredOn: [
    'dateofregistration',
    'companyregistrationdatedate',
    'companyregistrationdate',
    'registrationdate',
    'dateofincorporation',
    'incorporationdate',
  ],
  address: ['registeredofficeaddress', 'registeredaddress', 'address'],
  activity: [
    'principalbusinessactivityaspercin',
    'principalbusinessactivity',
    'companyindustrialclassification',
    'activitydescription',
  ],
} as const;

export type McaField = keyof typeof FIELD_ALIASES;
export type McaRecord = Partial<Record<McaField, string>>;

const REQUIRED_FIELDS: readonly McaField[] = ['name', 'status', 'registeredOn', 'address'];

const headerKey = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Maps raw CSV headers to McaField names (false = ignore column). Throws if required fields are missing. */
export function mapMcaHeaders(headers: readonly string[]): Array<McaField | false> {
  const keys = headers.map(headerKey);
  const columns: Array<McaField | false> = headers.map(() => false);
  for (const field of Object.keys(FIELD_ALIASES) as McaField[]) {
    for (const alias of FIELD_ALIASES[field]) {
      const index = keys.findIndex((key, i) => key === alias && columns[i] === false);
      if (index !== -1) {
        columns[index] = field;
        break;
      }
    }
  }
  const missing = REQUIRED_FIELDS.filter((field) => !columns.includes(field));
  if (missing.length > 0) {
    throw new UserError(
      `This doesn't look like an MCA company master CSV: no column for ${missing.join(', ')}.\n` +
        `Headers found: ${headers.join(', ')}`,
    );
  }
  return columns;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function utcDate(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCDate() === day ? date : null; // rejects 31-02 etc.
}

const fullYear = (y: number) => (y >= 100 ? y : y < 70 ? 2000 + y : 1900 + y);

/**
 * Parses registry dates: "2019-05-14", "2019-05-14T00:00:00", "14-05-2019", "14/05/2019",
 * "14-May-2019". Numeric dates are day-first (Indian convention) unless that's impossible.
 */
export function parseRegistrationDate(value: string | undefined): Date | null {
  const v = value?.trim();
  if (!v) return null;

  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/);
  if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));

  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[ T].*)?$/);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), fullYear(Number(m[3]))];
    return b > 12 && a <= 12 ? utcDate(y, a, b) : utcDate(y, b, a);
  }

  m = v.match(/^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ](\d{2}|\d{4})$/i);
  if (m) {
    const month = MONTHS[m[2]!.toLowerCase()];
    return month ? utcDate(fullYear(Number(m[3])), month, Number(m[1])) : null;
  }
  return null;
}

const ACTIVE_STATUS = /^(?:active|actv)$/i;

export type McaEvaluation<C> =
  | { city: C; company: CompanyInput }
  | { skipped: 'inactive' | 'name' | 'date' | 'too old' | 'city' };

/** Applies the import filters to one CSV row. Pure, so it can be unit-tested without files. */
export function evaluateMcaRecord<C extends { name: string }>(
  record: McaRecord,
  cities: readonly C[],
  registeredAfter: Date,
): McaEvaluation<C> {
  if (!ACTIVE_STATUS.test(record.status?.trim() ?? '')) return { skipped: 'inactive' };
  const name = record.name?.trim();
  if (!name || !matchesCompanyName(name)) return { skipped: 'name' };
  const registeredOn = parseRegistrationDate(record.registeredOn);
  if (!registeredOn) return { skipped: 'date' };
  if (registeredOn < registeredAfter) return { skipped: 'too old' };
  const address = record.address?.trim() ?? '';
  const city = findCityInText(address, cities);
  if (!city) return { skipped: 'city' };

  const activity = record.activity?.trim();
  return {
    city,
    company: {
      name,
      source: 'MCA',
      address,
      // Newer exports hold a numeric NIC code here, which is meaningless as a description.
      description: activity && !/^\d+$/.test(activity) ? activity : null,
    },
  };
}

/**
 * Imports companies from a data.gov.in "Company Master Data" CSV (downloaded manually).
 * The file is parsed once and bucketed by city on the first discover() call.
 */
export class McaSource implements Source {
  readonly name = 'mca';
  readonly requirement = '--file <company-master.csv>';
  private loading?: Promise<Map<number, CompanyInput[]>>;

  constructor(
    private readonly filePath: string | undefined,
    private readonly cities: readonly City[],
  ) {}

  isEnabled(): boolean {
    return Boolean(this.filePath);
  }

  async discover(city: City): Promise<CompanyInput[]> {
    this.loading ??= this.load(this.filePath!);
    return (await this.loading).get(city.id) ?? [];
  }

  private async load(filePath: string): Promise<Map<number, CompanyInput[]>> {
    if (!existsSync(filePath)) throw new UserError(`MCA file not found: ${filePath}`);

    const registeredAfter = new Date();
    registeredAfter.setUTCFullYear(registeredAfter.getUTCFullYear() - MCA_MAX_COMPANY_AGE_YEARS);

    const parser = parse({
      columns: (headers: string[]) => mapMcaHeaders(headers),
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
    });
    createReadStream(filePath)
      .on('error', (error) => parser.destroy(error))
      .pipe(parser);

    const byCity = new Map<number, CompanyInput[]>();
    const counts = { rows: 0, kept: 0, inactive: 0, name: 0, date: 0, 'too old': 0, city: 0 };
    for await (const record of parser as AsyncIterable<McaRecord>) {
      counts.rows++;
      if (counts.rows % 100_000 === 0) log.info(`Scanned ${counts.rows} rows...`);
      const result = evaluateMcaRecord(record, this.cities, registeredAfter);
      if ('skipped' in result) {
        counts[result.skipped]++;
        continue;
      }
      counts.kept++;
      const bucket = byCity.get(result.city.id) ?? [];
      bucket.push(result.company);
      byCity.set(result.city.id, bucket);
    }

    log.info(
      { file: filePath, ...counts },
      `MCA: kept ${counts.kept} of ${counts.rows} rows (active, keyword name, registered in the last ${MCA_MAX_COMPANY_AGE_YEARS} years, in a saved city)`,
    );
    return byCity;
  }
}
