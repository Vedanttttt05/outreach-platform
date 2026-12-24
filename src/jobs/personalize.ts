import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { prisma, type Prisma } from '../db/client.js';
import { findCityByName } from '../services/cities.js';
import { OLLAMA_OUTAGE_WAIT_MS, ollamaStatus, waitForOllama, type OllamaStatus } from '../services/ollama.js';
import { writeOpeningLine, type OpeningLine } from '../services/personalizer.js';
import { typesFirst } from '../services/priority.js';
import { autoApprove } from '../services/review.js';
import { loadProfile } from '../services/profile.js';
import { fixSavedLines } from '../services/savedLines.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { createLogger } from '../utils/logger.js';
import { renderTable } from '../utils/table.js';

const log = createLogger('personalize');

export interface PersonalizeOptions {
  /** Only this city (default: all active cities, plus companies without a city). */
  city?: string;
  /** Stop after this many companies. */
  limit?: number;
  /** Rewrite existing lines too (never hand-written ones). */
  force?: boolean;
  /** Rewrite only rule-based lines (e.g. after installing Ollama). */
  redoFallback?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: PersonalizeProgress) => void;
}

export type PersonalizeProgress =
  | { type: 'start'; total: number; ollama: OllamaStatus }
  | { type: 'company'; done: number; total: number; company: string; result: OpeningLine; leads: number }
  | { type: 'failed'; done: number; total: number; company: string; reason: string }
  | { type: 'waiting'; company: string; reason: string };

export interface PersonalizeSummary {
  companies: number;
  leads: number;
  byOllama: number;
  byFallback: number;
  failed: number;
  autoApproved: number;
  ollama: string;
  /** Why the run ended before every company had its line (Ollama stayed away), or null. */
  stoppedBecause: string | null;
  durationSec: number;
}

/** Which of a company's queued leads get a (new) line. */
function leadsToWrite(options: PersonalizeOptions): Prisma.LeadWhereInput {
  const lineFilter: Prisma.LeadWhereInput = options.force
    ? { OR: [{ lineSource: null }, { lineSource: { not: 'MANUAL' } }] }
    : options.redoFallback
      ? { OR: [{ personalizedLine: null }, { lineSource: 'FALLBACK' }] }
      : { personalizedLine: null };
  return { AND: [{ status: 'NEW' }, lineFilter] };
}

async function companiesToPersonalize(options: PersonalizeOptions) {
  const where: Prisma.CompanyWhereInput = {
    enrichedAt: { not: null },
    score: { gte: env.MIN_SCORE },
    leads: { some: leadsToWrite(options) },
  };
  if (options.city) {
    const city = await findCityByName(options.city);
    if (!city) throw new UserError(`"${options.city}" isn't a saved city. Run \`npm run city:list\`.`);
    where.cityId = city.id;
  } else {
    where.OR = [{ city: { active: true } }, { cityId: null }];
  }
  return prisma.company.findMany({ where, orderBy: [...typesFirst(), { score: 'desc' }, { id: 'asc' }], take: options.limit });
}

/**
 * Writes opening lines for queued leads, best companies first, then applies AUTO_APPROVE_MIN_SCORE.
 * Without Ollama every line is rule-based. When Ollama stops answering partway, the run waits for it
 * and stops if it stays away: the companies left keep what they had, instead of quietly getting
 * generic lines.
 */
