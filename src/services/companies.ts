import { hostMatches } from '../config/domains.js';
import { EXCLUDED_COMPANY_DOMAINS, isExcludedCompanyName } from '../config/keywords.js';
import { Prisma, prisma, type Company, type CompanySource } from '../db/client.js';
import type { CompanyInput } from '../sources/types.js';
import { cityForLocality } from './cityMembership.js';
import {
  cleanCompanyName,
  cleanPhones,
  cleanText,
  githubOrgFromUrl,
  normalizeCompanyName,
  normalizeWebsite,
  parseEmailList,
} from '../utils/normalize.js';

/** A CompanyInput after cleaning, shaped like the Company columns it fills. */
export interface PreparedCompany {
  name: string;
  normalizedName: string;
  source: CompanySource;
  website: string | null;
  domain: string | null;
  description: string | null;
  address: string | null;
  locality: string | null;
  phone: string | null;
  githubOrg: string | null;
  techStack: string[];
  discoveredEmails: string[];
  lat: number | null;
  lng: number | null;
}

function uniqueCaseInsensitive(values: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) seen.set(trimmed.toLowerCase(), trimmed);
  }
  return [...seen.values()];
}

/**
 * Cleans and normalizes raw source data. Returns null when there's no usable name or it's an
 * excluded large company (by website domain, or by name when there's no website).
 */
export function prepareCompany(input: CompanyInput): PreparedCompany | null {
  const name = cleanCompanyName(input.name);
  const normalizedName = normalizeCompanyName(name);
  if (normalizedName.length < 2) return null;

  const website = normalizeWebsite(input.website);
  if (website?.domain ? hostMatches(website.domain, EXCLUDED_COMPANY_DOMAINS) : isExcludedCompanyName(normalizedName)) {
    return null;
  }
  return {
    name,
    normalizedName,
    source: input.source,
    website: website?.url ?? null,
    domain: website?.domain ?? null,
    description: cleanText(input.description),
    address: cleanText(input.address),
    locality: cleanText(input.locality),
    phone: cleanPhones(input.phone),
    githubOrg: cleanText(input.githubOrg) ?? githubOrgFromUrl(website?.url),
    techStack: uniqueCaseInsensitive(input.techStack ?? []),
    discoveredEmails: parseEmailList(...(input.emails ?? [])),
    lat: Number.isFinite(input.lat) ? input.lat! : null,
    lng: Number.isFinite(input.lng) ? input.lng! : null,
  };
}

type MergeableFields = Pick<
  Company,
  | 'website'
  | 'domain'
  | 'description'
  | 'address'
  | 'locality'
  | 'phone'
  | 'githubOrg'
  | 'techStack'
  | 'discoveredEmails'
  | 'cityId'
  | 'lat'
  | 'lng'
>;

const FILLABLE_FIELDS = ['website', 'domain', 'description', 'address', 'locality', 'phone', 'githubOrg'] as const;

/**
 * Changes needed to merge `incoming` into `existing`: empty fields are filled, list fields are
 * unioned, and values that are already set are never overwritten.
 */
export function buildMergePatch(
  existing: MergeableFields,
  incoming: PreparedCompany,
  cityId: number | null,
): Partial<MergeableFields> {
  const patch: Partial<MergeableFields> = {};
  for (const field of FILLABLE_FIELDS) {
    if (!existing[field] && incoming[field]) patch[field] = incoming[field];
  }
  if (existing.cityId === null && cityId !== null) patch.cityId = cityId;
  if ((existing.lat === null || existing.lng === null) && incoming.lat !== null && incoming.lng !== null) {
    patch.lat = incoming.lat;
    patch.lng = incoming.lng;
  }

  const techStack = uniqueCaseInsensitive([...existing.techStack, ...incoming.techStack]);
  if (techStack.length > existing.techStack.length) patch.techStack = techStack;
  const emails = [...new Set([...existing.discoveredEmails, ...incoming.discoveredEmails])];
  if (emails.length > existing.discoveredEmails.length) patch.discoveredEmails = emails;
  return patch;
}

export type UpsertOutcome = 'created' | 'merged' | 'unchanged' | 'skipped';

/** Dedup order from the spec: same normalized name in the same city, then same domain anywhere. */
async function findExisting(company: PreparedCompany, cityId: number | null): Promise<Company | null> {
  const byName = await prisma.company.findFirst({ where: { normalizedName: company.normalizedName, cityId } });
  if (byName) return byName;
  return company.domain ? prisma.company.findUnique({ where: { domain: company.domain } }) : null;
}

async function mergeInto(existing: Company, company: PreparedCompany, cityId: number | null): Promise<UpsertOutcome> {
  const patch = buildMergePatch(existing, company, cityId);

  // Respect unique constraints: never take another company's domain or (name, city) slot.
  if (patch.domain) {
    const owner = await prisma.company.findUnique({ where: { domain: patch.domain }, select: { id: true } });
    if (owner && owner.id !== existing.id) delete patch.domain;
  }
  if (typeof patch.cityId === 'number') {
    const clash = await prisma.company.findFirst({
      where: { normalizedName: existing.normalizedName, cityId: patch.cityId },
      select: { id: true },
    });
    if (clash) delete patch.cityId;
  }

  if (Object.keys(patch).length === 0) return 'unchanged';
  await prisma.company.update({ where: { id: existing.id }, data: patch });
  return 'merged';
}

/**
 * Moves companies whose locality names a different saved city to that city. Fixes placements made
 * before that city was saved (or from listings with misplaced map pins). Returns how many moved.
 */
export async function reassignByLocality(): Promise<number> {
  const cities = await prisma.city.findMany({ select: { id: true, name: true } });
  const companies = await prisma.company.findMany({
    where: { locality: { not: null } },
    select: { id: true, locality: true, cityId: true, normalizedName: true },
  });
  const cache = new Map<string, number | null>();
  let moved = 0;
  for (const company of companies) {
    const key = company.locality!;
    if (!cache.has(key)) cache.set(key, cityForLocality(key, null, cities)?.id ?? null);
    const targetId = cache.get(key);
    if (!targetId || targetId === company.cityId) continue;
    const clash = await prisma.company.findFirst({
      where: { normalizedName: company.normalizedName, cityId: targetId },
      select: { id: true },
    });
    if (clash) continue;
    await prisma.company.update({ where: { id: company.id }, data: { cityId: targetId } });
    moved++;
  }
  return moved;
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Inserts a discovered company, or merges it into the matching existing one. */
export async function upsertCompany(input: CompanyInput, cityId: number | null): Promise<UpsertOutcome> {
  const company = prepareCompany(input);
  if (!company) return 'skipped';

  const existing = await findExisting(company, cityId);
  if (existing) return mergeInto(existing, company, cityId);

  try {
    await prisma.company.create({ data: { ...company, cityId } });
    return 'created';
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Another writer created the same company between lookup and insert: merge instead.
    const winner = await findExisting(company, cityId);
    if (!winner) throw error;
    return mergeInto(winner, company, cityId);
  }
}
