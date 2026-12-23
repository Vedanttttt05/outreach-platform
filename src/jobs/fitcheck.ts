import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { SCORE_POINTS } from '../config/keywords.js';
import { Prisma, prisma } from '../db/client.js';
import { activeField } from '../services/activeProfile.js';
import { loadProfile } from '../services/profile.js';
import { findCityByName } from '../services/cities.js';
import { companyTypeOf, withoutClientWork, withTypeItems } from '../services/companyType.js';
import {
  checkFit,
  fitTextHash,
  hasFitText,
  isGoodKind,
  isOutdated,
  kindLabel,
  parseStoredVerdict,
  verdictColumns,
  withFitVerdict,
  withoutFitItems,
  worthChecking,
  type FitVerdict,
} from '../services/fitCheck.js';
import { OLLAMA_OUTAGE_WAIT_MS, ollamaStatus, waitForOllama } from '../services/ollama.js';
import { parseStoredSignals } from '../services/productSignals.js';
import { parseBreakdown, saveScore } from '../services/rescore.js';
import { scoreTotals, withPickItem, withSizeItem } from '../services/scorer.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';

const log = createLogger('fit-check');

/** After this many answers in a row that don't follow the format (Ollama itself answering), the run stops. */
const MAX_CONSECUTIVE_FAILURES = 5;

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
  | { type: 'failed'; done: number; total: number; company: string; reason: string }
  | { type: 'waiting'; company: string; reason: string };

export interface FitCheckSummary {
  checked: number;
  /** Companies that do your kind of work. */
  fitting: number;
  /** Of those, companies selling a product of their own (named on their site). */
  products: number;
  notFitting: number;
  unclear: number;
  failed: number;
  /** Companies that went above or below MIN_SCORE because of the verdict. */
  nowQualified: number;
  noLongerQualified: number;
  /** Why the run ended before checking every company (Ollama stayed away...), or null. */
  stoppedBecause: string | null;
  durationSec: number;
}

/**
 * Companies worth a verdict: scored, with site text, and near or above MIN_SCORE without any AI points,
 * or with a site that looks like a product's. The SQL bound is loose (an earlier verdict may have moved the score); the exact check is in memory.
 */
async function companiesToCheck(options: FitCheckOptions) {
  const clientWork = activeField().targeting?.points.clientWork ?? 0;
  const loosestScore = env.MIN_SCORE - SCORE_POINTS.aiBuildsSoftware + Math.min(0, SCORE_POINTS.aiNotSoftwareCompany) + Math.min(0, clientWork);
  const where: Prisma.CompanyWhereInput = {
    enrichedAt: { not: null },
    AND: [
      { OR: [{ score: { gte: loosestScore } }, { productSignals: { path: ['product', '0'], not: Prisma.AnyNull } }] },
      { OR: [{ homepageText: { not: null } }, { description: { not: null } }] },
    ],
  };
  if (options.city) {
    const city = await findCityByName(options.city);
    if (!city) throw new UserError(`"${options.city}" isn't a saved city. Run \`npm run city:list\`.`);
    where.cityId = city.id;
  } else {
    where.OR = [{ city: { active: true } }, { cityId: null }];
  }
  const companies = await prisma.company.findMany({ where, orderBy: [{ score: 'desc' }, { id: 'asc' }] });
  const due = companies.filter((company) => {
    if (!hasFitText(company)) return false;
    const { score } = scoreTotals(withoutClientWork(withoutFitItems(parseBreakdown(company.scoreBreakdown))));
    if (!worthChecking(score, parseStoredSignals(company.productSignals))) return false;
    const previous = parseStoredVerdict(company.fitCheck);
    return options.force || !previous || isOutdated(previous) || previous.textHash !== fitTextHash(company);
  });
  return options.limit ? due.slice(0, options.limit) : due;
}

/**
 * Asks the local model what each company near or above MIN_SCORE does, and updates its score. When
 * Ollama stops answering partway, the run waits for it, then carries on (or stops if it stays away).
 */
export async function fitCheck(options: FitCheckOptions = {}): Promise<FitCheckSummary> {
  const started = Date.now();
  const status = await ollamaStatus();
  if (status.problem) throw new UserError(status.problem);
  const signal = options.signal ?? shutdownSignal;

  const companies = await companiesToCheck(options);
  const total = companies.length;
  options.onProgress?.({ type: 'start', total, model: status.model });
  log.info(`${total} companies to check with ${status.model}`);

  const summary: FitCheckSummary = {
    checked: 0,
    fitting: 0,
    products: 0,
    notFitting: 0,
    unclear: 0,
    failed: 0,
    nowQualified: 0,
    noLongerQualified: 0,
    stoppedBecause: null,
    durationSec: 0,
  };
  let consecutiveFailures = 0;
  const done = () => summary.checked + summary.failed;

  /** The verdict, waiting for Ollama once if it's gone; null when it stays away (the run stops). */
  const ask = async (company: (typeof companies)[number]): Promise<FitVerdict | null> => {
    try {
      return await checkFit(company);
    } catch (error) {
      if ((await ollamaStatus()).problem === null) throw error; // Ollama answers: the answer itself was bad
      log.warn({ company: company.name, reason: errorMessage(error) }, `Ollama stopped answering; waiting up to ${OLLAMA_OUTAGE_WAIT_MS / 60_000} minutes`);
      options.onProgress?.({ type: 'waiting', company: company.name, reason: errorMessage(error) });
      if (!(await waitForOllama(signal))) {
        if (!signal.aborted) {
          summary.stoppedBecause = `Stopped: Ollama stopped answering (${errorMessage(error)}). ${total - done()} companies were left unchecked; run this again once Ollama is back.`;
          log.warn(summary.stoppedBecause);
        }
        return null;
      }
      return checkFit(company);
    }
  };

  for (const company of companies) {
    if (signal.aborted) break;
    try {
      const verdict = await ask(company);
      if (!verdict) break;
      consecutiveFailures = 0;
      const before = company.score;
      const signals = parseStoredSignals(company.productSignals);
      const columns = verdictColumns(verdict, signals);
      const companyType = companyTypeOf({ ...company, ...columns }, { signals, kind: verdict.kind });
      const sized = withSizeItem(withFitVerdict(parseBreakdown(company.scoreBreakdown), verdict, signals), company.domain);
      const breakdown = withPickItem(withTypeItems(sized, companyType, company, signals), company.pickedAt !== null);
      const { score } = await saveScore(company.id, breakdown, { fitCheck: verdict as unknown as Prisma.InputJsonValue, ...columns, companyType });
      summary.checked++;
      if (isGoodKind(verdict)) summary.fitting++;
      else if (verdict.kind === 'unclear') summary.unclear++;
      else summary.notFitting++;
      if (columns.productName) summary.products++;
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
        summary.stoppedBecause = `Stopped: ${consecutiveFailures} answers in a row didn't follow the format (last: ${errorMessage(error)}).`;
        log.error(summary.stoppedBecause);
        break;
      }
    }
  }

  summary.durationSec = Math.round((Date.now() - started) / 1000);
  return summary;
}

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
    await loadProfile();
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
