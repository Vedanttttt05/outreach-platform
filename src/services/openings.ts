import { Prisma } from '../generated/prisma/client.js';
import { activeField } from './activeProfile.js';

// Openings for you (Field.targeting.openings: backend, full-stack and intern roles, for software), wherever a
// company posts them. They're stored with the company, count toward its score and are shown with a link to apply.

/** Where an opening was found; each source replaces only its own. */
export type OpeningSource = 'yc' | 'hn' | 'site' | 'board';

export interface FoundOpening {
  title: string;
  /** Where to apply. */
  url: string | null;
  location: string | null;
  source: OpeningSource;
}

/** Kept per company: enough to show, however long its board is. */
const MAX_OPENINGS = 12;

/**
 * Whether a job is one for you, going by its title (and the team it's listed under): the kind of work, not
 * too senior, not another department's internship.
 */
export function isWantedOpening(title: string, { department = '', years = null }: { department?: string; years?: number | null } = {}): boolean {
  const rules = activeField().targeting?.openings;
  if (!rules || rules.tooSenior.test(title) || (years !== null && years > rules.maxYears)) return false;
  const isRole = (text: string) => rules.roles.some((role) => role.pattern.test(text));
  if (isRole(title) || (rules.plainTitle.test(title) && isRole(department))) return true;
  return rules.internship.test(title) && !rules.otherWork.test(`${title} ${department}`);
}

/** The jobs for you that a careers page names in its text ("Backend Developer"), once each. */
export function openingsInText(text: string): string[] {
  const pattern = activeField().targeting?.openings.inText;
  if (!pattern) return [];
  const found = new Map<string, string>();
  for (const [match] of text.matchAll(new RegExp(pattern.source, 'gi'))) {
    const title = match.replace(/\s+/g, ' ');
    // "Backend Developer" and "back-end developers" are one job.
    const key = title.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
    if (!found.has(key)) found.set(key, title);
  }
  return [...found.values()].slice(0, MAX_OPENINGS);
}

/** A stored Company.openings (anything malformed is dropped). */
export function parseStoredOpenings(value: unknown): FoundOpening[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is FoundOpening => typeof item === 'object' && item !== null && typeof item.title === 'string' && typeof item.source === 'string',
  );
}

/** Company.openings for these: null without any, so "has openings" is one check in the database. */
export const openingsColumn = (openings: readonly FoundOpening[]) =>
  openings.length > 0 ? (openings as unknown as Prisma.InputJsonValue) : Prisma.DbNull;

/** Hiring now: a source said so, or it has an opening for you. */
export const isHiringNow = (company: { hiring?: boolean | null; openings?: unknown }): boolean =>
  company.hiring === true || parseStoredOpenings(company.openings).length > 0;

/** isHiringNow for companies in the database. Fields that don't look for openings only have what a source said. */
export const hiringWhere = (): Prisma.CompanyWhereInput =>
  activeField().targeting ? { OR: [{ hiring: true }, { openings: { not: Prisma.DbNull } }] } : { hiring: true };

/** The stored openings with this source's replaced by what it lists now. */
export const withOpenings = (stored: unknown, source: OpeningSource, found: readonly FoundOpening[]): FoundOpening[] =>
  [...parseStoredOpenings(stored).filter((opening) => opening.source !== source), ...found].slice(0, MAX_OPENINGS);
