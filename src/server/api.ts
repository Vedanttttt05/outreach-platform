import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, parse as parsePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { Prisma, prisma, type Company, type LeadStatus } from '../db/client.js';
import { describeContactsEvent, findContacts } from '../jobs/contacts.js';
import { discover, type DiscoverResult } from '../jobs/discover.js';
import { enrich, recalculate, type EnrichSummary } from '../jobs/enrich.js';
import { fitCheck, type FitCheckSummary } from '../jobs/fitcheck.js';
import { personalize, type PersonalizeSummary } from '../jobs/personalize.js';
import { preparePick } from '../jobs/pick.js';
import { describeOutreachEvent } from '../jobs/send.js';
import { searchMaps, sendingPaused } from '../services/appSettings.js';
import { CHANNELS, conversationCounts, editConversation, listConversations, STAGES, startConversation } from '../services/conversations.js';
import { connectGmail, MAX_RESUME_MB, saveResume, saveSettings, settingsView } from '../services/settings.js';
import {
  assertCityRemovable,
  canonicalCityName,
  cityNameFromQuery,
  createCity,
  DEFAULT_RADIUS_KM,
  findCityByName,
  inCity,
  OUTSIDE,
  removeCity,
} from '../services/cities.js';
import { isProduct, productWhere } from '../services/companyType.js';
import {
  greetedName,
  GREETING_FALLBACK,
  LINKEDIN_NOTE_LIMIT,
  lineContext,
  linkedinNote,
  PITCHES,
  projectFor,
  sendingSetupIssues,
  templateFor,
  type LinkedinNoteCompany,
} from '../services/composer.js';
import { RETRY_UNREACHABLE_WHERE } from '../services/enrichment.js';
import { isGoodKind, kindLabel, parseStoredVerdict } from '../services/fitCheck.js';
import { bboxSizeKm, geocodeCity } from '../services/geocoder.js';
import { checkInbox, type InboxSummary } from '../services/inbox.js';
import { linkedinSearchLinks, parseStoredPeople } from '../services/linkedin.js';
import { linkedinLeftToday, linkedinToday } from '../services/linkedinToday.js';
import { ollamaStatus } from '../services/ollama.js';
import { hiringWhere, isHiringNow, parseStoredOpenings } from '../services/openings.js';
import { answerSent, resumeOutbox } from '../services/outbox.js';
import { SENDS_ELSEWHERE, sendsHere } from '../services/outboxWorker.js';
import { markReplied, nextFollowupAt, outreachResults, outreachStatus, runOutreach, sendTestEmail, type OutreachSummary } from '../services/outreach.js';
import { addPick, lookUp, setPitch } from '../services/picks.js';
import { activeField, profile } from '../services/activeProfile.js';
import { typesFirst } from '../services/priority.js';
import { changesField, fieldChangeCost, parseProfile, previewProfile, saveProfile, setupView, switchField } from '../services/profile.js';
import { loadProjects } from '../services/projects.js';
import { quotaUsed } from '../services/quota.js';
import type { RecalculateSummary } from '../services/rescore.js';
import {
  approveAll,
  companiesToReview,
  editLead,
  LEAD_COMPANY_SELECT,
  LEAD_ORDER,
  leadWhere,
  previewEmail,
  reviewCounts,
  reviewGroups,
  setLeadStatus,
} from '../services/review.js';
import { FIRST_EMAILS, loadTemplate } from '../services/template.js';
import { askToResend, unsettledEmails } from '../services/unsettled.js';
import { checkWatchlist, newOpenings, watchesOpenings } from '../services/watchlist.js';
import { sayStillOpen } from '../services/closedCompany.js';
import { TYPE_HOLD_SELECT, typeHold, whoToEmail } from '../services/whoToEmail.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { parseBoundary } from '../utils/geo.js';
import { homeCountry } from '../utils/jobPlace.js';
import { createLogger } from '../utils/logger.js';
import type { Autopilot } from './autopilot.js';
import { jobBody, type JobBody, type JobBodyOf } from './jobBody.js';
import type { JobRunner } from './jobRunner.js';
import { registerTargeting } from './targetingApi.js';

const log = createLogger('ui');

class NotFoundError extends Error {
  override name = 'NotFoundError';
}

const idParam = z.object({ id: z.coerce.number().int().positive() });
/** A saved city's id, or "outside" for companies outside all of them. */
const cityFilter = z.union([z.literal(OUTSIDE), z.coerce.number().int().positive()]);

