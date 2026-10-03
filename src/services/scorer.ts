import {
  APP_TERMS,
  BACKEND_TERMS,
  CMS_TERMS,
  DEV_SERVICE_TERMS,
  INTERNSHIP_REGEX,
  MARKETING_TERMS,
  SCORE_POINTS,
  TRAINING_MIN_SIGNALS,
  TRAINING_TERMS,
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
}

export interface ScoreItem {
  rule: string;
  points: number;
  detail?: string;
}

export interface ScoreResult {
  score: number;
  breakdown: ScoreItem[];
  /** Every keyword that influenced the score (stored as Company.matchedKeywords). */
  matchedKeywords: string[];
  /** Technologies mentioned (backend, app, CMS). */
  techStack: string[];
  mentionsInternship: boolean;
}

const matchTerms = (terms: readonly Term[], text: string) => terms.filter((t) => t.pattern.test(text)).map((t) => t.label);

/**
 * Scores how good a fit a company is for a backend internship (default points, see SCORE_POINTS):
 *   +3 backend tech or role mentioned     +1 app/product development
 *   +2 careers page mentions interns       +2 a named/leader email (HIGH confidence)
 *   -3 only CMS/site-builder tech          -2 marketing/SEO shop without development services
 *   -3 only generic/guessed emails (LOW)   -5 training institute / course seller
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
  const add = (rule: string, points: number, detail?: string) => breakdown.push({ rule, points, ...(detail ? { detail } : {}) });

  if (backend.length > 0) add('Backend tech', SCORE_POINTS.backendTech, backend.join(', '));
  if (app.length > 0) add('App/product development', SCORE_POINTS.appDevelopment, app.join(', '));
  if (internshipMatch) add('Careers page mentions interns/freshers', SCORE_POINTS.internshipsMentioned, internshipMatch[0]);
  if (input.emailConfidences.includes('HIGH')) add('Named or leader email', SCORE_POINTS.namedEmail);
  if (cms.length > 0 && backend.length === 0) add('Only CMS/site builders', SCORE_POINTS.cmsOnly, cms.join(', '));
  if (marketing.length > 0 && devServices.length === 0 && backend.length === 0) {
    add('Marketing/SEO without development', SCORE_POINTS.marketingOnly, marketing.join(', '));
  }
  if (input.emailConfidences.length > 0 && input.emailConfidences.every((c) => c === 'LOW')) {
    add('Only generic or guessed emails', SCORE_POINTS.onlyGenericEmails);
  }
  if (training.length >= TRAINING_MIN_SIGNALS) add('Training institute or course seller', SCORE_POINTS.trainingInstitute, training.join(', '));

  return {
    score: breakdown.reduce((sum, item) => sum + item.points, 0),
    breakdown,
    matchedKeywords: [...new Set([...backend, ...app, ...cms, ...marketing, ...(internshipMatch ? ['Internships'] : [])])],
    techStack: [...new Set([...backend, ...app, ...cms])],
    mentionsInternship: internshipMatch !== null,
  };
}
