import {
  CONTACT_RULES,
  INTERNSHIP_REGEX,
  SCORE_POINTS,
  SCORE_RULE_LABELS,
  TRAINING_MIN_SIGNALS,
  TRAINING_TERMS,
  type ScoreRule,
  type TargetingRule,
} from '../config/keywords.js';
import type { Term } from '../config/fields/index.js';
import type { Confidence } from '../generated/prisma/enums.js';
import { activeField, isBigCompany } from './activeProfile.js';

export interface ScoreInput {
  /** Homepage, services/technology, about and careers page text. */
  text: string;
  /** Careers/jobs page text only (empty when there's no careers page). */
  careersText: string;
  /** Confidence of every usable email found for the company. */
  emailConfidences: readonly Confidence[];
  /** A source lists it as a product company (Company.productCompany). */
  productCompany?: boolean;
}

export interface ScoreItem {
  /** Which rule (missing on items stored before rules had keys; those are matched by `rule`). */
  key?: ScoreRule;
  rule: string;
  points: number;
  detail?: string;
}

export interface ScoreTotals {
  /** Every rule: what qualifies a company (MIN_SCORE). */
  score: number;
  /** Without the contact rules: how well the company itself fits, whatever emails were found. */
  fitScore: number;
}

export interface ScoreResult extends ScoreTotals {
  breakdown: ScoreItem[];
  /** Every keyword that influenced the score (stored as Company.matchedKeywords). */
  matchedKeywords: string[];
  /** Technologies, tools and kinds of work mentioned (strong, related and weak terms). */
  techStack: string[];
  mentionsInternship: boolean;
}

const matchTerms = (terms: readonly Term[], text: string) => terms.filter((t) => t.pattern.test(text)).map((t) => t.label);

const ruleLabel = (key: ScoreRule): string => activeField().scoring.labels[key] ?? SCORE_RULE_LABELS[key];

/** What a rule is worth: SCORE_POINTS, or the field's own points for telling its companies apart. */
const pointsFor = (key: ScoreRule): number =>
  key in SCORE_POINTS ? SCORE_POINTS[key as keyof typeof SCORE_POINTS] : (activeField().targeting?.points[key as TargetingRule] ?? 0);

export const scoreItem = (key: ScoreRule, detail?: string): ScoreItem => ({
  key,
  rule: ruleLabel(key),
  points: pointsFor(key),
  ...(detail ? { detail } : {}),
});

const RULE_BY_LABEL = new Map(Object.entries(SCORE_RULE_LABELS).map(([key, label]) => [label, key as ScoreRule]));
export const ruleOf = (item: ScoreItem): ScoreRule | undefined => item.key ?? RULE_BY_LABEL.get(item.rule);

export function scoreTotals(breakdown: readonly ScoreItem[]): ScoreTotals {
  const sum = (items: readonly ScoreItem[]) => items.reduce((total, item) => total + item.points, 0);
  const contact = breakdown.filter((item) => {
    const rule = ruleOf(item);
    return rule !== undefined && CONTACT_RULES.includes(rule);
  });
  return { score: sum(breakdown), fitScore: sum(breakdown) - sum(contact) };
}

/**
 * The same breakdown with today's SCORE_POINTS, so a change of points applies to companies scored
 * earlier without reading their sites again. Items of unknown rules keep their points.
 */
export function repriceBreakdown(breakdown: readonly ScoreItem[]): ScoreItem[] {
  return breakdown.map((item) => {
    const rule = ruleOf(item);
    return rule ? { ...item, key: rule, rule: ruleLabel(rule), points: pointsFor(rule) } : item;
  });
}

/**
 * The breakdown with its contact items (named email / only generic emails) matching these contact
 * confidences, for when stored contacts are graded again. Items that stay keep their place, so an
 * unchanged breakdown compares equal.
 */
export function withContactItems(breakdown: readonly ScoreItem[], emailConfidences: readonly Confidence[]): ScoreItem[] {
  const wanted = new Set<ScoreRule>();
  if (emailConfidences.includes('HIGH')) wanted.add('namedEmail');
  if (emailConfidences.length > 0 && emailConfidences.every((c) => c === 'LOW')) wanted.add('onlyGenericEmails');
  const kept = breakdown.filter((item) => {
    const rule = ruleOf(item);
    return (rule !== 'namedEmail' && rule !== 'onlyGenericEmails') || wanted.has(rule);
  });
  const present = new Set(kept.map(ruleOf));
  return [...kept, ...[...wanted].filter((rule) => !present.has(rule)).map((rule) => scoreItem(rule))];
}