const companyQuery = z.object({
  q: z.string().trim().optional(),
  city: cityFilter.optional(),
  source: z.string().optional(),
  status: z.enum(['all', 'pending', 'scored', 'qualified', 'below']).default('all'),
  minScore: z.coerce.number().int().optional(),
  hasEmail: z.stringbool().optional(),
  kind: z.enum(['all', 'product', 'unclear', 'agency', 'hiring', 'openings', 'applied', 'picked']).default('all'),
  /** "best": the order they're emailed in, product companies first where the field has types. */
  sort: z.enum(['best', 'score', 'name', 'newest']).default('score'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const leadQuery = z.object({
  view: z.enum(['review', 'ready', 'rejected']).default('review'),
  city: cityFilter.optional(),
  minScore: z.coerce.number().int().optional(),
  q: z.string().trim().optional(),
  lineSource: z.enum(['OLLAMA', 'FALLBACK', 'MANUAL', 'NONE']).optional(),
  kind: z.enum(['all', 'product', 'unclear', 'agency', 'hiring', 'picked']).default('all'),
  send: z.enum(['any', 'now', 'held']).default('any'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const leadPatch = z.object({
  personalizedLine: z.string().max(600).nullable().optional(),
  name: z.string().max(120).nullable().optional(),
  status: z.enum(['READY', 'NEW', 'REJECTED']).optional(),
});

/** Optional text: trimmed, and empty is null. */
const optionalText = (max: number) =>
  z.preprocess((value) => (typeof value === 'string' ? value.trim() || null : value), z.string().max(max).nullish());

/** What you pasted to add a company: its website, a job post, someone's address there. */
const pickLookupBody = z.object({ website: optionalText(1000), jobUrl: optionalText(1000), email: optionalText(254) });
const pickBody = pickLookupBody.extend({ role: optionalText(254), name: optionalText(254), pitch: z.enum(PITCHES).default('job') });
const pitchBody = z.object({ pitch: z.enum(PITCHES), role: optionalText(254) });

/** What you note about a company that answered. */
const conversationPatch = z.object({
  stage: z.enum(STAGES).optional(),
  notes: optionalText(4000),
  nextAt: z.coerce.date().nullable().optional(),
  answered: z.boolean().optional(),
});

/** Your name, as emails are signed: no quotes or line breaks, which .env can't hold. */
const senderName = z.string().trim().min(1, 'enter your name').max(80).regex(/^[^"\r\n]*$/, 'can’t contain a double quote');

/** Outreach page tabs. */
const OUTREACH_VIEWS = {
  active: ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2'],
  replied: ['REPLIED', 'UNSUBSCRIBED'],
  bounced: ['BOUNCED'],
} as const satisfies Record<string, readonly LeadStatus[]>;

const outreachQuery = z.object({
  view: z.enum(['active', 'replied', 'bounced']).default('active'),
  q: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const linkedinQuery = z.object({
  /** "today": the short daily list of companies email can't reach (the filters don't apply). */
  view: z.enum(['today', 'all']).default('all'),
  q: z.string().trim().optional(),
  city: cityFilter.optional(),
  /** Fit score at least this (3 = your kind of work on its site, whatever the contacts). */
  minFit: z.coerce.number().int().default(3),
  /** Companies with an email contact, without one, or either. */
  email: z.enum(['any', 'with', 'without']).default('any'),
  /** Only companies whose website links a LinkedIn page or profile. */
  found: z.stringbool().optional(),
  showContacted: z.stringbool().default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Loads templates/linkedin.md once per request; a broken template is reported instead of failing the page. */
async function linkedinNoteMaker(): Promise<{ make: (company: LinkedinNoteCompany, person: string | null) => string | null; error: string | null }> {
  try {
    const template = await loadTemplate('linkedin');
    let error: string | null = null;
    return {
      make: (company, person) => {
        try {
          return linkedinNote(template, company, person);
        } catch (e) {
          error ??= (e as Error).message;
          return null;
        }
      },
      get error() {
        return error;
      },
    };
  } catch (e) {
    return { make: () => null, error: (e as Error).message };
  }
}

type NoteMaker = Awaited<ReturnType<typeof linkedinNoteMaker>>;

/** Everything the UI shows to reach a company on LinkedIn. */
function linkedinView(
  company: LinkedinNoteCompany & Pick<Company, 'linkedinUrl' | 'linkedinPeople' | 'linkedinContactedAt'>,
  note: NoteMaker,
) {
  const people = parseStoredPeople(company.linkedinPeople);
  return {
    url: company.linkedinUrl,
    people,
    search: linkedinSearchLinks(company.name),
    note: note.make(company, people.find((p) => p.name)?.name ?? null),
    noteLimit: LINKEDIN_NOTE_LIMIT,
    contactedAt: company.linkedinContactedAt,
  };
}

/** Per-city counts in one round trip each. */
async function cityStats() {
  const [cities, counts, leads] = await Promise.all([
    prisma.city.findMany({ orderBy: { name: 'asc' } }),
    prisma.$queryRaw<Array<{ cityId: number | null; companies: number; enriched: number; qualified: number }>>`
      SELECT "cityId", count(*)::int AS companies, count("enrichedAt")::int AS enriched,
             count(*) FILTER (WHERE "enrichedAt" IS NOT NULL AND score >= ${env.MIN_SCORE})::int AS qualified
      FROM "Company" GROUP BY "cityId"`,
    prisma.$queryRaw<Array<{ cityId: number | null; leads: number }>>`
      SELECT c."cityId", count(l.id)::int AS leads
      FROM "Lead" l JOIN "Company" c ON c.id = l."companyId"
      WHERE l.status <> 'REJECTED' GROUP BY c."cityId"`,
  ]);
  const numbers = (id: number | null) => {
    const count = counts.find((c) => c.cityId === id);
    return {
      companies: count?.companies ?? 0,
      enriched: count?.enriched ?? 0,
      qualified: count?.qualified ?? 0,
      leads: leads.find((l) => l.cityId === id)?.leads ?? 0,
    };
  };
  return {
    // Companies outside your cities, in fields that look for them.
    outside: activeField().targeting?.outsideCities ? { country: homeCountry(cities.filter((city) => city.active)), ...numbers(null) } : null,
    cities: cities.map((city) => ({
      id: city.id,
      name: city.name,
      state: city.state,
      country: city.country,
      active: city.active,
      hasLimits: parseBoundary(city.boundary) !== null,
      radiusKm: city.radiusKm,
      lastDiscoveredAt: city.lastDiscoveredAt,
      ...numbers(city.id),
    })),
  };
}

function companyWhere(q: z.infer<typeof companyQuery>): Prisma.CompanyWhereInput {
  const and: Prisma.CompanyWhereInput[] = [];
  if (q.q) {
    and.push({
      OR: [
        { name: { contains: q.q, mode: 'insensitive' } },
        { domain: { contains: q.q, mode: 'insensitive' } },
        { locality: { contains: q.q, mode: 'insensitive' } },
        { techStack: { has: q.q } },
      ],
    });
  }
  if (q.city !== undefined) and.push(inCity(q.city));
  if (q.source) and.push({ source: q.source.toUpperCase() as Prisma.CompanyWhereInput['source'] });
  if (q.status === 'pending') and.push({ enrichedAt: null });
  if (q.status === 'scored') and.push({ enrichedAt: { not: null } });
  if (q.status === 'qualified') and.push({ enrichedAt: { not: null }, score: { gte: env.MIN_SCORE } });
  if (q.status === 'below') and.push({ enrichedAt: { not: null }, score: { lt: env.MIN_SCORE } });
  if (q.minScore !== undefined) and.push({ enrichedAt: { not: null }, score: { gte: q.minScore } });
  if (q.hasEmail) and.push({ OR: [{ discoveredEmails: { isEmpty: false } }, { leads: { some: {} } }] });
  if (q.kind === 'product') and.push(productWhere());
  if (q.kind === 'unclear') and.push({ companyType: 'UNCLEAR' });
  if (q.kind === 'agency') and.push({ companyType: 'AGENCY' });
  if (q.kind === 'hiring') and.push(hiringWhere());
  if (q.kind === 'openings') and.push({ openings: { not: Prisma.DbNull } });
  if (q.kind === 'applied') and.push({ appliedAt: { not: null } });
  if (q.kind === 'picked') and.push({ pickedAt: { not: null } });
  return { AND: and };
}

function companyOrder(sort: z.infer<typeof companyQuery>['sort']): Prisma.CompanyOrderByWithRelationInput[] {
  if (sort === 'name') return [{ name: 'asc' }];
  if (sort === 'newest') return [{ discoveredAt: 'desc' }];
  return [...(sort === 'best' ? typesFirst() : []), { score: 'desc' }, { enrichedAt: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }];
}

/** What the UI shows about a company's type: what it is, your word on it, whether it's hiring, and the openings for you there. */
const typeView = (company: Pick<Company, 'companyType' | 'typeByYou' | 'emailAnywayAt' | 'hiring' | 'openings'>) => ({
  type: company.companyType,
  typeByYou: company.typeByYou,
  emailAnyway: company.emailAnywayAt !== null,
  hiring: isHiringNow(company) || company.hiring,
  openings: parseStoredOpenings(company.openings),
});

/** Startup lists uploaded from the UI (Overview > Import a list), read by the "list" source. */
const IMPORTS_DIR = fileURLToPath(new URL('../../data/imports/', import.meta.url));
const MAX_IMPORT_MB = 200;
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)$/;
/** How long changing fields waits for running jobs to stop at their next step. */
const FIELD_CHANGE_WAIT_MS = 20_000;

export interface ApiOptions {
  autopilot?: Autopilot;
  importsDir?: string;
}

export function registerApi(app: FastifyInstance, jobs: JobRunner, { autopilot, importsDir = IMPORTS_DIR }: ApiOptions = {}): void {
  app.setErrorHandler((thrown, _request, reply) => {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    if (error instanceof z.ZodError) {
      return reply.status(400).send({ error: error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') });
    }
    if (error instanceof UserError) return reply.status(400).send({ error: error.message });
    if (error instanceof NotFoundError) return reply.status(404).send({ error: error.message });
    log.error({ err: error }, 'API request failed');
    return reply.status(500).send({ error: error.message || 'Something went wrong' });
  });

  // The numbers on the sidebar: contacts waiting for review, and replies.
  app.get('/api/nav', async () => {
    const [review, replied, openings] = await Promise.all([
      companiesToReview(),
      // Replies you haven't answered.
      conversationCounts().then((counts) => counts.yourTurn),
      newOpenings(),
    ]);
    // Null hides the page: your field doesn't look for openings.
    return { review, replied, openings: watchesOpenings() ? openings : null };
  });

  app.get('/api/overview', async () => {
    const [{ cities, outside }, leadsByStatus, scores, hunterUsed, review, ollama, productCompanies, unreachable, applied, conversations, linkedin, maps, openings, unsettled] = await Promise.all([
      cityStats(),
      prisma.lead.groupBy({ by: ['status'], _count: true }),
      prisma.$queryRaw<Array<{ score: number; count: number }>>`
        SELECT score, count(*)::int AS count FROM "Company" WHERE "enrichedAt" IS NOT NULL GROUP BY score ORDER BY score`,
      quotaUsed('hunter'),
      reviewCounts(),
      ollamaStatus(),
      prisma.company.count({ where: { AND: [productWhere(), { score: { gte: env.MIN_SCORE } }] } }),
      prisma.company.count({ where: RETRY_UNREACHABLE_WHERE }),
      prisma.company.count({ where: { appliedAt: { not: null } } }),
      conversationCounts(),
      linkedinLeftToday(),
      searchMaps(),
      newOpenings(),
      unsettledEmails(),
    ]);
    const sum = (key: 'companies' | 'enriched' | 'qualified' | 'leads') => cities.reduce((s, c) => s + c[key], outside?.[key] ?? 0);
    const mapSources: readonly string[] = activeField().targeting?.maps.sources ?? [];
    return {
      config: {
        minScore: env.MIN_SCORE,
        dryRun: env.DRY_RUN,
        dailyLimit: env.DAILY_LIMIT,
        sources: Object.fromEntries(Object.entries({
          overpass: true,
          overture: true,
          yc: true,
          wikidata: true,
          hn: true,
          geoapify: Boolean(env.GEOAPIFY_API_KEY),
          foursquare: Boolean(env.FOURSQUARE_API_KEY),
          github: Boolean(env.GITHUB_TOKEN),
          list: 'import a CSV',
          mca: 'needs a CSV file (CLI only)',
        }).filter(([name]) => activeField().sources.includes(name)).map(([name, on]) => [name, !maps && mapSources.includes(name) ? 'maps off' : on])),
        field: { companies: activeField().companies, work: activeField().work, products: activeField().scoring.productBonus },
        hunter: { enabled: Boolean(env.HUNTER_API_KEY), used: hunterUsed, limit: env.HUNTER_MONTHLY_LIMIT },
        ollama: { model: ollama.model, problem: ollama.problem },
      },
      totals: {
        cities: cities.length,
        activeCities: cities.filter((c) => c.active).length,
        companies: sum('companies'),
        enriched: sum('enriched'),
        qualified: sum('qualified'),
        leads: sum('leads'),
        productCompanies,
        unreachable,
        applied,
      },
      leadsByStatus: Object.fromEntries(leadsByStatus.map((row) => [row.status, row._count])),
      review,
      conversations,
      linkedin,
      // Emails that may have gone out or failed: only you can settle them, on the Outreach page.
      emailsNeedYou: unsettled.filter((email) => email.state !== 'waiting').length,
      // Openings for you at the companies you watch, first seen this week.
      openings: watchesOpenings() ? openings : null,
      scoreDistribution: scores,
      cities,
      outside,
    };
  });

  // ─── Cities ───────────────────────────────────────────────────────────────

  app.get('/api/cities', async () => (await cityStats()).cities);

  app.post('/api/cities/lookup', async (request) => {
    const { query } = z.object({ query: z.string().trim().min(2) }).parse(request.body);
    const requested = cityNameFromQuery(query);
    const existing = await findCityByName(requested);
    if (existing) throw new UserError(`"${existing.name}" is already saved.`);
    const geo = await geocodeCity(query);
    if (!geo) throw new UserError(`OpenStreetMap found nothing for "${query}". Try adding the state, e.g. "${requested}, Maharashtra".`);
    const size = bboxSizeKm(geo.bbox);
    return {
      name: canonicalCityName(requested, geo),
      displayName: geo.displayName,
      state: geo.state,
      country: geo.country,
      placeType: geo.placeType,
      hasLimits: geo.boundary !== null,
      sizeKm: `${size.widthKm.toFixed(0)} x ${size.heightKm.toFixed(0)} km`,
    };
  });

  app.post('/api/cities', async (request, reply) => {
    const body = z
      .object({ query: z.string().trim().min(2), radiusKm: z.number().int().min(1).max(100).default(DEFAULT_RADIUS_KM) })
      .parse(request.body);
    const requested = cityNameFromQuery(body.query);
    const geo = await geocodeCity(body.query);
    if (!geo) throw new UserError(`OpenStreetMap found nothing for "${body.query}".`);
    const city = await createCity(canonicalCityName(requested, geo), geo, body.radiusKm);
    return reply.status(201).send({ id: city.id, name: city.name });
  });

  app.patch('/api/cities/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const { active } = z.object({ active: z.boolean() }).parse(request.body);
    const city = await prisma.city.update({ where: { id }, data: { active } }).catch(() => {
      throw new NotFoundError('City not found');
    });
    return { id: city.id, active: city.active };
  });

  app.delete('/api/cities/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const city = await prisma.city.findUnique({ where: { id } });
    if (!city) throw new NotFoundError('City not found');
    await assertCityRemovable(city);
    await removeCity(city);
    return { ok: true };
  });

  // ─── Companies ────────────────────────────────────────────────────────────

  app.get('/api/companies', async (request) => {
    const q = companyQuery.parse(request.query);
    const where = companyWhere(q);
    const [total, rows] = await Promise.all([
      prisma.company.count({ where }),
      prisma.company.findMany({
        where,
        orderBy: companyOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          city: { select: { name: true } },
          leads: { select: { email: true, confidence: true, status: true }, orderBy: { id: 'asc' } },
        },
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      minScore: env.MIN_SCORE,
      items: rows.map((c) => ({
        id: c.id,
        name: c.name,
        locality: c.locality,
        city: c.city?.name ?? null,
        website: c.website,
        domain: c.domain,
        phone: c.phone,
        source: c.source,
        score: c.enrichedAt ? c.score : null,
        enrichError: c.enrichError,
        techStack: c.techStack,
        hasCareersPage: c.hasCareersPage,
        mentionsInternship: c.mentionsInternship,
        leads: c.leads,
        listingEmails: c.discoveredEmails,
        hasLinkedin: c.linkedinUrl !== null || c.linkedinPeople !== null,
        product: isProduct(c),
        yc: c.productCompany,
        productName: c.productName,
        ...typeView(c),
        closedNotice: c.closedNotice,
        openByYouAt: c.openByYouAt,
        jobsUrl: c.jobsUrl,
        appliedAt: c.appliedAt,
        pickedAt: c.pickedAt,
      })),
    };
  });

  app.get('/api/companies/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const company = await prisma.company.findUnique({
      where: { id },
      include: { city: { select: { name: true } }, leads: { orderBy: { id: 'asc' } } },
    });
    if (!company) throw new NotFoundError('Company not found');
    const note = await linkedinNoteMaker();
    const verdict = parseStoredVerdict(company.fitCheck);
    return {
      ...company,
      city: company.city?.name ?? null,
      minScore: env.MIN_SCORE,
      linkedin: linkedinView(company, note),
      product: isProduct(company),
      ...typeView(company),
      // Products only count in fields that look for them (software).
      productField: activeField().scoring.productBonus,
      fitCheck: verdict && { ...verdict, label: kindLabel(verdict), work: activeField().work },
    };
  });

  app.patch('/api/companies/:id/linkedin', async (request) => {
    const { id } = idParam.parse(request.params);
    const { contacted } = z.object({ contacted: z.boolean() }).parse(request.body);
    const company = await prisma.company
      .update({ where: { id }, data: { linkedinContactedAt: contacted ? new Date() : null }, select: { linkedinContactedAt: true } })
      .catch(() => {
        throw new NotFoundError('Company not found');
      });
    return { contactedAt: company.linkedinContactedAt };
  });

  app.patch('/api/companies/:id/applied', async (request) => {
    const { id } = idParam.parse(request.params);
    const { applied } = z.object({ applied: z.boolean() }).parse(request.body);
    const company = await prisma.company
      .update({ where: { id }, data: { appliedAt: applied ? new Date() : null }, select: { appliedAt: true } })
      .catch(() => {
        throw new NotFoundError('Company not found');
      });
    return { appliedAt: company.appliedAt };
  });

  // Its website says that it has shut down, and you know better. In every field.
  app.patch('/api/companies/:id/still-open', async (request) => {
    const { id } = idParam.parse(request.params);
    const { open } = z.object({ open: z.boolean() }).parse(request.body);
    await sayStillOpen(id, open);
    return { ok: true };
  });

  app.patch('/api/companies/:id/pitch', async (request) => {
    const { id } = idParam.parse(request.params);
    const { pitch, role } = pitchBody.parse(request.body);
    return setPitch(id, pitch, role ?? null);
  });

  // ─── Companies you add ────────────────────────────────────────────────────

  app.post('/api/picks/lookup', async (request) => lookUp(pickLookupBody.parse(request.body)));

  app.post('/api/picks', async (request, reply) => {
    const picked = await addPick(pickBody.parse(request.body));
    const job = startPick({ companyId: picked.companyId }, picked.name);
    return reply.status(201).send({ ...picked, job: { ...job, waitingFor: jobs.waitingFor(job.id) } });
  });

  // ─── LinkedIn ─────────────────────────────────────────────────────────────

  app.get('/api/linkedin', async (request) => {
    const q = linkedinQuery.parse(request.query);
    const today = q.view === 'today' ? await linkedinToday() : null;
    const and: Prisma.CompanyWhereInput[] = today ? [{ id: { in: today.items.map(({ id }) => id) } }] : [{ enrichedAt: { not: null }, fitScore: { gte: q.minFit } }];
    if (!today) {
      if (q.city !== undefined) and.push(inCity(q.city));
      if (q.email === 'without') and.push({ leads: { none: {} } });
      if (q.email === 'with') and.push({ leads: { some: {} } });
      if (q.found) and.push({ OR: [{ linkedinUrl: { not: null } }, { linkedinPeople: { not: Prisma.DbNull } }] });
      if (!q.showContacted) and.push({ linkedinContactedAt: null });
      if (q.q) and.push({ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { domain: { contains: q.q, mode: 'insensitive' } }] });
    }
    const where: Prisma.CompanyWhereInput = { AND: and };

    const [total, rows, note] = await Promise.all([
      prisma.company.count({ where }),
      prisma.company.findMany({
        where,
        orderBy: [{ fitScore: 'desc' }, { score: 'desc' }, { name: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          city: { select: { name: true } },
          leads: { select: { email: true, status: true, confidence: true }, orderBy: [{ confidence: 'asc' }, { id: 'asc' }] },
        },
      }),
      linkedinNoteMaker(),
    ]);
    const place = new Map(today?.items.map((item, i) => [item.id, i]));
    const reasons = new Map(today?.items.map((item) => [item.id, item.reason]));
    if (today) rows.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
    return {
      today: today && { done: today.done, goal: today.goal, waiting: today.waiting },
      total,
      page: q.page,
      pageSize: q.pageSize,
      minScore: env.MIN_SCORE,
      noteLimit: LINKEDIN_NOTE_LIMIT,
      noteError: note.error,
      items: rows.map((c) => ({
        id: c.id,
        name: c.name,
        city: c.city?.name ?? null,
        locality: c.locality,
        website: c.website,
        domain: c.domain,
        score: c.score,
        fitScore: c.fitScore,
        techStack: c.techStack,
        leads: c.leads,
        closedNotice: c.closedNotice,
        openByYouAt: c.openByYouAt,
        reason: reasons.get(c.id) ?? null,
        linkedin: linkedinView(c, note),
      })),
    };
  });

  // ─── Review ───────────────────────────────────────────────────────────────

  app.get('/api/review/status', async (request) => {
    const { city } = z.object({ city: cityFilter.optional() }).parse(request.query);
    const [counts, ollama, templateError, who, activeCities] = await Promise.all([
      reviewCounts(city),
      ollamaStatus(),
      Promise.all(FIRST_EMAILS.map(loadTemplate)).then(
        () => null,
        (error: Error) => error.message,
      ),
      whoToEmail(),
      prisma.city.findMany({ where: { active: true }, select: { country: true } }),
    ]);
    const { targeting } = activeField();
    return {
      products: activeField().scoring.productBonus,
      // Fields that tell their companies apart: what you can filter by, and say about a company.
      types: targeting !== null,
      whoToEmail: who,
      outside: targeting?.outsideCities ? homeCountry(activeCities) : null,
      counts,
      ollama,
      templateError,
      setupIssues: await sendingSetupIssues(),
      minScore: env.MIN_SCORE,
      autoApproveMinScore: env.AUTO_APPROVE_MIN_SCORE ?? null,
      sharedInboxes: env.SHARED_INBOXES,
      dryRun: env.DRY_RUN,
      // Follow-ups share the daily limit: each company takes up to 3 emails (the first and 2 follow-ups).
      dailyLimit: env.DAILY_LIMIT,
      newCompaniesPerDay: Math.max(1, Math.round(env.DAILY_LIMIT / 3)),
    };
  });

  app.get('/api/leads', async (request) => {
    const q = leadQuery.parse(request.query);
    const where = leadWhere(q);
    const include = { company: { select: { ...LEAD_COMPANY_SELECT, homepageText: true } } } satisfies Prisma.LeadInclude;
    const [projects, internship, job] = await Promise.all([
      // A broken projects.json or template shows up in the email preview; the list still loads.
      loadProjects().catch(() => null),
      loadTemplate(templateFor('initial', null)).catch(() => null),
      loadTemplate(templateFor('initial', { pitch: 'job' })).catch(() => null),
    ]);
    type LeadRow = Prisma.LeadGetPayload<{ include: typeof include }>;
    const view = ({ company, ...lead }: LeadRow) => {
      const match = projects ? projectFor(company, projects) : null;
      const template = [internship, job].find((t) => t?.name === templateFor('initial', company));
      const { homepageText: _text, fitCheck: _verdict, productSignals, ...companyFields } = company ?? { homepageText: null, fitCheck: null, productSignals: null };
      return {
        ...lead,
        greeting: greetedName(lead, company) ?? GREETING_FALLBACK,
        company: company && { ...companyFields, pitch: company.pitch ?? profile().ask, city: company.city?.name ?? null, product: isProduct(company), ...typeView(company), signsRead: productSignals !== null },
        project: match && { name: match.project.name, because: match.sharedTech.length ? match.sharedTech : match.topics },
        // The email around the opening line, so the card reads like the email it edits.
        context: template ? lineContext(template, { lead, company }, projects) : null,
      };
    };

    if (q.view !== 'rejected') {
      // One card per company, the ones whose email can go out first; its other contacts ride along to switch to.
      const { groups, holds, held } = await reviewGroups(q);
      const page = groups.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
      const ids = page.flatMap((group) => [group.best.id, ...group.others.map((lead) => lead.id)]);
      const rows = new Map((await prisma.lead.findMany({ where: { id: { in: ids } }, include })).map((row) => [row.id, row]));
      const items = page.flatMap((group) => {
        const best = rows.get(group.best.id);
        if (!best) return [];
        const alternates = group.others.map((lead) => rows.get(lead.id)).filter((row): row is LeadRow => row !== undefined);
        const withHold = (row: LeadRow) => ({ ...view(row), hold: holds.get(row.id) ?? null, sameDomain: held.get(row.companyId ?? 0) ?? null });
        return [{ ...withHold(best), alternates: alternates.map(withHold) }];
      });
      return { total: groups.length, page: q.page, pageSize: q.pageSize, minScore: env.MIN_SCORE, perCompany: true, items };
    }

    const [total, rows] = await Promise.all([
      prisma.lead.count({ where }),
      prisma.lead.findMany({ where, orderBy: LEAD_ORDER, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, minScore: env.MIN_SCORE, items: rows.map(view) };
  });

  app.patch('/api/leads/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const patch = leadPatch.parse(request.body);
    if (patch.personalizedLine !== undefined || patch.name !== undefined) {
      await editLead(id, { personalizedLine: patch.personalizedLine, name: patch.name });
    }
    if (patch.status) await setLeadStatus(id, patch.status);
    const { company, ...lead } = await prisma.lead.findUniqueOrThrow({ where: { id }, include: { company: { select: { name: true } } } });
    return { ...lead, greeting: greetedName(lead, company) ?? GREETING_FALLBACK };
  });

  app.post('/api/leads/approve-all', async (request) => {
    const body = z
      .object({ minScore: z.number().int(), city: cityFilter.optional(), sendableOnly: z.boolean().default(false) })
      .parse(request.body);
    return { approved: await approveAll(body.minScore, body.city, body.sendableOnly) };
  });

  app.get('/api/leads/:id/preview', async (request) => {
    const { id } = idParam.parse(request.params);
    return previewEmail(id);
  });

  app.post('/api/leads/:id/test-send', async (request) => {
    const { id } = idParam.parse(request.params);
    return sendTestEmail(id);
  });

  // ─── Outreach ─────────────────────────────────────────────────────────────

  app.get('/api/outreach/status', async () => outreachStatus());

  app.get('/api/outreach/leads', async (request) => {
    const q = outreachQuery.parse(request.query);
    const where: Prisma.LeadWhereInput = { status: { in: [...OUTREACH_VIEWS[q.view]] } };
    if (q.q) {
      where.OR = [
        { email: { contains: q.q, mode: 'insensitive' } },
        { company: { name: { contains: q.q, mode: 'insensitive' } } },
      ];
    }
    const [who, total, rows] = await Promise.all([
      whoToEmail(),
      prisma.lead.count({ where }),
      prisma.lead.findMany({
        where,
        orderBy: q.view === 'active' ? [{ lastContactedAt: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          company: { select: { id: true, name: true, score: true, ...TYPE_HOLD_SELECT.company.select, city: { select: { name: true } } } },
          emailLogs: { where: { sentAt: { not: null } }, select: { type: true, sentAt: true, subject: true }, orderBy: { sentAt: 'asc' } },
          inboxEvents: { orderBy: { receivedAt: 'desc' }, take: 1 },
        },
      }),
    ]);
    return {
      total,
      page: q.page,
      pageSize: q.pageSize,
      minScore: env.MIN_SCORE,
      items: rows.map(({ company, inboxEvents, ...lead }) => ({
        id: lead.id,
        email: lead.email,
        name: lead.name,
        status: lead.status,
        lastContactedAt: lead.lastContactedAt,
        nextFollowupAt: nextFollowupAt(lead),
        // Why its next follow-up stays put: "Who to email" leaves the company out.
        followupHold: nextFollowupAt(lead) && typeHold({ ...lead, company }, who),
        emails: lead.emailLogs,
        company: company && {
          id: company.id, name: company.name, score: company.score, closedNotice: company.closedNotice, openByYouAt: company.openByYouAt, city: company.city?.name ?? null,
        },
        latestEvent: inboxEvents[0] ?? null,
      })),
    };
  });

  // ─── Conversations ────────────────────────────────────────────────────────

  app.get('/api/conversations', async () => {
    const [items, optedOut] = await Promise.all([
      listConversations(),
      prisma.lead.findMany({ where: { status: 'UNSUBSCRIBED' }, orderBy: { updatedAt: 'desc' }, select: { email: true, company: { select: { id: true, name: true } } } }),
    ]);
    return { minScore: env.MIN_SCORE, items, optedOut };
  });

  // They wrote to you on LinkedIn or called: no more emails to that company.
  app.post('/api/companies/:id/conversation', async (request) => {
    const { id } = idParam.parse(request.params);
    const { channel } = z.object({ channel: z.enum(CHANNELS).default('linkedin') }).parse(request.body ?? {});
    await startConversation(id, channel);
    return { ok: true };
  });

  app.patch('/api/companies/:id/conversation', async (request) => editConversation(idParam.parse(request.params).id, conversationPatch.parse(request.body)));

  // They answered some other way (a call, LinkedIn): no more follow-ups to that company.
  app.post('/api/outreach/leads/:id/replied', async (request) => ({ stopped: await markReplied(idParam.parse(request.params).id) }));

  // Emails that failed or that nobody knows about ("unsettled" in the status): your answers.
  app.post('/api/outreach/emails/:id/sent', async (request) => {
    await answerSent(idParam.parse(request.params).id);
    return { ok: true };
  });

  app.post('/api/outreach/emails/:id/resend', async (request) => {
    await askToResend(idParam.parse(request.params).id);
    return { ok: true };
  });

  // The outbox stopped all sending because of the Gmail account. Not the pause above, which is yours.
  app.post('/api/outreach/resume', async () => {
    await resumeOutbox();
    return { ok: true };
  });

  app.get('/api/outreach/results', async () => outreachResults());

  app.get('/api/outreach/events', async () =>
    prisma.inboxEvent.findMany({
      orderBy: { receivedAt: 'desc' },
      take: 30,
      include: { lead: { select: { id: true, email: true, status: true, company: { select: { id: true, name: true } } } } },
    }),
  );

  // ─── Jobs ─────────────────────────────────────────────────────────────────

  app.get('/api/jobs', async () => jobs.list());

  app.get('/api/jobs/:id', async (request) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const job = jobs.get(id);
    if (!job) throw new NotFoundError('Job not found');
    return job;
  });

  app.post('/api/jobs/:id/cancel', async (request) => {
    const { id } = z.object({ id: z.string() }).parse(request.params);
    return { cancelled: jobs.cancel(id) };
  });

  // Each kind of job, startable from the API or queued by another job when it finishes.

  const startDiscover = (params: JobBodyOf<'discover'>) => {
    if (params.file && params.source !== 'list') throw new UserError('An imported file goes with source "list".');
    if (params.source === 'list' && !params.file) {
      throw new UserError('Source "list" needs an imported file: use Import a list on the Overview page.');
    }
    const listFile = params.file ? join(importsDir, params.file) : undefined;
    if (listFile && !existsSync(listFile)) throw new UserError(`${params.file} isn't among the imported lists any more; import it again.`);
    const what = params.file ? `list ${params.file}${params.product ? ' (product companies)' : ''}` : (params.source ?? 'all sources');
    const label = `Discover · ${params.city ?? 'all active cities'} · ${what}${params.maps ? ' and maps' : ''}`;
    return jobs.start('discover', label, async (ctx) => {
      const results: DiscoverResult[] = await discover({
        city: params.city,
        source: params.source,
        maps: params.maps,
        listFile,
        listProduct: params.product,
        signal: ctx.signal,
        onProgress: (event) => {
          if (event.type === 'fetching') {
            ctx.progress(0, event.steps);
            ctx.log(`${event.city}: searching ${event.sources.join(', ')}${event.sources.length > 1 ? ' at the same time' : ''}...`);
          } else if (event.type === 'source-start') {
            ctx.progress(event.step - 1, event.steps);
          } else {
            const r = event.result;
            ctx.progress(event.step, event.steps);
            ctx.log(
              `${r.city} · ${r.source}: ${r.found} found, ${r.created} new, ${r.merged} updated, ${r.outside} in other cities` +
                (r.status === 'ok' ? '' : ` (${r.status})`),
              r.status === 'ok' ? 'info' : 'warn',
            );
          }
        },
      });
      // New companies are worth nothing until scored: queue that (cancel it on the Jobs page to skip).
      if (!ctx.signal.aborted) {
        const next = [
          ...(results.some((r) => r.created > 0) ? [startScore({ city: params.city })] : []),
          // YC details merged into companies scored earlier: a recalculation gives them their product points.
          // Where hiring and openings count too, the same goes for every source.
          ...(results.some((r) => (r.source === 'yc' || activeField().targeting) && r.merged > 0) ? [startRecalculate({ city: params.city })] : []),
        ];
        if (next.length > 0) ctx.log(`Queued next: ${next.map((job) => job.label).join(', then ')}`);
      }
      return results;
    }, { type: 'discover', ...params });
  };

  const startScore = (params: JobBodyOf<'enrich'>) => {
    const target = params.companyId ? `company #${params.companyId}` : (params.city ?? 'all active cities');
    const label =
      `Score · ${target}${params.limit ? ` (up to ${params.limit})` : ''}${params.force ? ' · re-score' : ''}` +
      `${params.minFit !== undefined ? ` · fit ${params.minFit}+ again` : ''}${params.retryUnreachable ? ' · unreachable sites again' : ''}` +
      `${params.reread ? ' · every site again' : ''}${params.unchecked ? ' · product company or agency?' : ''}${params.hunter === false ? ' · without Hunter' : ''}`;
    // One company (re-scored from its page) gets its AI check at once; bulk runs queue the AI check
    // as its own job, so crawling never waits for the GPU and the next city can be scored meanwhile.
    const single = params.companyId !== undefined;
    return jobs.start('enrich', label, async (ctx) => {
      const summary: EnrichSummary = await enrich({
        city: params.city,
        limit: params.limit,
        force: params.force,
        minFit: params.minFit,
        retryUnreachable: params.retryUnreachable,
        reread: params.reread,
        unchecked: params.unchecked,
        useHunter: params.hunter,
        companyIds: single ? [params.companyId!] : undefined,
        aiCheck: single,
        signal: ctx.signal,
        onProgress: (event) => {
          if (event.type === 'start') {
            ctx.progress(0, event.total);
            ctx.log(event.total === 0 ? 'Nothing to score: every company is already scored.' : `Scoring ${event.total} companies...`);
            if (event.total > 0 && event.fitCheck) ctx.log('Ollama is running: this company also gets an AI check.');
          } else if (event.type === 'company') {
            ctx.progress(event.done, event.total);
            const o = event.outcome;
            const leads = o.leadsCreated.map((l) => `${l.email} (${l.confidence})`).join(', ');
            ctx.log(`[${o.score}] ${o.name}${o.error ? ` — ${o.error}` : ''}${leads ? ` — ${leads}` : ''}`, o.qualified ? 'info' : 'warn');
          } else {
            ctx.progress(event.done, event.total);
            ctx.log(`${event.company}: ${event.reason}`, 'error');
          }
        },
      });
      if (!single && !ctx.signal.aborted && summary.processed > 0) {
        const ollama = await ollamaStatus();
        const next = [
          ...(ollama.problem ? [] : [startFitcheck({ city: params.city })]),
          startPersonalize({ city: params.city }),
        ];
        ctx.log(`Queued next: ${next.map((job) => job.label).join(', then ')}`);
        if (ollama.problem) ctx.log(`No AI check: ${ollama.problem}.`, 'warn');
      }
      return summary;
    }, { type: 'enrich', ...params });
  };

  const startFitcheck = (params: JobBodyOf<'fitcheck'>) => {
    const label = `AI check · ${params.city ?? 'all active cities'}${params.force ? ' · again' : ''}`;
    return jobs.start('fitcheck', label, async (ctx) => {
      const summary: FitCheckSummary = await fitCheck({
        city: params.city,
        limit: params.limit,
        force: params.force,
        signal: ctx.signal,
        onProgress: (event) => {
          if (event.type === 'start') {
            ctx.progress(0, event.total);
            ctx.log(event.total === 0 ? 'Every company near or above MIN_SCORE is already checked.' : `Checking ${event.total} companies with ${event.model}...`);
          } else if (event.type === 'company') {
            ctx.progress(event.done, event.total);
            const change = event.before === event.after ? `${event.after}` : `${event.before} → ${event.after}`;
            const good = isGoodKind(event.verdict);
            const product = event.verdict.product ? ` (${event.verdict.product})` : '';
            ctx.log(`[${change}] ${event.company}: ${kindLabel(event.verdict)}${product}. ${event.verdict.reason}`, good ? 'info' : 'warn');
          } else if (event.type === 'waiting') {
            ctx.log(`Ollama stopped answering (${event.reason}); waiting up to 5 minutes for it...`, 'warn');
          } else {
            ctx.progress(event.done, event.total);
            ctx.log(`${event.company}: ${event.reason}`, 'error');
          }
        },
      });
      return summary;
    }, { type: 'fitcheck', ...params });
  };

  const startPersonalize = (params: JobBodyOf<'personalize'>) => {
    const label = `Opening lines · ${params.city ?? 'all active cities'}${params.redoFallback ? ' · redo rule-based' : ''}`;
    return jobs.start('personalize', label, async (ctx) => {
      const summary: PersonalizeSummary = await personalize({
        city: params.city,
        limit: params.limit,
        redoFallback: params.redoFallback,
        signal: ctx.signal,
        onProgress: (event) => {
          if (event.type === 'start') {
            ctx.progress(0, event.total);
            ctx.log(event.ollama.problem ? `${event.ollama.problem}. Using rule-based lines.` : `Using Ollama (${event.ollama.model}).`, event.ollama.problem ? 'warn' : 'info');
            ctx.log(event.total === 0 ? 'Every queued lead already has an opening line.' : `Writing lines for ${event.total} companies...`);
          } else if (event.type === 'company') {
            ctx.progress(event.done, event.total);
            const how = event.result.source === 'OLLAMA' ? '' : ' (rule-based)';
            ctx.log(`${event.company}${how}: ${event.result.line}`, event.result.error ? 'warn' : 'info');
          } else if (event.type === 'waiting') {
            ctx.log(`Ollama stopped answering (${event.reason}); waiting up to 5 minutes for it...`, 'warn');
          } else {
            ctx.progress(event.done, event.total);
            ctx.log(`${event.company}: ${event.reason}`, 'error');
          }
        },
      });
      return summary;
    }, { type: 'personalize', ...params });
  };

  const startContacts = (params: JobBodyOf<'contacts'>) => {
    const who = params.companyId ? `company #${params.companyId}` : (params.city ?? 'all active cities');
    const label = `Contacts · ${who}${params.force ? ' · again' : ''}`;
    return jobs.start('contacts', label, async (ctx) => {
      const summary = await findContacts({
        ...params,
        signal: ctx.signal,
        onProgress: (event) => {
          ctx.progress(event.type === 'start' ? 0 : event.done, event.total);
          for (const { message, level } of describeContactsEvent(event)) ctx.log(message, level);
        },
      });
      ctx.log(
        `${summary.companies} companies: ${summary.peopleFound} people's addresses found, ${summary.confirmed} mailboxes confirmed, ` +
          `${summary.dead} that don't exist dropped, ${summary.unconfirmed} the mail server wouldn't confirm.`,
      );
      if (summary.stoppedBecause) ctx.log(summary.stoppedBecause, 'warn');
      // The people just found need an opening line before they can be approved.
      if (summary.peopleFound > 0 && !ctx.signal.aborted) ctx.log(`Queued next: ${startPersonalize({ city: params.city }).label}`);
      return summary;
    }, { type: 'contacts', ...params });
  };

  const startPick = (params: JobBodyOf<'pick'>, name = `company #${params.companyId}`) =>
    jobs.start(
      'pick',
      `Add · ${name}`,
      async (ctx) => {
        ctx.progress(0, 1);
        const summary = await preparePick(params.companyId, ctx);
        ctx.progress(1, 1);
        return summary;
      },
      { type: 'pick', ...params },
    );

  const startSend = (params: JobBodyOf<'send'>) => {
    const what = params.followupsOnly ? 'follow-ups' : 'follow-ups and first emails';
    const label = `${env.DRY_RUN ? 'Dry run' : 'Send'} · ${what}${params.limit ? ` (up to ${params.limit})` : ''}`;
    return jobs.start('send', label, async (ctx) => {
      const summary: OutreachSummary = await runOutreach({
        limit: params.limit,
        initial: !params.followupsOnly,
        signal: ctx.signal,
        onProgress: (event) => {
          if (event.type === 'plan') ctx.progress(0, event.total);
          if (event.type === 'email') ctx.progress(event.done, event.total);
          const line = describeOutreachEvent(event);
          if (line) ctx.log(line.message, line.level);
        },
      });
      if (summary.dryRun && summary.sent > 0) ctx.log('Dry run: the emails are in logs/dry-run.log. Switch on real sending on the Setup page to send for real.');
      return summary;
    }, { type: 'send', ...params });
  };

  const startInbox = () =>
    jobs.start(
      'inbox',
      'Check inbox',
      async (ctx) => {
        ctx.log('Reading Gmail for replies and bounces...');
        const summary: InboxSummary = await checkInbox({ signal: ctx.signal });
        ctx.log(
          summary.mailbox
            ? `${summary.scanned} messages in ${summary.mailbox}: ${summary.replies} replies, ${summary.optOuts} opt-outs, ${summary.bounces} bounces, ${summary.autoReplies} automatic replies.${summary.answered ? ` You answered ${summary.answered}.` : ''}`
            : 'No sent emails are waiting for an answer.',
        );
        return summary;
      },
      { type: 'inbox' },
    );

  const startRecalculate = (params: JobBodyOf<'recalculate'>) =>
    jobs.start(
      'recalculate',
      `Recalculate scores · ${params.city ?? 'all cities'}`,
      async (ctx) => {
        ctx.log('Applying the current SCORE_POINTS and MIN_SCORE to stored breakdowns (no sites are read)...');
        const summary: RecalculateSummary = await recalculate(params.city);
        ctx.progress(summary.checked, summary.checked);
        ctx.log(
          `${summary.checked} companies, ${summary.changed} changed. Qualified: ${summary.qualifiedBefore} before, ${summary.qualifiedAfter} now. ` +
            `${summary.leadsQueued} contacts moved into review, ${summary.leadsRejected} out of it.` +
            (summary.contactsRegraded ? ` ${summary.contactsRegraded} contacts graded again (department or branch mailboxes read as people).` : '') +
            (summary.closed ? ` ${summary.closed === 1 ? '1 company’s website says' : `${summary.closed} companies’ websites say`} it has shut down, so nobody there is emailed.` : ''),
        );
        return summary;
      },
      { type: 'recalculate', ...params },
    );

  const startOpenings = (params: JobBodyOf<'openings'>) =>
    jobs.start(
      'openings',
      `Openings · ${params.newOnly ? 'companies you just added' : 'every company you watch'}`,
      async (ctx) => {
        const summary = await checkWatchlist({
          newOnly: params.newOnly,
          signal: ctx.signal,
          onResult: ({ name, open, found, problem }, done, total) => {
            ctx.progress(done, total);
            if (problem) ctx.log(`${name}: ${problem}`, 'warn');
            else if (found.length > 0) ctx.log(`${name}: ${found.length} new for you: ${found.join('; ')}`);
            else ctx.log(open === null ? `${name}: no job board that can be read; its careers page is linked` : `${name}: ${open} open for you, none new`);
          },
        });
        ctx.log(`${summary.checked} companies checked, ${summary.found} new openings for you.`);
        return summary;
      },
      { type: 'openings', ...params },
    );

  const startFromBody = (body: JobBody) => {
    switch (body.type) {
      case 'discover':
        return startDiscover(body);
      case 'enrich':
        return startScore(body);
      case 'contacts':
        return startContacts(body);
      case 'pick':
        return startPick(body);
      case 'fitcheck':
        return startFitcheck(body);
      case 'personalize':
        return startPersonalize(body);
      case 'recalculate':
        return startRecalculate(body);
      case 'send':
        return startSend(body);
      case 'inbox':
        return startInbox();
      case 'openings':
        return startOpenings(body);
    }
  };

  registerTargeting(app, startOpenings);

  app.post('/api/jobs', async (request, reply) => {
    const body = jobBody.parse(request.body ?? {});
    if (body.type === 'send' && !env.DRY_RUN) {
      if (!sendsHere()) throw new UserError(SENDS_ELSEWHERE);
      if (await sendingPaused()) throw new UserError('Sending is paused. Resume it on the Outreach page first.');
    }
    const job = startFromBody(body);
    return reply.status(202).send({ ...job, waitingFor: jobs.waitingFor(job.id) });
  });

  /** Starts the jobs the last restart stopped again (they pick up where they were). Returns their labels. */
  const resumeInterrupted = (): string[] =>
    jobs.takeInterrupted().flatMap((spec) => {
      try {
        return [startFromBody(jobBody.parse(spec.body)).label];
      } catch (error) {
        log.warn({ job: spec.label, reason: errorMessage(error) }, "Couldn't resume a job");
        return [];
      }
    });

  // Jobs the last restart stopped: start them again, or forget them.
  app.post('/api/jobs/interrupted/resume', async () => ({ resumed: resumeInterrupted() }));

  app.post('/api/jobs/interrupted/dismiss', async () => {
    jobs.takeInterrupted();
    return { ok: true };
  });

  // ─── Setup ────────────────────────────────────────────────────────────────

  app.get('/api/profile', async () => setupView());

  app.post('/api/profile/preview', async (request) => previewProfile(parseProfile(request.body)));

  app.put('/api/profile', async (request) => {
    const { confirmed, profile: input } = z.object({ confirmed: z.boolean().default(false), profile: z.unknown() }).parse(request.body);
    const next = parseProfile(input);
    const cost = changesField(next) ? await fieldChangeCost() : null;
    if (!cost || (cost.scored === 0 && cost.approved === 0)) {
      await saveProfile(next);
      return { saved: true, started: [] };
    }
    // Another kind of company: every score and approval was for the old one, so ask before starting over.
    if (!confirmed) return { saved: false, cost };
    if (autopilot) await autopilot.setSendingPaused(true);
    const { queued, running } = jobs.list();
    for (const job of [...queued, ...running]) if (job.type !== 'inbox') jobs.cancel(job.id);
    await jobs.waitForRunning(FIELD_CHANGE_WAIT_MS);
    if (jobs.list().running.some((job) => job.type !== 'inbox')) {
      throw new UserError('A job is still finishing its current step. Sending is paused; try again in a minute.');
    }
    await switchField(next);
    const activeCities = await prisma.city.count({ where: { active: true } });
    // Search again for the new kind of company, then score everything (new and known) for it.
    const started = activeCities > 0 ? [startDiscover({}), startScore({})].map((job) => job.label) : [];
    return { saved: true, started };
  });

  // Gmail, your name and your resume: kept in this computer's .env, so only a page open on this computer may
  // change them (another site could otherwise point its own name here).
  void app.register(async (scope) => {
    scope.addHook('onRequest', async (request) => {
      if (!LOCAL_HOST.test(request.hostname)) throw new UserError('Open the app at http://localhost to change these settings.');
    });
    scope.addContentTypeParser('application/pdf', { parseAs: 'buffer', bodyLimit: MAX_RESUME_MB * 1024 * 1024 }, (_request, body, done) => done(null, body));

    scope.get('/api/settings', async () => settingsView());

    scope.put('/api/settings/name', async (request) => {
      await saveSettings({ SENDER_NAME: z.object({ name: senderName }).parse(request.body).name });
      return settingsView();
    });

    // Saved only once a login with it works; nothing is sent.
    scope.put('/api/settings/gmail', async (request) => {
      const { user, password } = z.object({ user: z.string().trim().toLowerCase().pipe(z.email('enter your Gmail address')), password: z.string().max(100).default('') }).parse(request.body);
      await connectGmail(user, password);
      return settingsView();
    });

    scope.put('/api/settings/resume', { bodyLimit: MAX_RESUME_MB * 1024 * 1024 }, async (request) => {
      const { kind } = z.object({ kind: z.enum(['internship', 'job']).default('internship') }).parse(request.query);
      if (!Buffer.isBuffer(request.body)) throw new UserError('Upload a PDF.');
      await saveResume(kind, request.body);
      return settingsView();
    });

    scope.put('/api/settings/sending', async (request) => {
      const { live } = z.object({ live: z.boolean() }).parse(request.body);
      if (live) {
        const issues = await sendingSetupIssues();
        if (issues.length > 0) throw new UserError(`Before real sending: ${issues.join(' ')}`);
      }
      await saveSettings({ DRY_RUN: live ? 'false' : 'true' });
      return settingsView();
    });
  });

  // ─── Importing a list ─────────────────────────────────────────────────────

  // The CSV comes as the request body (no form parsing needed); it's saved under data/imports and read
  // by a discover job of the "list" source.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_IMPORT_MB * 1024 * 1024 }, (_request, body, done) => done(null, body));
    scope.post('/api/import/list', { bodyLimit: MAX_IMPORT_MB * 1024 * 1024 }, async (request, reply) => {
      const { name, product } = z
        .object({ name: z.string().default('startups.csv'), product: z.stringbool().default(false) })
        .parse(request.query);
      const data = request.body as Buffer | null | undefined;
      if (!data || data.toString('latin1', 0, 1024).trim() === '') throw new UserError('The file is empty.');
      const stem = parsePath(name).name.replace(/[^\w.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80) || 'startups';
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const file = `${stamp}-${stem}.csv`;
      await mkdir(importsDir, { recursive: true });
      await writeFile(join(importsDir, file), data);
      const job = startDiscover({ source: 'list', file, product: product || undefined });
      return reply.status(202).send({ ...job, waitingFor: jobs.waitingFor(job.id) });
    });
  });

  // ─── Autopilot ────────────────────────────────────────────────────────────

  if (autopilot) {
    autopilot.bind(startFromBody, resumeInterrupted);
    app.get('/api/autopilot', async () => autopilot.status());
    app.patch('/api/autopilot', async (request) => {
      const body = z.object({ enabled: z.boolean().optional(), sendingPaused: z.boolean().optional() }).parse(request.body);
      if (body.enabled !== undefined) autopilot.setEnabled(body.enabled);
      if (body.sendingPaused !== undefined) {
        await autopilot.setSendingPaused(body.sendingPaused);
        if (body.sendingPaused) {
          // A run under way stops after the email it is on; one still waiting never starts.
          const { queued, running } = jobs.list();
          for (const job of [...queued, ...running]) if (job.type === 'send') jobs.cancel(job.id);
        }
      }
      return autopilot.status();
    });
  }
}
