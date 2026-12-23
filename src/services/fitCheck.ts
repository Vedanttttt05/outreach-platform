import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { FIT_CHECK_TEXT_CHARS, GENERIC_PRODUCT_WORDS } from '../config/fitCheck.js';
import { SCORE_POINTS } from '../config/keywords.js';
import type { Company, Prisma } from '../db/client.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { shortCompanyName } from '../utils/normalize.js';
import { activeField, fieldId } from './activeProfile.js';
import { generate } from './ollama.js';
import { looksLikeProduct, type ProductSignals } from './productSignals.js';
import { NOT_FOR_PRODUCTS, ruleOf, scoreItem, type ScoreItem } from './scorer.js';

const log = createLogger('fit-check');

/** What the model reads about a company. */
export type FitFacts = Pick<Company, 'name' | 'domain' | 'description' | 'homepageText' | 'matchedKeywords'>;

/** The model's verdict, stored as Company.fitCheck. */
export interface FitVerdict {
  /** One of the active field's kinds (Field.fitCheck.kinds). */
  kind: string;
  /** The company's own product, named on its site; null when it builds software for clients. */
  product: string | null;
  /** It does the kind of work you're after (backend work, for software). */
  relevantWork: boolean;
  reason: string;
  model: string;
  /** Hash of the text it was based on: a site whose text changed gets checked again. */
  textHash: string;
  checkedAt: string;
  /** The field it was asked for; verdicts from before there were others have none: software. */
  field?: string;
}

export type FitAnswer = Pick<FitVerdict, 'kind' | 'product' | 'relevantWork' | 'reason'>;

const answerFields = z.object({
  kind: z.string(),
  // Verdicts stored before products were named have none.
  product: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((value) => value || null),
  relevantWork: z.boolean(),
  reason: z.string().trim().max(500),
});

/** The software prompt, and every verdict stored before there were other fields, says "backendWork". */
const oneName = (value: unknown) =>
  typeof value === 'object' && value !== null && 'backendWork' in value ? { ...value, relevantWork: value.backendWork } : value;

const answerSchema = z.preprocess(oneName, answerFields);
const verdictSchema = z.preprocess(
  oneName,
  answerFields.extend({ model: z.string(), textHash: z.string(), checkedAt: z.string(), field: z.string().optional() }),
);

/** Ollama structured output: the answer must be this JSON object. */
const answerFormat = () => {
  const { kinds, workKey } = activeField().fitCheck;
  return {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: Object.keys(kinds) },
      product: { type: 'string' },
      [workKey]: { type: 'boolean' },
      reason: { type: 'string' },
    },
    required: ['kind', 'product', workKey, 'reason'],
  };
};

export const fitTextHash = (facts: Pick<FitFacts, 'description' | 'homepageText'>): string =>
  createHash('sha1').update(`${facts.description ?? ''}\n${facts.homepageText ?? ''}`).digest('hex').slice(0, 16);

/** Whether there's any text to judge. */
export const hasFitText = (facts: Pick<FitFacts, 'description' | 'homepageText'>): boolean =>
  Boolean(facts.homepageText?.trim() || facts.description?.trim());

/** Worth asking the model: companies that qualify without its verdict, or would with its bonus. */
export const inFitCheckRange = (scoreWithoutAi: number): boolean => scoreWithoutAi + SCORE_POINTS.aiBuildsSoftware >= env.MIN_SCORE;

/**
 * Companies near or above MIN_SCORE, and any whose site looks like a product's: product sites rarely
 * name their stack, so they score low until the check confirms the product they sell.
 */
export const worthChecking = (scoreWithoutAi: number, signals: ProductSignals | null): boolean =>
  inFitCheckRange(scoreWithoutAi) || (activeField().fitCheck.products !== null && signals !== null && looksLikeProduct(signals));

/** A verdict from before the model named products: "sells its own product", but which one? Asked again. */
export const isOutdated = (verdict: FitVerdict): boolean =>
  verdict.kind === activeField().fitCheck.products?.kind && verdict.product === null;

