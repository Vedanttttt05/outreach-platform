import { isExcludedCompanyName } from '../config/keywords.js';
import { Prisma, prisma, type Company, type CompanySource } from '../db/client.js';
import type { CompanyInput } from '../sources/types.js';
import { isBigCompany } from './activeProfile.js';
import { cityForLocality } from './cityMembership.js';
import { openingsColumn, parseStoredOpenings, withOpenings, type FoundOpening } from './openings.js';
import {
  cleanCompanyName,
  cleanPhones,
  cleanText,
  githubOrgFromUrl,
  normalizeCompanyName,
  normalizeWebsite,
  parseEmailList,
} from '../utils/normalize.js';
import { runPool } from '../utils/pool.js';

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
  productCompany: boolean;
  jobsUrl: string | null;
  hiring: boolean | null;
  /** Undefined when the source didn't look for any. */
  openings?: FoundOpening[];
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
  if (website?.domain ? isBigCompany(website.domain) : isExcludedCompanyName(normalizedName)) {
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
    productCompany: input.productCompany ?? false,
    jobsUrl: /^https?:\/\//i.test(input.jobsUrl ?? '') ? input.jobsUrl!.trim() : null,
    hiring: input.hiring ?? null,
    openings: input.openings && [...input.openings],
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
  | 'productCompany'
  | 'jobsUrl'
  | 'hiring'
> & {
  /** Company.openings: openings of every source. */
  openings?: unknown;
};

/** The columns these fields go in. */
const toColumns = <T extends { openings?: unknown }>({ openings, ...fields }: T) => ({
  ...fields,
  ...(openings === undefined ? {} : { openings: openingsColumn(parseStoredOpenings(openings)) }),
});

/** Where a source's openings come from: a merge replaces the ones it found before. */
const OPENING_SOURCE: Partial<Record<CompanySource, FoundOpening['source']>> = { YC: 'yc', HN: 'hn' };

const FILLABLE_FIELDS = ['website', 'domain', 'description', 'address', 'locality', 'phone', 'githubOrg', 'jobsUrl'] as const;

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
  // Once a source says it builds a product, it stays a product company; hiring follows the latest list.
  if (incoming.productCompany && !existing.productCompany) patch.productCompany = true;
  if (incoming.hiring !== null && incoming.hiring !== existing.hiring) patch.hiring = incoming.hiring;
  if (incoming.openings) {
    const stored = parseStoredOpenings(existing.openings);
    const openings = withOpenings(stored, OPENING_SOURCE[incoming.source] ?? 'site', incoming.openings);
    const key = (list: readonly FoundOpening[]) => JSON.stringify(list.map((o) => [o.title, o.url, o.location, o.source]));
    if (key(openings) !== key(stored)) patch.openings = openings;
  }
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
  await prisma.company.update({ where: { id: existing.id }, data: toColumns(patch) });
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

// ─── Batches (discovery) ────────────────────────────────────────────────────

export interface UpsertCounts {
  created: number;
  merged: number;
  unchanged: number;
  skipped: number;
}

/** A stored company as the batch planner needs it. */
export type StoredCompany = MergeableFields & { id: number; normalizedName: string };

interface Target {
  /** Database id; undefined for a company first seen in this batch. */
  id?: number;
  normalizedName: string;
  /** Current values: the stored row (or the new company) with this batch's merges applied. */
  state: MergeableFields;
  /** Stored rows: the fields to update. */
  patch: Partial<MergeableFields>;
  /** New companies: the row to insert (the same object as `state`). */
  create?: PreparedCompany & { cityId: number | null };
}

export interface UpsertPlan {
  creates: Array<PreparedCompany & { cityId: number | null }>;
  updates: Array<{ id: number; patch: Partial<MergeableFields> }>;
  counts: UpsertCounts;
}

/**
 * What upsertCompany would do for each company in turn, worked out in memory: `stored` holds every
 * row they could match (same name in `cityId`, or same domain anywhere), `takenNames` the names
 * already used in `cityId` by other rows. Companies earlier in the batch are matched like stored ones.
 */
export function planUpserts(
  companies: readonly PreparedCompany[],
  stored: readonly StoredCompany[],
  takenNames: ReadonlySet<string>,
  cityId: number | null,
): UpsertPlan {
  const counts: UpsertCounts = { created: 0, merged: 0, unchanged: 0, skipped: 0 };
  const byName = new Map<string, Target>();
  const byDomain = new Map<string, Target>();
  const targets: Target[] = [];
  for (const row of stored) {
    const target: Target = { id: row.id, normalizedName: row.normalizedName, state: { ...row }, patch: {} };
    targets.push(target);
    if (row.cityId === cityId && !byName.has(row.normalizedName)) byName.set(row.normalizedName, target);
    if (row.domain && !byDomain.has(row.domain)) byDomain.set(row.domain, target);
  }

  for (const company of companies) {
    const target = byName.get(company.normalizedName) ?? (company.domain ? byDomain.get(company.domain) : undefined);
    if (!target) {
      const create = { ...company, cityId };
      const created: Target = { normalizedName: company.normalizedName, state: create, patch: {}, create };
      targets.push(created);
      byName.set(company.normalizedName, created);
      if (company.domain) byDomain.set(company.domain, created);
      counts.created++;
      continue;
    }

    const patch = buildMergePatch(target.state, company, cityId);
    // Respect unique constraints: never take another company's domain or (name, city) slot.
    if (patch.domain) {
      const owner = byDomain.get(patch.domain);
      if (owner && owner !== target) delete patch.domain;
    }
    if (typeof patch.cityId === 'number') {
      const holder = byName.get(target.normalizedName);
      if ((holder && holder !== target) || (!holder && takenNames.has(target.normalizedName))) delete patch.cityId;
    }
    if (Object.keys(patch).length === 0) {
      counts.unchanged++;
      continue;
    }
    Object.assign(target.state, patch);
    if (!target.create) Object.assign(target.patch, patch);
    if (patch.domain) byDomain.set(patch.domain, target);
    if (typeof patch.cityId === 'number') byName.set(target.normalizedName, target);
    counts.merged++;
  }

  return {
    creates: targets.flatMap((target) => (target.create ? [target.create] : [])),
    updates: targets.flatMap((target) => (target.id !== undefined && Object.keys(target.patch).length > 0 ? [{ id: target.id, patch: target.patch }] : [])),
    counts,
  };
}

const CHUNK = 1_000;
const chunked = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));

