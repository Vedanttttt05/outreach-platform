import { hostMatches } from '../config/domains.js';
import {
  APP_TERMS,
  BACKEND_TERMS,
  CMS_TERMS,
  CONTACT_RULES,
  DEV_SERVICE_TERMS,
  EXCLUDED_COMPANY_DOMAINS,
  INTERNSHIP_REGEX,
  MARKETING_TERMS,
  SCORE_POINTS,
  SCORE_RULE_LABELS,
  TRAINING_MIN_SIGNALS,
  TRAINING_TERMS,
  type ScoreRule,
  type Term,
} from '../config/keywords.js';
import type { Confidence } from '../generated/prisma/enums.js';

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
  /** Technologies mentioned (backend, app, CMS). */
  techStack: string[];
  mentionsInternship: boolean;
}

const matchTerms = (terms: readonly Term[], text: string) => terms.filter((t) => t.pattern.test(text)).map((t) => t.label);

export const scoreItem = (key: ScoreRule, detail?: string): ScoreItem => ({
  key,
  rule: SCORE_RULE_LABELS[key],
  points: SCORE_POINTS[key],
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
    return rule ? { ...item, key: rule, rule: SCORE_RULE_LABELS[rule], points: SCORE_POINTS[rule] } : item;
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
  if (!productCompany) return breakdown.filter((item) => ruleOf(item) !== 'productCompany');
  const rest = breakdown.filter((item) => {
    const rule = ruleOf(item);
    return rule !== 'productCompany' && !(rule && NOT_FOR_PRODUCTS.includes(rule));
  });
  return [scoreItem('productCompany'), ...rest];
}

/**
 * The breakdown with the large-employer item when the domain is on EXCLUDED_COMPANY_DOMAINS (a company
 * stored before its domain was listed), and without it otherwise.
 */
export function withSizeItem(breakdown: readonly ScoreItem[], domain: string | null): ScoreItem[] {
  const rest = breakdown.filter((item) => ruleOf(item) !== 'largeEmployer');
  return domain && hostMatches(domain, EXCLUDED_COMPANY_DOMAINS) ? [...rest, scoreItem('largeEmployer', domain)] : rest;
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
 * Scores how good a fit a company is for a backend internship (default points, see SCORE_POINTS):
 *   +3 backend tech or role mentioned     +1 app/product development
 *   +2 careers page mentions interns       +2 a named/leader email (HIGH confidence)
 *   -3 only CMS/site-builder tech          -2 marketing/SEO shop without development services
 *   -1 only generic/guessed emails (LOW)   -5 training institute / course seller
 *   +6 a product company (a YC startup), which also skips the two site-builder/marketing penalties
 * The local model's verdict (services/fitCheck.ts) is added separately when Ollama is running.
 */
export function scoreCompany(input: ScoreInput): ScoreResult {
  const backend = matchTerms(BACKEND_TERMS, input.text);
  const app = matchTerms(APP_TERMS, input.text);
  const cms = matchTerms(CMS_TERMS, input.text);
  const marketing = matchTerms(MARKETING_TERMS, input.text);
  const devServices = matchTerms(DEV_SERVICE_TERMS, input.text);
  const training = matchTerms(TRAINING_TERMS, input.text);
  const internshipMatch = input.careersText.match(INTERNSHIP_REGEX);

  const breakdown: ScoreItem[] = [];
  const add = (key: ScoreRule, detail?: string) => breakdown.push(scoreItem(key, detail));

  if (input.productCompany) add('productCompany');
  if (backend.length > 0) add('backendTech', backend.join(', '));
  if (app.length > 0) add('appDevelopment', app.join(', '));
  if (internshipMatch) add('internshipsMentioned', internshipMatch[0]);
  if (input.emailConfidences.includes('HIGH')) add('namedEmail');
  // A product company's marketing site says nothing about how its product is built.
  const ownProduct = input.productCompany === true;
  if (cms.length > 0 && backend.length === 0 && !ownProduct) add('cmsOnly', cms.join(', '));
  if (marketing.length > 0 && devServices.length === 0 && backend.length === 0 && !ownProduct) add('marketingOnly', marketing.join(', '));
  if (input.emailConfidences.length > 0 && input.emailConfidences.every((c) => c === 'LOW')) add('onlyGenericEmails');
  if (training.length >= TRAINING_MIN_SIGNALS) add('trainingInstitute', training.join(', '));

  return {
    ...scoreTotals(breakdown),
    breakdown,
    matchedKeywords: [...new Set([...backend, ...app, ...cms, ...marketing, ...(internshipMatch ? ['Internships'] : [])])],
    techStack: [...new Set([...backend, ...app, ...cms])],
    mentionsInternship: internshipMatch !== null,
  };
}