/** The stored verdict, if it was made for the field you're in now: one about another field says nothing here. */
export function parseStoredVerdict(value: unknown): FitVerdict | null {
  const parsed = verdictSchema.safeParse(value);
  if (!parsed.success || (parsed.data.field ?? 'software') !== fieldId()) return null;
  return parsed.data.kind in activeField().fitCheck.kinds ? parsed.data : null;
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
export function parseFitAnswer(raw: string): FitAnswer {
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
  if (!parsed.success || !(parsed.data.kind in activeField().fitCheck.kinds)) throw new Error(`unexpected answer: ${json.slice(0, 120)}`);
  return { ...parsed.data, reason: parsed.data.reason.replace(/\s+/g, ' ').slice(0, 200) };
}

const GENERIC_WORDS = new Set(GENERIC_PRODUCT_WORDS);
/** Lower case, trademark signs and punctuation as spaces: "HeadRest™ App" -> "headrest app". */
const comparable = (text: string) =>
  text
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** "ERP software", "Mobile apps": a kind of software, not the name of one. */
export const isGenericProductName = (name: string): boolean => comparable(name).split(' ').every((word) => GENERIC_WORDS.has(word));

/** The model's own reason says it builds for others ("custom software for clients"). */
const SERVICES_REASON = /\bcustom\b|\bfor (?:its |their |our )?clients\b|\bclient (?:projects|work|needs|requirements)\b|\boutsourc/i;

/**
 * The model's product name, if the company really sells one: a name, not a category, that its own
 * site text mentions, from a company whose description isn't client work. Small models call most
 * software companies "product" companies; this keeps that label for the ones that name what they
 * sell. The others build software for clients.
 */
export function confirmProduct(answer: FitAnswer, facts: FitFacts): FitAnswer {
  const products = activeField().fitCheck.products;
  if (!products || answer.kind !== products.kind) return { ...answer, product: null };
  const product = answer.product?.replace(/\s+/g, ' ').trim() ?? '';
  const siteText = comparable([facts.name, facts.domain, facts.description, facts.homepageText].filter(Boolean).join(' '));
  const named =
    product !== '' &&
    !isGenericProductName(product) &&
    ` ${siteText} `.includes(` ${comparable(product)} `) &&
    !SERVICES_REASON.test(answer.reason);
  return named ? { ...answer, product } : { ...answer, kind: products.otherwise, product: null };
}

/** Asks the local model what the company does. */
export async function checkFit(facts: FitFacts): Promise<FitVerdict> {
  const raw = await generate({
    system: activeField().fitCheck.prompt,
    prompt: buildFitPrompt(facts),
    temperature: 0,
    maxTokens: 170,
    format: answerFormat(),
  });
  const answer = confirmProduct(parseFitAnswer(raw), facts);
  return { ...answer, model: env.OLLAMA_MODEL, textHash: fitTextHash(facts), checkedAt: new Date().toISOString(), field: fieldId() };
}

/** Items that come from the verdict (the product item needs its product name). */
const AI_RULES = new Set<string>(['aiBuildsSoftware', 'aiNotSoftwareCompany', 'ownProduct']);
const isFitItem = (item: ScoreItem) => (item.key ? AI_RULES.has(item.key) : item.rule.startsWith('AI check'));

/** A company worth writing to, going by what the check says it is. */
export const isGoodKind = (verdict: Pick<FitVerdict, 'kind'>): boolean => activeField().fitCheck.good.includes(verdict.kind);
/** "builds software for clients" etc. */
export const kindLabel = (verdict: Pick<FitVerdict, 'kind'>): string => activeField().fitCheck.kinds[verdict.kind] ?? verdict.kind;

/** The breakdown item a verdict adds, or null when it changes nothing (unclear, or none of your kind of work seen). */
export function fitScoreItem(verdict: Pick<FitVerdict, 'kind' | 'relevantWork' | 'reason'>): ScoreItem | null {
  if (isGoodKind(verdict)) return verdict.relevantWork ? scoreItem('aiBuildsSoftware', verdict.reason) : null;
  // "A marketing agency" that also "writes server-side code" contradicts itself: treat it as unclear.
  if (verdict.kind === 'unclear' || verdict.relevantWork) return null;
  return scoreItem('aiNotSoftwareCompany', `${kindLabel(verdict)}: ${verdict.reason}`);
}

/** Builds its own product: listed as one (YC), or it sells one its site backs up (see ownProduct). */
export const isProductCompany = (company: { productCompany: boolean; productName: string | null }): boolean =>
  company.productCompany || company.productName !== null;

/** Prisma filter for isProductCompany. */
export const PRODUCT_COMPANY_WHERE = {
  OR: [{ productCompany: true }, { productName: { not: null } }],
} satisfies Prisma.CompanyWhereInput;

/**
 * The product a company sells: the AI check names it, and the company's own site looks like a product's
 * (pricing, sign-up, docs, its own app...) more than an agency's. Null otherwise: small models call many
 * agencies product companies, and some listings carry another company's site.
 */
export const ownProduct = (verdict: FitAnswer | null, signals: ProductSignals | null): string | null =>
  activeField().scoring.productBonus && verdict?.product && signals?.namesCompany && looksLikeProduct(signals) ? verdict.product : null;

/** The Company columns a verdict sets besides fitCheck itself. */
export const verdictColumns = (verdict: FitVerdict | null, signals: ProductSignals | null) => ({ productName: ownProduct(verdict, signals) });

export const withoutFitItems = (breakdown: readonly ScoreItem[]): ScoreItem[] => breakdown.filter((item) => !isFitItem(item));

/**
 * The breakdown with its AI items replaced by this verdict's (removed for null): its point for building
 * software or penalty for not, and "sells its own product" when it names a product the site backs up.
 * That one goes first, like a YC startup's (which keeps its own item instead), and drops the site-builder
 * and marketing penalties: a product company's marketing site isn't its product.
 */
export function withFitVerdict(breakdown: readonly ScoreItem[], verdict: FitAnswer | null, signals: ProductSignals | null = null): ScoreItem[] {
  let rest = withoutFitItems(breakdown);
  const item = verdict ? fitScoreItem(verdict) : null;
  const product = ownProduct(verdict, signals);
  if (product && signals && !rest.some((entry) => ruleOf(entry) === 'productCompany')) {
    const others = rest.filter((entry) => {
      const rule = ruleOf(entry);
      return !(rule && NOT_FOR_PRODUCTS.includes(rule));
    });
    rest = [scoreItem('ownProduct', `${product} · ${signals.product.join(', ')}`), ...others];
  }
  return [...rest, ...(item ? [item] : [])];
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

  async verdictFor(facts: FitFacts, stored: unknown, scoreWithoutAi: number, signals: ProductSignals | null = null): Promise<FitVerdict | null> {
    if (!hasFitText(facts) || !worthChecking(scoreWithoutAi, signals)) return null;
    const previous = parseStoredVerdict(stored);
    if (previous && previous.textHash === fitTextHash(facts) && !isOutdated(previous)) return previous;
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
