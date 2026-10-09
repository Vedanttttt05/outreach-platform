import { env } from '../config/env.js';
import { prisma, type Prisma } from '../db/client.js';
import { parseStoredVerdict, withFitVerdict } from './fitCheck.js';
import { repriceBreakdown, scoreTotals, withProductItem, type ScoreItem, type ScoreTotals } from './scorer.js';

/** Leads nobody has acted on: their status follows the company's score. */
export const untouchedLeads = (companyId: number): Prisma.LeadWhereInput => ({
  companyId,
  status: { in: ['NEW', 'REJECTED'] },
  reviewedAt: null,
});

/** A stored Company.scoreBreakdown as items (anything malformed is dropped). */
export function parseBreakdown(value: unknown): ScoreItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ScoreItem =>
      typeof item === 'object' && item !== null && typeof item.rule === 'string' && typeof item.points === 'number',
  );
}

/** Saves a company's new breakdown and totals, and moves its untouched leads between NEW and REJECTED. */
export async function saveScore(
  companyId: number,
  breakdown: ScoreItem[],
  data: Prisma.CompanyUpdateInput = {},
): Promise<ScoreTotals & { qualified: boolean }> {
  const totals = scoreTotals(breakdown);
  const qualified = totals.score >= env.MIN_SCORE;
  await prisma.$transaction([
    prisma.company.update({
      where: { id: companyId },
      data: { ...data, ...totals, scoreBreakdown: breakdown as unknown as Prisma.InputJsonValue },
    }),
    prisma.lead.updateMany({ where: untouchedLeads(companyId), data: { status: qualified ? 'NEW' : 'REJECTED' } }),
  ]);
  return { ...totals, qualified };
}

export interface RecalculateSummary {
  checked: number;
  changed: number;
  qualifiedBefore: number;
  qualifiedAfter: number;
  /** Untouched leads moved into the review queue / out of it. */
  leadsQueued: number;
  leadsRejected: number;
}

const BATCH = 1_000;
const UPDATE_CHUNK = 500;

/** Same items in the same order (jsonb reorders object keys, so JSON text can't be compared). */
const sameItems = (a: readonly ScoreItem[], b: readonly ScoreItem[]) =>
  a.length === b.length &&
  a.every((item, i) => {
    const other = b[i]!;
    return item.key === other.key && item.rule === other.rule && item.points === other.points && item.detail === other.detail;
  });

/**
 * Applies the current SCORE_POINTS and MIN_SCORE to every scored company from its stored breakdown,
 * and the current fit-check rules to its stored AI verdict, without reading any site or asking the
 * model again: seconds instead of hours after a change of points.
 */
export async function recalculateScores(cityId?: number): Promise<RecalculateSummary> {
  const scope: Prisma.CompanyWhereInput = { enrichedAt: { not: null }, ...(cityId ? { cityId } : {}) };
  const summary: RecalculateSummary = { checked: 0, changed: 0, qualifiedBefore: 0, qualifiedAfter: 0, leadsQueued: 0, leadsRejected: 0 };
  const updates: Array<ScoreTotals & { id: number; breakdown: ScoreItem[] }> = [];

  for (let cursor = 0; ; ) {
    const batch = await prisma.company.findMany({
      where: { ...scope, id: { gt: cursor } },
      select: { id: true, score: true, fitScore: true, scoreBreakdown: true, fitCheck: true, productCompany: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    if (batch.length === 0) break;
    cursor = batch.at(-1)!.id;
    for (const company of batch) {
      summary.checked++;
      const stored = parseBreakdown(company.scoreBreakdown);
      const verdict = parseStoredVerdict(company.fitCheck);
      const repriced = repriceBreakdown(stored);
      // Product companies found by a later discovery (YC) get their points without a re-crawl.
      const breakdown = withProductItem(verdict ? withFitVerdict(repriced, verdict) : repriced, company.productCompany);
      const totals = scoreTotals(breakdown);
      if (company.score >= env.MIN_SCORE) summary.qualifiedBefore++;
      if (totals.score >= env.MIN_SCORE) summary.qualifiedAfter++;
      if (totals.score !== company.score || totals.fitScore !== company.fitScore || !sameItems(breakdown, stored)) {
        updates.push({ id: company.id, ...totals, breakdown });
      }
    }
  }

  for (let i = 0; i < updates.length; i += UPDATE_CHUNK) {
    const chunk = updates.slice(i, i + UPDATE_CHUNK);
    await prisma.$executeRaw`
      UPDATE "Company" AS c
      SET "score" = v.score, "fitScore" = v.fit, "scoreBreakdown" = v.breakdown::jsonb
      FROM unnest(
        ${chunk.map((u) => u.id)}::int[],
        ${chunk.map((u) => u.score)}::int[],
        ${chunk.map((u) => u.fitScore)}::int[],
        ${chunk.map((u) => JSON.stringify(u.breakdown))}::text[]
      ) AS v(id, score, fit, breakdown)
      WHERE c.id = v.id`;
  }
  summary.changed = updates.length;

  // Untouched leads follow the scores (and MIN_SCORE, which may have changed too).
  const queued = await prisma.lead.updateMany({
    where: { status: 'REJECTED', reviewedAt: null, company: { ...scope, score: { gte: env.MIN_SCORE } } },
    data: { status: 'NEW' },
  });
  const rejected = await prisma.lead.updateMany({
    where: { status: 'NEW', reviewedAt: null, company: { ...scope, score: { lt: env.MIN_SCORE } } },
    data: { status: 'REJECTED' },
  });
  summary.leadsQueued = queued.count;
  summary.leadsRejected = rejected.count;
  return summary;
}