export async function personalize(options: PersonalizeOptions = {}): Promise<PersonalizeSummary> {
  const started = Date.now();
  const signal = options.signal ?? shutdownSignal;
  const status = await ollamaStatus();
  const useOllama = status.problem === null;
  if (useOllama) log.info(`Writing opening lines with Ollama (${status.model})`);
  else log.warn(`${status.problem}. Using the rule-based opening line instead.`);

  const fixed = await fixSavedLines(['NEW', 'READY']);
  if (fixed.length > 0) log.info(`Took the websites' capital letters out of ${fixed.length} opening lines written before`);

  const companies = await companiesToPersonalize(options);
  const total = companies.length;
  options.onProgress?.({ type: 'start', total, ollama: status });
  log.info(`${total} companies need opening lines`);

  const summary: PersonalizeSummary = {
    companies: 0,
    leads: 0,
    byOllama: 0,
    byFallback: 0,
    failed: 0,
    autoApproved: 0,
    ollama: useOllama ? status.model : 'not used',
    stoppedBecause: null,
    durationSec: 0,
  };

  for (const company of companies) {
    if (signal.aborted) break;
    const done = () => summary.companies + summary.failed;
    try {
      let result = await writeOpeningLine(company, useOllama);
      if (result.error) {
        // Ollama stopped answering (restarting, out of GPU memory): wait for it rather than settle.
        log.warn({ company: company.name, reason: result.error }, `Ollama stopped answering; waiting up to ${OLLAMA_OUTAGE_WAIT_MS / 60_000} minutes`);
        options.onProgress?.({ type: 'waiting', company: company.name, reason: result.error });
        if (await waitForOllama(signal)) result = await writeOpeningLine(company, true);
        if (result.error) {
          if (!signal.aborted) {
            summary.stoppedBecause =
              `Stopped: Ollama stopped answering (${result.error}). ${total - done()} companies were left as they were; ` +
              'run this again once Ollama is back.';
            log.warn(summary.stoppedBecause);
          }
          break;
        }
      }
      for (const reason of result.rejected) log.debug({ company: company.name }, `Rejected model answer: ${reason}`);

      const { count } = await prisma.lead.updateMany({
        where: { AND: [{ companyId: company.id }, leadsToWrite(options)] },
        data: { personalizedLine: result.line, lineSource: result.source },
      });
      summary.companies++;
      summary.leads += count;
      if (result.source === 'OLLAMA') summary.byOllama++;
      else summary.byFallback++;
      options.onProgress?.({ type: 'company', done: done(), total, company: company.name, result, leads: count });
    } catch (error) {
      summary.failed++;
      options.onProgress?.({ type: 'failed', done: done(), total, company: company.name, reason: errorMessage(error) });
      log.warn({ company: company.name, reason: errorMessage(error) }, 'Could not personalize');
    }
  }

  summary.autoApproved = await autoApprove();
  if (summary.autoApproved > 0) log.info(`Auto-approved ${summary.autoApproved} leads (AUTO_APPROVE_MIN_SCORE=${env.AUTO_APPROVE_MIN_SCORE})`);
  summary.durationSec = Math.round((Date.now() - started) / 1000);
  return summary;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run personalize                          opening lines for every queued lead without one
  npm run personalize -- --city "Pune"         one city
  npm run personalize -- --limit 20            at most 20 companies (good for checking the model's style)
  npm run personalize -- --redo-fallback       rewrite rule-based lines (after installing Ollama)
  npm run personalize -- --force               rewrite every line except ones you edited by hand`;

function parseCli(): PersonalizeOptions | null {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        city: { type: 'string' },
        limit: { type: 'string' },
        force: { type: 'boolean' },
        'redo-fallback': { type: 'boolean' },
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
  return { city, limit: limitNumber, force, redoFallback: parsed.values['redo-fallback'] };
}

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const options = parseCli();
    if (!options) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    const summary = await personalize({
      ...options,
      onProgress: (event) => {
        if (event.type === 'company') {
          const tag = event.result.source === 'OLLAMA' ? 'ollama' : 'rule';
          console.log(`[${event.done}/${event.total}] ${event.company} (${tag}): ${event.result.line}`);
        }
      },
    });
    console.log(
      `\n${renderTable([
        {
          companies: summary.companies,
          leads: summary.leads,
          ollama: summary.byOllama,
          ruleBased: summary.byFallback,
          failed: summary.failed,
          autoApproved: summary.autoApproved,
          seconds: summary.durationSec,
        },
      ])}`,
    );
    if (summary.leads > 0) log.info('Next: review and approve them with `npm run review` or on the Review page of `npm run ui`.');
  });
}
