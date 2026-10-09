import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { COMPANY_KINDS, SOFTWARE_KINDS } from '../config/fitCheck.js';
import { SCORE_POINTS } from '../config/keywords.js';
import { prisma, type Prisma } from '../db/client.js';
import { findCityByName } from '../services/cities.js';
import { checkFit, fitTextHash, hasFitText, inFitCheckRange, parseStoredVerdict, withFitVerdict, withoutFitItems, type FitVerdict } from '../services/fitCheck.js';
import { ollamaStatus } from '../services/ollama.js';
import { parseBreakdown, saveScore } from '../services/rescore.js';
import { scoreTotals } from '../services/scorer.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';

const log = createLogger('fit-check');

/** After this many failures in a row the run stops: Ollama is down or the model can't follow the format. */
const MAX_CONSECUTIVE_FAILURES = 3;

export interface FitCheckOptions {
  /** Only this city (default: all active cities, plus companies without a city). */
  city?: string;
  limit?: number;
  /** Ask again even where a verdict for the same site text exists. */
  force?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: FitCheckProgress) => void;
}

export type FitCheckProgress =
  | { type: 'start'; total: number; model: string }
  | { type: 'company'; done: number; total: number; company: string; verdict: FitVerdict; before: number; after: number }
  | { type: 'failed'; done: number; total: number; company: string; reason: string };

export interface FitCheckSummary {
  checked: number;
  software: number;
  notSoftware: number;
  unclear: number;
  failed: number;
  /** Companies that went above or below MIN_SCORE because of the verdict. */
  nowQualified: number;
  noLongerQualified: number;
  durationSec: number;
}

/**
 * Companies worth a verdict: scored, with site text, and near or above MIN_SCORE without any AI points.
 * The SQL bound is loose (an earlier verdict may have moved the score); the exact check is in memory.
 */
async function companiesToCheck(options: FitCheckOptions) {
  const loosestScore = env.MIN_SCORE - SCORE_POINTS.aiBuildsSoftware + Math.min(0, SCORE_POINTS.aiNotSoftwareCompany);
  const where: Prisma.CompanyWhereInput = {
    enrichedAt: { not: null },
    score: { gte: loosestScore },
    OR: [{ homepageText: { not: null } }, { description: { not: null } }],
  };
  if (options.city) {
    const city = await findCityByName(options.city);
    if (!city) throw new UserError(`"${options.city}" isn't a saved city. Run \`npm run city:list\`.`);
    where.cityId = city.id;
  } else {
    where.AND = [{ OR: [{ city: { active: true } }, { cityId: null }] }];
  }
  const companies = await prisma.company.findMany({ where, orderBy: [{ score: 'desc' }, { id: 'asc' }] });
  const due = companies.filter((company) => {
    if (!hasFitText(company)) return false;
    if (!inFitCheckRange(scoreTotals(withoutFitItems(parseBreakdown(company.scoreBreakdown))).score)) return false;
    const previous = parseStoredVerdict(company.fitCheck);
    return options.force || !previous || previous.textHash !== fitTextHash(company);
  });
  return options.limit ? due.slice(0, options.limit) : due;
}

/** Asks the local model what each company near or above MIN_SCORE does, and updates its score. */
export async function fitCheck(options: FitCheckOptions = {}): Promise<FitCheckSummary> {
  const started = Date.now();
  const status = await ollamaStatus();
  if (status.problem) throw new UserError(status.problem);
  const signal = options.signal ?? shutdownSignal;

  const companies = await companiesToCheck(options);
  const total = companies.length;
  options.onProgress?.({ type: 'start', total, model: status.model });
  log.info(`${total} companies to check with ${status.model}`);

  const summary: FitCheckSummary = { checked: 0, software: 0, notSoftware: 0, unclear: 0, failed: 0, nowQualified: 0, noLongerQualified: 0, durationSec: 0 };
  let consecutiveFailures = 0;

  for (const company of companies) {
    if (signal.aborted) break;
    const done = () => summary.checked + summary.failed;
    try {
      const verdict = await checkFit(company);
      consecutiveFailures = 0;
      const before = company.score;
      const { score } = await saveScore(company.id, withFitVerdict(parseBreakdown(company.scoreBreakdown), verdict), {
        fitCheck: verdict as unknown as Prisma.InputJsonValue,
      });
      summary.checked++;
      if (SOFTWARE_KINDS.includes(verdict.kind)) summary.software++;
      else if (verdict.kind === 'unclear') summary.unclear++;
      else summary.notSoftware++;
      if (before < env.MIN_SCORE && score >= env.MIN_SCORE) summary.nowQualified++;
      if (before >= env.MIN_SCORE && score < env.MIN_SCORE) summary.noLongerQualified++;
      options.onProgress?.({ type: 'company', done: done(), total, company: company.name, verdict, before, after: score });
      log.debug({ company: company.name, kind: verdict.kind, before, after: score }, verdict.reason);
    } catch (error) {
      summary.failed++;
      consecutiveFailures++;
      options.onProgress?.({ type: 'failed', done: done(), total, company: company.name, reason: errorMessage(error) });
      log.warn({ company: company.name, reason: errorMessage(error) }, 'Fit check failed');
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        log.error(`Stopping: ${consecutiveFailures} fit checks failed in a row. Is Ollama still running?`);
        break;
      }
    }
  }

  summary.durationSec = Math.round((Date.now() - started) / 1000);
  return summary;
}

/** "builds software for clients" etc., for logs. */
export const kindLabel = (verdict: FitVerdict): string => COMPANY_KINDS[verdict.kind];

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run fitcheck                         ask the local model what each company near or above MIN_SCORE does
  npm run fitcheck -- --city "Pune"        one city
  npm run fitcheck -- --limit 20           at most 20 companies
  npm run fitcheck -- --force              ask again even when the site text hasn't changed

Needs Ollama (see README). Scoring runs the same check automatically while Ollama is running;
this command catches up on companies scored before it was.`;

function parseCli(): FitCheckOptions | null {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        city: { type: 'string' },
        limit: { type: 'string' },
        force: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
  const { city, limit, force, help } = parsed.values;
  if (help) return null;
  const limitNumber = limit === undefined ? undefined : Number(limit);
  if (limitNumber !== undefined && (!Number.isInteger(limitNumber) || limitNumber < 1)) {
    throw new UserError(`--limit must be a positive whole number (got "${limit}").`);
  }
  return { city, limit: limitNumber, force };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    const summary = await fitCheck({
      ...options,
      onProgress: (event) => {
        if (event.type === 'company') {
          const change = event.before === event.after ? `${event.after}` : `${event.before} -> ${event.after}`;
          console.log(`[${event.done}/${event.total}] ${event.company} (${change}): ${kindLabel(event.verdict)}. ${event.verdict.reason}`);
        }
      },
    });
    console.log(`\n${renderTable([{ ...summary }])}`);
  });
}
