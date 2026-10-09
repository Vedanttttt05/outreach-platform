import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { COMPANY_KINDS, FIT_CHECK_SYSTEM_PROMPT, FIT_CHECK_TEXT_CHARS, SOFTWARE_KINDS, type CompanyKind } from '../config/fitCheck.js';
import { SCORE_POINTS } from '../config/keywords.js';
import type { Company, Prisma } from '../db/client.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { shortCompanyName } from '../utils/normalize.js';
import { generate } from './ollama.js';
import { scoreItem, type ScoreItem } from './scorer.js';

const log = createLogger('fit-check');

/** What the model reads about a company. */
export type FitFacts = Pick<Company, 'name' | 'domain' | 'description' | 'homepageText' | 'matchedKeywords'>;

/** The model's verdict, stored as Company.fitCheck. */
export interface FitVerdict {
  kind: CompanyKind;
  backendWork: boolean;
  reason: string;
  model: string;
  /** Hash of the text it was based on: a site whose text changed gets checked again. */
  textHash: string;
  checkedAt: string;
}

const KIND_NAMES = Object.keys(COMPANY_KINDS) as [CompanyKind, ...CompanyKind[]];

const answerSchema = z.object({
  kind: z.enum(KIND_NAMES),
  backendWork: z.boolean(),
  reason: z.string().trim().max(500),
});

const verdictSchema = answerSchema.extend({ model: z.string(), textHash: z.string(), checkedAt: z.string() });

/** Ollama structured output: the answer must be this JSON object. */
const ANSWER_FORMAT = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: KIND_NAMES },
    backendWork: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: ['kind', 'backendWork', 'reason'],
};

export const fitTextHash = (facts: Pick<FitFacts, 'description' | 'homepageText'>): string =>
  createHash('sha1').update(`${facts.description ?? ''}\n${facts.homepageText ?? ''}`).digest('hex').slice(0, 16);

/** Whether there's any text to judge. */
export const hasFitText = (facts: Pick<FitFacts, 'description' | 'homepageText'>): boolean =>
  Boolean(facts.homepageText?.trim() || facts.description?.trim());

/** Worth asking the model: companies that qualify without its verdict, or would with its bonus. */
export const inFitCheckRange = (scoreWithoutAi: number): boolean => scoreWithoutAi + SCORE_POINTS.aiBuildsSoftware >= env.MIN_SCORE;

export function parseStoredVerdict(value: unknown): FitVerdict | null {
  const parsed = verdictSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function buildFitPrompt(facts: FitFacts): string {
  const keywords = facts.matchedKeywords.filter((k) => k !== 'Internships');
  return [
    `Company: ${shortCompanyName(facts.name)}`,
    facts.domain ? `Website: ${facts.domain}` : null,
    facts.description ? `Description: ${facts.description.replace(/\s+/g, ' ').trim()}` : null,
    keywords.length > 0 ? `Keywords found on the site: ${keywords.join(', ')}` : null,
    facts.homepageText ? `Homepage text (truncated):\n${facts.homepageText.slice(0, FIT_CHECK_TEXT_CHARS)}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join('\n');
}

/** Reads the model's JSON answer; throws when it doesn't follow the format. */
export function parseFitAnswer(raw: string): Pick<FitVerdict, 'kind' | 'backendWork' | 'reason'> {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error(`answer isn't JSON: ${text.slice(0, 80)}`);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error(`answer isn't valid JSON: ${json.slice(0, 80)}`);
  }
  const parsed = answerSchema.safeParse(value);
  if (!parsed.success) throw new Error(`unexpected answer: ${json.slice(0, 120)}`);
  return { ...parsed.data, reason: parsed.data.reason.replace(/\s+/g, ' ').slice(0, 200) };
}

/** Asks the local model what the company does. */
export async function checkFit(facts: FitFacts): Promise<FitVerdict> {
  const raw = await generate({
    system: FIT_CHECK_SYSTEM_PROMPT,
    prompt: buildFitPrompt(facts),
    temperature: 0,
    maxTokens: 150,
    format: ANSWER_FORMAT,
  });
  return { ...parseFitAnswer(raw), model: env.OLLAMA_MODEL, textHash: fitTextHash(facts), checkedAt: new Date().toISOString() };
}

const AI_RULES = new Set<string>(['aiBuildsSoftware', 'aiNotSoftwareCompany']);
const isFitItem = (item: ScoreItem) => (item.key ? AI_RULES.has(item.key) : item.rule.startsWith('AI check'));

/** The breakdown item a verdict adds, or null when it changes nothing (unclear, or no backend work seen). */
export function fitScoreItem(verdict: Pick<FitVerdict, 'kind' | 'backendWork' | 'reason'>): ScoreItem | null {
  if (SOFTWARE_KINDS.includes(verdict.kind)) return verdict.backendWork ? scoreItem('aiBuildsSoftware', verdict.reason) : null;
  // "A marketing agency" that also "writes server-side code" contradicts itself: treat it as unclear.
  if (verdict.kind === 'unclear' || verdict.backendWork) return null;
  return scoreItem('aiNotSoftwareCompany', `${COMPANY_KINDS[verdict.kind]}: ${verdict.reason}`);
}

/** Builds its own product: listed as one (YC), or the AI check says so. */
export const isProductCompany = (company: { productCompany: boolean; fitCheck: unknown }): boolean =>
  company.productCompany || parseStoredVerdict(company.fitCheck)?.kind === 'software_products';

/** Prisma filter for isProductCompany. */
export const PRODUCT_COMPANY_WHERE = {
  OR: [{ productCompany: true }, { fitCheck: { path: ['kind'], equals: 'software_products' } }],
} satisfies Prisma.CompanyWhereInput;

export const withoutFitItems = (breakdown: readonly ScoreItem[]): ScoreItem[] => breakdown.filter((item) => !isFitItem(item));

/** The breakdown with its AI item replaced by this verdict's (removed for null). */
export function withFitVerdict(breakdown: readonly ScoreItem[], verdict: FitVerdict | null): ScoreItem[] {
  const item = verdict ? fitScoreItem(verdict) : null;
  return [...withoutFitItems(breakdown), ...(item ? [item] : [])];
}

/** After this many failures in a row (Ollama crashed or keeps timing out), a run stops asking. */
const MAX_CONSECUTIVE_FAILURES = 3;

/**
 * Fit checks during a scoring run: reuses a stored verdict while the site's text is unchanged, asks
 * the model otherwise, and gives up for the rest of the run after repeated failures.
 */
export class FitChecker {
  private failures = 0;

  constructor(private enabled: boolean) {}

  get active(): boolean {
    return this.enabled;
  }

  async verdictFor(facts: FitFacts, stored: unknown, scoreWithoutAi: number): Promise<FitVerdict | null> {
    if (!hasFitText(facts) || !inFitCheckRange(scoreWithoutAi)) return null;
    const previous = parseStoredVerdict(stored);
    if (previous && previous.textHash === fitTextHash(facts)) return previous;
    if (!this.enabled) return previous;
    try {
      const verdict = await checkFit(facts);
      this.failures = 0;
      return verdict;
    } catch (error) {
      this.failures++;
      log.warn({ company: facts.name, reason: errorMessage(error) }, 'Fit check failed');
      if (this.failures >= MAX_CONSECUTIVE_FAILURES) {
        this.enabled = false;
        log.warn(`Fit check failed ${this.failures} times in a row; skipping it for the rest of this run`);
      }
      return previous;
    }
  }
}
