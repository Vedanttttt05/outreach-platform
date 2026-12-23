import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { prisma, type Prisma } from '../db/client.js';
import { activeField } from '../services/activeProfile.js';
import { findCityByName } from '../services/cities.js';
import { enrichCompany, RETRY_UNREACHABLE_WHERE, uncheckedWhere, type EnrichmentOutcome } from '../services/enrichment.js';
import { FitChecker } from '../services/fitCheck.js';
import { MailboxChecker } from '../services/mailboxCheck.js';
import { ollamaStatus } from '../services/ollama.js';
import { recalculateScores, type RecalculateSummary } from '../services/rescore.js';
import { loadProfile } from '../services/profile.js';
import { withDbRetry } from '../utils/dbRetry.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { OfflineError } from '../utils/network.js';
import { runPool } from '../utils/pool.js';
import { renderTable } from '../utils/table.js';
import { fitCheck } from './fitcheck.js';

const log = createLogger('enrich');

/**
 * Sites are crawled in parallel; each site still gets at most one request a second. At 32 the share
 * of homepages timing out tripled (2.5% to 6.8%), so it stays below that.
 */
export const DEFAULT_CONCURRENCY = 24;
/** Homepages that timed out get one more try at the end of a run, a few at a time. */
const RETRY_CONCURRENCY = 6;
const isTimeout = (outcome: EnrichmentOutcome) => outcome.pagesCrawled === 0 && /timeout|timed out|aborted/i.test(outcome.error ?? '');

export interface EnrichOptions {
  /** Only this city (default: all active cities, plus imported companies without a city). */
  city?: string;
  /** Only these companies (re-scoring from the UI). Implies force. */
  companyIds?: number[];
  /** Stop after this many companies. */
  limit?: number;
  /** Re-enrich companies that were already enriched. */
  force?: boolean;
  /** Only re-score companies that already scored at least this (e.g. after changing scoring rules). */
  minScore?: number;
  /** Only re-score companies whose fit score is at least this (e.g. to collect LinkedIn links). */
  minFit?: number;
  /** Re-read companies whose homepage couldn't be reached last time (timeouts, resets). */
  retryUnreachable?: boolean;
  /** Read again every site read before, for what newer rules look for (product signs...). */
  reread?: boolean;
  /** Only read again the sites never checked for what the company is, the best first. Keeps every contact, never uses Hunter. */
  unchecked?: boolean;
  /** False: no Hunter lookups in this run. */
  useHunter?: boolean;
  concurrency?: number;
  /**
   * Ask the local model about each company as it's scored (one at a time on the GPU). Off by default:
   * bulk runs leave it to the AI check afterwards (`npm run fitcheck`), so crawling never waits for it.
   */
  aiCheck?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: EnrichProgress) => void;
}

export type EnrichProgress =
  | { type: 'start'; total: number; fitCheck: boolean }
  | { type: 'company'; done: number; total: number; outcome: EnrichmentOutcome }
  | { type: 'failed'; done: number; total: number; company: string; reason: string };

export interface EnrichSummary {
  processed: number;
  qualified: number;
  belowMinScore: number;
  failed: number;
  leadsCreated: number;
  leadsByConfidence: Record<'HIGH' | 'MEDIUM' | 'LOW', number>;
  scoreDistribution: Record<string, number>;
  durationSec: number;
}

const scoreBucket = (score: number) => (score <= 0 ? '≤0' : score >= 7 ? '7+' : String(score));

/** What makes a company part of this run, wherever it is. */
function whichCompanies(options: EnrichOptions): Prisma.CompanyWhereInput {
  if (options.unchecked) {
    if (!activeField().targeting) throw new UserError('Your field doesn’t tell product companies from agencies, so there’s nothing to check.');
    return uncheckedWhere();
  }
  if (options.retryUnreachable) return RETRY_UNREACHABLE_WHERE;
  if (options.reread) return { homepageText: { not: null } };
  if (options.minScore !== undefined || options.minFit !== undefined) {
    return {
      enrichedAt: { not: null },
      ...(options.minScore !== undefined ? { score: { gte: options.minScore } } : {}),
      ...(options.minFit !== undefined ? { fitScore: { gte: options.minFit } } : {}),
    };
  }
  return options.force ? {} : { enrichedAt: null };
}