/** Rules that don't apply to product companies: their marketing site isn't their product. */
export const NOT_FOR_PRODUCTS: readonly ScoreRule[] = ['cmsOnly', 'marketingOnly'];

/**
 * The breakdown with the product-company item matching the flag (a source can set it after scoring),
 * and without the rules that don't apply to product companies.
 */
export function withProductItem(breakdown: readonly ScoreItem[], productCompany: boolean): ScoreItem[] {
  if (!productCompany || !activeField().scoring.productBonus) return breakdown.filter((item) => ruleOf(item) !== 'productCompany');
  const rest = breakdown.filter((item) => {
    const rule = ruleOf(item);
    return rule !== 'productCompany' && !(rule && NOT_FOR_PRODUCTS.includes(rule));
  });
  return [scoreItem('productCompany'), ...rest];
}

/**
 * The breakdown with the large-employer item when the company is too big for a cold email (one stored
 * before its domain was listed), and without it otherwise.
 */
export function withSizeItem(breakdown: readonly ScoreItem[], domain: string | null): ScoreItem[] {
  const rest = breakdown.filter((item) => ruleOf(item) !== 'largeEmployer');
  return domain && isBigCompany(domain) ? [...rest, scoreItem('largeEmployer', domain)] : rest;
}

/**
 * The breakdown of a company you added yourself: the "added by you" item first, and none of the penalties,
 * since your pick outweighs what the rules guessed from its site (a marketing-heavy homepage, the AI check
 * calling it something else, a big employer, only a shared inbox). Applied last, after every other item is
 * in place. Other companies lose the item.
 */
export function withPickItem(breakdown: readonly ScoreItem[], picked: boolean): ScoreItem[] {
  const rest = breakdown.filter((item) => ruleOf(item) !== 'addedByYou');
  return picked ? [scoreItem('addedByYou'), ...rest.filter((item) => item.points >= 0)] : rest;
}

/**
 * Scores how good a fit a company is for what you're after (default points, see SCORE_POINTS). What counts
 * is the active field's (config/fields/); for software:
 *   +3 backend tech or role mentioned     +1 app/product development
 *   +2 careers page mentions interns       +2 a named/leader email (HIGH confidence)
 *   -3 only CMS/site-builder tech          -2 marketing/SEO shop without development services
 *   -1 only generic/guessed emails (LOW)   -5 training institute / course seller
 *   +6 a product company (a YC startup), which also skips the two site-builder/marketing penalties
 * The local model's verdict (services/fitCheck.ts) is added separately when Ollama is running.
 */
export function scoreCompany(input: ScoreInput): ScoreResult {
  const field = activeField().scoring;
  const strong = matchTerms(field.strong, input.text);
  const related = matchTerms(field.related, input.text);
  const weak = matchTerms(field.weak, input.text);
  const offTarget = matchTerms(field.offTarget, input.text);
  const redeeming = matchTerms(field.redeeming, input.text);
  const training = matchTerms(TRAINING_TERMS, input.text);
  const internshipMatch = input.careersText.match(INTERNSHIP_REGEX);

  const breakdown: ScoreItem[] = [];
  const add = (key: ScoreRule, detail?: string) => breakdown.push(scoreItem(key, detail));

  // A product company's marketing site says nothing about how its product is built.
  const ownProduct = input.productCompany === true && field.productBonus;
  if (ownProduct) add('productCompany');
  if (strong.length > 0) add('backendTech', strong.join(', '));
  if (related.length > 0) add('appDevelopment', related.join(', '));
  if (internshipMatch) add('internshipsMentioned', internshipMatch[0]);
  if (input.emailConfidences.includes('HIGH')) add('namedEmail');
  if (weak.length > 0 && strong.length === 0 && !ownProduct) add('cmsOnly', weak.join(', '));
  if (offTarget.length > 0 && redeeming.length === 0 && strong.length === 0 && !ownProduct) add('marketingOnly', offTarget.join(', '));
  if (input.emailConfidences.length > 0 && input.emailConfidences.every((c) => c === 'LOW')) add('onlyGenericEmails');
  if (training.length >= TRAINING_MIN_SIGNALS) add('trainingInstitute', training.join(', '));

  return {
    ...scoreTotals(breakdown),
    breakdown,
    matchedKeywords: [...new Set([...strong, ...related, ...weak, ...offTarget, ...(internshipMatch ? ['Internships'] : [])])],
    techStack: [...new Set([...strong, ...related, ...weak])],
    mentionsInternship: internshipMatch !== null,
  };
}