const STORED_SELECT = {
  id: true,
  normalizedName: true,
  website: true,
  domain: true,
  description: true,
  address: true,
  locality: true,
  phone: true,
  githubOrg: true,
  techStack: true,
  discoveredEmails: true,
  cityId: true,
  lat: true,
  lng: true,
  productCompany: true,
  jobsUrl: true,
  hiring: true,
  openings: true,
} satisfies Prisma.CompanySelect;

/**
 * Inserts or merges many discovered companies with a handful of queries instead of several per
 * company (the database is a network hop away): the same rules as upsertCompany, applied in order.
 */
export async function upsertCompanies(inputs: readonly CompanyInput[], cityId: number | null): Promise<UpsertCounts> {
  const prepared = inputs.map(prepareCompany);
  const companies = prepared.filter((company): company is PreparedCompany => company !== null);
  const skipped = prepared.length - companies.length;
  if (companies.length === 0) return { created: 0, merged: 0, unchanged: 0, skipped };

  const names = [...new Set(companies.map((c) => c.normalizedName))];
  const domains = [...new Set(companies.flatMap((c) => (c.domain ? [c.domain] : [])))];
  const rows = new Map<number, StoredCompany>();
  for (const part of chunked(names)) {
    for (const row of await prisma.company.findMany({ where: { cityId, normalizedName: { in: part } }, select: STORED_SELECT })) rows.set(row.id, row);
  }
  for (const part of chunked(domains)) {
    for (const row of await prisma.company.findMany({ where: { domain: { in: part } }, select: STORED_SELECT })) rows.set(row.id, row);
  }
  // Rows matched by domain that have no city yet would move into this one: is their name free there?
  const homeless = [...new Set([...rows.values()].filter((row) => row.cityId === null).map((row) => row.normalizedName))];
  const takenNames = new Set<string>();
  if (cityId !== null) {
    for (const part of chunked(homeless)) {
      const taken = await prisma.company.findMany({ where: { cityId, normalizedName: { in: part } }, select: { normalizedName: true } });
      for (const row of taken) takenNames.add(row.normalizedName);
    }
  }

  const plan = planUpserts(companies, [...rows.values()], takenNames, cityId);
  const counts = { ...plan.counts, skipped: plan.counts.skipped + skipped };
  for (const part of chunked(plan.creates)) {
    const { count } = await prisma.company.createMany({ data: part.map(toColumns), skipDuplicates: true });
    // Rows another writer inserted meanwhile were skipped: they exist, so they count as unchanged.
    counts.created -= part.length - count;
    counts.unchanged += part.length - count;
  }
  await runPool(plan.updates, 8, async ({ id, patch }) => {
    try {
      await prisma.company.update({ where: { id }, data: toColumns(patch) });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Another writer took this domain or name slot meanwhile: keep the rest of the merge.
      const { domain: _domain, cityId: _cityId, ...rest } = patch;
      if (Object.keys(rest).length > 0) await prisma.company.update({ where: { id }, data: toColumns(rest) });
    }
  });
  return counts;
}

/** Inserts a discovered company, or merges it into the matching existing one. */
export async function upsertCompany(input: CompanyInput, cityId: number | null): Promise<UpsertOutcome> {
  const company = prepareCompany(input);
  if (!company) return 'skipped';

  const existing = await findExisting(company, cityId);
  if (existing) return mergeInto(existing, company, cityId);

  try {
    await prisma.company.create({ data: toColumns({ ...company, cityId }) });
    return 'created';
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Another writer created the same company between lookup and insert: merge instead.
    const winner = await findExisting(company, cityId);
    if (!winner) throw error;
    return mergeInto(winner, company, cityId);
  }
}