async function companiesToEnrich(options: EnrichOptions) {
  if (options.companyIds) return prisma.company.findMany({ where: { id: { in: options.companyIds } } });
  let where: Prisma.CompanyWhereInput = { OR: [{ city: { active: true } }, { cityId: null }] };
  if (options.city) {
    const city = await findCityByName(options.city);
    if (!city) throw new UserError(`"${options.city}" isn't a saved city. Run \`npm run city:list\`.`);
    where = { cityId: city.id };
  }
  return prisma.company.findMany({
    where: { AND: [whichCompanies(options), where] },
    // Companies with a known website first: they're the ones that can be scored.
    orderBy: options.unchecked ? [{ score: 'desc' }, { id: 'asc' }] : [{ website: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    take: options.limit,
  });
}

/** Crawls, scores and creates leads for every company that hasn't been enriched yet. */
export async function enrich(options: EnrichOptions = {}): Promise<EnrichSummary> {
  const started = Date.now();
  const companies = await companiesToEnrich(options);
  const total = companies.length;
  // The fit check only runs when the local model is there; scoring works the same without it.
  const ollama = options.aiCheck && total > 0 ? await ollamaStatus() : null;
  // Without the model, a company keeps its earlier verdict while its site text is unchanged.
  const fitChecker = new FitChecker(ollama?.problem === null);
  options.onProgress?.({ type: 'start', total, fitCheck: fitChecker.active });
  log.info(`Enriching ${total} companies (${options.concurrency ?? DEFAULT_CONCURRENCY} in parallel)...`);
  if (ollama?.problem === null) log.info(`Companies near or above MIN_SCORE also get a fit check by ${ollama.model}`);

  const checker = env.MAILBOX_CHECKS ? new MailboxChecker() : null;
  const summary: EnrichSummary = {
    processed: 0,
    qualified: 0,
    belowMinScore: 0,
    failed: 0,
    leadsCreated: 0,
    leadsByConfidence: { HIGH: 0, MEDIUM: 0, LOW: 0 },
    scoreDistribution: {},
    durationSec: 0,
  };
  // A connection that stays down stops the whole run; the companies left are picked up next time.
  const offline = new AbortController();
  const signal = AbortSignal.any([options.signal ?? shutdownSignal, offline.signal]);

  // Homepages that timed out wait for a second, gentler try at the end (a slow site isn't a dead one).
  const timedOut: typeof companies = [];
  const scoreOne = async (company: (typeof companies)[number], lastTry: boolean) => {
    try {
      // A dropped database connection gets one more try (the crawl is repeated; nothing was saved).
      const outcome = await withDbRetry(() =>
        enrichCompany(company, { fitChecker, signal, useHunter: options.unchecked ? false : options.useHunter, keepContacts: options.unchecked, checker }),
      );
      if (!lastTry && isTimeout(outcome)) {
        timedOut.push(company);
        return;
      }
      summary.processed++;
      if (outcome.qualified) summary.qualified++;
      else summary.belowMinScore++;
      summary.leadsCreated += outcome.leadsCreated.length;
      for (const lead of outcome.leadsCreated) summary.leadsByConfidence[lead.confidence]++;
      const bucket = scoreBucket(outcome.score);
      summary.scoreDistribution[bucket] = (summary.scoreDistribution[bucket] ?? 0) + 1;
      options.onProgress?.({ type: 'company', done: summary.processed + summary.failed, total, outcome });
      log.debug({ company: outcome.name, score: outcome.score, leads: outcome.leadsCreated.length }, 'Enriched');
    } catch (error) {
      if (error instanceof OfflineError) {
        if (!offline.signal.aborted) offline.abort(error);
        return;
      }
      // Cancelled while waiting for the connection: not this company's failure.
      if (signal.aborted) return;
      summary.failed++;
      options.onProgress?.({ type: 'failed', done: summary.processed + summary.failed, total, company: company.name, reason: errorMessage(error) });
      log.warn({ company: company.name, reason: errorMessage(error) }, 'Enrichment failed');
    }
    const done = summary.processed + summary.failed;
    if (done % 25 === 0) log.info(`${done}/${total} enriched, ${summary.qualified} qualify (score >= ${env.MIN_SCORE})`);
  };

  await runPool(companies, options.concurrency ?? DEFAULT_CONCURRENCY, (company) => scoreOne(company, false), signal);
  if (timedOut.length > 0 && !signal.aborted) {
    log.info(`Second try for ${timedOut.length} homepages that timed out, ${RETRY_CONCURRENCY} at a time`);
    await runPool(timedOut, RETRY_CONCURRENCY, (company) => scoreOne(company, true), signal);
  }

  summary.durationSec = Math.round((Date.now() - started) / 1000);
  if (offline.signal.aborted) {
    log.info(`Before the connection dropped: ${summary.processed} companies scored, ${summary.qualified} qualify`);
    throw offline.signal.reason as OfflineError;
  }
  return summary;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run enrich                               every un-enriched company in active cities
  npm run enrich -- --city "Navi Mumbai"       one city
  npm run enrich -- --limit 50                 at most 50 companies (best for a first look)
  npm run enrich -- --force                    re-enrich companies that were already done
  npm run enrich -- --min-score 5              re-score only companies that scored 5+ (after rule changes)
  npm run enrich -- --min-fit 3                re-score companies that fit (your kind of work found), e.g. to
                                               collect LinkedIn links for companies scored before that existed
  npm run enrich -- --recalculate              apply changed SCORE_POINTS / MIN_SCORE to scored companies,
                                               without reading their sites again (takes seconds)
  npm run enrich -- --concurrency 20           sites crawled in parallel (default ${DEFAULT_CONCURRENCY})
  npm run enrich -- --no-ai                    skip the AI check that follows scoring when Ollama is up
  npm run enrich -- --retry-unreachable        read again the sites whose homepage couldn't be reached
  npm run enrich -- --reread                   read every site read before again (for newer rules, such as product signs)
  npm run enrich -- --unchecked                read again the sites never checked for whether it's a product company
                                               or an agency, the best first (add --limit 50 for a first look)
  npm run enrich -- --no-hunter                no Hunter lookups in this run`;

/** Runs `recalculateScores` for one city (by name) or all of them. */
export async function recalculate(city?: string): Promise<RecalculateSummary> {
  let cityId: number | undefined;
  if (city) {
    const found = await findCityByName(city);
    if (!found) throw new UserError(`"${city}" isn't a saved city. Run \`npm run city:list\`.`);
    cityId = found.id;
  }
  return recalculateScores(cityId);
}

function parseCli(): (EnrichOptions & { recalculate?: boolean; noAi?: boolean }) | null {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        city: { type: 'string' },
        limit: { type: 'string' },
        force: { type: 'boolean' },
        'min-score': { type: 'string' },
        'min-fit': { type: 'string' },
        recalculate: { type: 'boolean' },
        concurrency: { type: 'string' },
        'no-ai': { type: 'boolean' },
        'retry-unreachable': { type: 'boolean' },
        reread: { type: 'boolean' },
        unchecked: { type: 'boolean' },
        'no-hunter': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
  const { city, limit, force, concurrency, help, recalculate } = parsed.values;
  const minScoreRaw = parsed.values['min-score'];
  if (help) return null;
  if (recalculate) return { city, recalculate };
  const positiveInt = (raw: string | undefined, flag: string) => {
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new UserError(`${flag} must be a positive whole number (got "${raw}").`);
    return n;
  };
  const wholeNumber = (raw: string | undefined, flag: string) => {
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n)) throw new UserError(`${flag} must be a whole number (got "${raw}").`);
    return n;
  };
  return {
    city,
    limit: positiveInt(limit, '--limit'),
    force,
    minScore: wholeNumber(minScoreRaw, '--min-score'),
    minFit: wholeNumber(parsed.values['min-fit'], '--min-fit'),
    concurrency: positiveInt(concurrency, '--concurrency'),
    noAi: parsed.values['no-ai'],
    retryUnreachable: parsed.values['retry-unreachable'],
    reread: parsed.values.reread,
    unchecked: parsed.values.unchecked,
    useHunter: !parsed.values['no-hunter'],
  };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    if (options.recalculate) {
      const result = await recalculate(options.city);
      console.log(`\n${renderTable([{ ...result }])}`);
      log.info(`Qualified (score >= ${env.MIN_SCORE}): ${result.qualifiedBefore} before, ${result.qualifiedAfter} now`);
      return;
    }
    const summary = await enrich(options);
    console.log(
      `\n${renderTable([
        {
          processed: summary.processed,
          qualified: summary.qualified,
          belowMinScore: summary.belowMinScore,
          failed: summary.failed,
          leads: summary.leadsCreated,
          high: summary.leadsByConfidence.HIGH,
          medium: summary.leadsByConfidence.MEDIUM,
          low: summary.leadsByConfidence.LOW,
          seconds: summary.durationSec,
        },
      ])}`,
    );
    const distribution = Object.entries(summary.scoreDistribution)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([score, n]) => `${score}: ${n}`)
      .join('  ');
    log.info(`Score distribution: ${distribution || '-'} (MIN_SCORE=${env.MIN_SCORE})`);

    // The AI check for what was just scored, now that crawling is done.
    if (options.noAi || summary.processed === 0) return;
    const ollama = await ollamaStatus();
    if (ollama.problem) {
      log.info(`Skipped the AI check: ${ollama.problem}. Run \`npm run fitcheck\` later.`);
      return;
    }
    log.info('AI check of the companies near or above MIN_SCORE...');
    const checked = await fitCheck({ city: options.city });
    console.log(
      `\n${renderTable([
        {
          aiChecked: checked.checked,
          fitting: checked.fitting,
          notFitting: checked.notFitting,
          nowQualified: checked.nowQualified,
          noLongerQualified: checked.noLongerQualified,
          seconds: checked.durationSec,
        },
      ])}`,
    );
  });
}
