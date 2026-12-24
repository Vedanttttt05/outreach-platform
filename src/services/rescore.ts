import { env } from '../config/env.js';
import { prisma, type Confidence, type EmailSource, type Prisma } from '../db/client.js';
import type { CompanyType } from '../generated/prisma/enums.js';
import { recheckClosed } from './closedCompany.js';
import { companyTypeOf, withTypeItems } from './companyType.js';
import { classifyEmail } from './emailExtractor.js';
import { ownProduct, parseStoredVerdict, withFitVerdict } from './fitCheck.js';
import { parseStoredSignals } from './productSignals.js';
import { repriceBreakdown, scoreTotals, withContactItems, withPickItem, withProductItem, withSizeItem, type ScoreItem, type ScoreTotals } from './scorer.js';

/** Leads nobody has acted on: their status follows the company's score. */
export const untouchedLeads = (companyId: number): Prisma.LeadWhereInput => ({
  companyId,
  status: { in: ['NEW', 'REJECTED'] },
  reviewedAt: null,
});

/** Not a mailbox its mail server says doesn't exist (never asked counts as fine). */
export const MAILBOX_NOT_GONE = { OR: [{ mailboxCheck: null }, { mailboxCheck: { not: 'invalid' } }] } satisfies Prisma.LeadWhereInput;

/** A stored Company.scoreBreakdown as items (anything malformed is dropped). */
export function parseBreakdown(value: unknown): ScoreItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ScoreItem =>
      typeof item === 'object' && item !== null && typeof item.rule === 'string' && typeof item.points === 'number',
  );
}

/** A stored contact as the email classifier sees it. */
export interface StoredContact {
  email: string;
  name: string | null;
  role: string | null;
  emailSource: EmailSource;
  confidence: Confidence;
  /** You typed the name, so it stays. */
  nameByHand?: boolean;
}

/** "Reachus" from reachus@: a name read off the mailbox itself rather than found next to it. */
const nameFromMailbox = (name: string, email: string) =>
  name.toLowerCase().replace(/[^a-z]/g, '') === email.slice(0, email.indexOf('@')).toLowerCase().replace(/[^a-z]/g, '');

/**
 * A stored contact graded with today's rules (services/emailExtractor.ts). A department or branch
 * mailbox loses the "name" read off it, so the email doesn't open with "Hi Mumbai,". An address you typed in
 * keeps its grade: you chose it.
 */
export function regradeContact(contact: StoredContact, companyName: string): { confidence: Confidence; name: string | null } {
  if (contact.emailSource === 'MANUAL') return { confidence: contact.confidence, name: contact.name };
  const graded = classifyEmail({ email: contact.email, source: contact.emailSource, name: contact.name, role: contact.role }, companyName);
  const readOff = !contact.nameByHand && contact.name !== null && nameFromMailbox(contact.name, contact.email);
  return { confidence: graded.confidence, name: graded.confidence === 'LOW' && readOff ? null : contact.name };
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
  /** Contacts whose confidence (or name read off a mailbox) changed with today's rules. */
  contactsRegraded: number;
  /** Companies whose website says that they have shut down: nobody there is emailed. */
  closed: number;
}

/** The stored facts a company's score comes from. */
export const RESCORE_SELECT = {
  scoreBreakdown: true,
  fitCheck: true,
  productCompany: true,
  productName: true,
  productSignals: true,
  domain: true,
  pickedAt: true,
  source: true,
  typeByYou: true,
  hiring: true,
  openings: true,
} satisfies Prisma.CompanySelect;
export type RescorableCompany = Prisma.CompanyGetPayload<{ select: typeof RESCORE_SELECT }>;

/**
 * A company's breakdown with today's points and rules, from what was stored when its site was read.
 * `confidences` are its contacts' grades; without contacts, the contact items stay as they are.
 */
export function rescored(
  company: RescorableCompany,
  confidences: readonly Confidence[],
): { breakdown: ScoreItem[]; productName: string | null; companyType: CompanyType | null } {
  const verdict = parseStoredVerdict(company.fitCheck);
  const signals = parseStoredSignals(company.productSignals);
  // Product companies found by a later discovery (YC) get their points without a re-crawl, before
  // the verdict's items (a listed company needs no product item of its own).
  const listed = withProductItem(repriceBreakdown(parseBreakdown(company.scoreBreakdown)), company.productCompany);
  const productName = verdict ? ownProduct(verdict, signals) : company.productName;
  const companyType = companyTypeOf({ ...company, productName }, { signals, kind: verdict?.kind ?? null });
  const sized = withSizeItem(verdict ? withFitVerdict(listed, verdict, signals) : listed, company.domain);
  let breakdown = withTypeItems(sized, companyType, company, signals);
  if (confidences.length > 0) breakdown = withContactItems(breakdown, confidences);
  return { breakdown: withPickItem(breakdown, company.pickedAt !== null), productName, companyType };
}

/** Scores one company again from what is stored, after you said what it is or its openings changed. */
export async function rescoreCompany(id: number): Promise<void> {
  const company = await prisma.company.findUnique({ where: { id }, select: { enrichedAt: true, ...RESCORE_SELECT } });
  if (!company?.enrichedAt) return; // not read yet: it's scored when it is
  const contacts = await prisma.lead.findMany({ where: { companyId: id, ...MAILBOX_NOT_GONE }, select: { confidence: true } });
  const { breakdown, productName, companyType } = rescored(company, contacts.map((contact) => contact.confidence));
  await saveScore(id, breakdown, { productName, companyType });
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
 * the current fit-check rules to its stored AI verdict, the current email rules to its stored
 * contacts, and the rules for "it has shut down" to its stored homepage, without reading any site or asking
 * the model again: seconds instead of hours after a change of rules.
 */
export async function recalculateScores(cityId?: number): Promise<RecalculateSummary> {
  const scope: Prisma.CompanyWhereInput = { enrichedAt: { not: null }, ...(cityId ? { cityId } : {}) };
  const summary: RecalculateSummary = {
    checked: 0,
    changed: 0,
    qualifiedBefore: 0,
    qualifiedAfter: 0,
    leadsQueued: 0,
    leadsRejected: 0,
    contactsRegraded: 0,
    closed: await recheckClosed(cityId),
  };
  const updates: Array<ScoreTotals & { id: number; breakdown: ScoreItem[]; productName: string | null; companyType: CompanyType | null }> = [];
  const contactUpdates: Array<{ id: number; confidence: Confidence; name: string | null }> = [];

  for (let cursor = 0; ; ) {
    const batch = await prisma.company.findMany({
      where: { ...scope, id: { gt: cursor } },
      select: { id: true, name: true, score: true, fitScore: true, companyType: true, ...RESCORE_SELECT },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    if (batch.length === 0) break;
    cursor = batch.at(-1)!.id;
    const contacts = await prisma.lead.findMany({
      where: { companyId: { in: batch.map((company) => company.id) }, ...MAILBOX_NOT_GONE },
      select: { id: true, companyId: true, email: true, name: true, nameByHand: true, role: true, emailSource: true, confidence: true },
    });
    const contactsOf = new Map<number | null, typeof contacts>();
    for (const contact of contacts) contactsOf.set(contact.companyId, [...(contactsOf.get(contact.companyId) ?? []), contact]);
    for (const company of batch) {
      summary.checked++;
      const stored = parseBreakdown(company.scoreBreakdown);
      const own = contactsOf.get(company.id) ?? [];
      const graded = own.map((contact) => ({ contact, ...regradeContact(contact, company.name) }));
      for (const { contact, confidence, name } of graded) {
        if (confidence !== contact.confidence || name !== contact.name) contactUpdates.push({ id: contact.id, confidence, name });
      }
      const { breakdown, productName, companyType } = rescored(company, graded.map((g) => g.confidence));
      const totals = scoreTotals(breakdown);
      if (company.score >= env.MIN_SCORE) summary.qualifiedBefore++;
      if (totals.score >= env.MIN_SCORE) summary.qualifiedAfter++;
      const changed =
        totals.score !== company.score ||
        totals.fitScore !== company.fitScore ||
        productName !== company.productName ||
        companyType !== company.companyType ||
        !sameItems(breakdown, stored);
      if (changed) {
        updates.push({ id: company.id, ...totals, breakdown, productName, companyType });
      }
    }
  }

  for (let i = 0; i < updates.length; i += UPDATE_CHUNK) {
    const chunk = updates.slice(i, i + UPDATE_CHUNK);
    await prisma.$executeRaw`
      UPDATE "Company" AS c
      SET "score" = v.score, "fitScore" = v.fit, "scoreBreakdown" = v.breakdown::jsonb, "productName" = v.product,
          "companyType" = v.type::"CompanyType"
      FROM unnest(
        ${chunk.map((u) => u.id)}::int[],
        ${chunk.map((u) => u.score)}::int[],
        ${chunk.map((u) => u.fitScore)}::int[],
        ${chunk.map((u) => JSON.stringify(u.breakdown))}::text[],
        ${chunk.map((u) => u.productName)}::text[],
        ${chunk.map((u) => u.companyType)}::text[]
      ) AS v(id, score, fit, breakdown, product, type)
      WHERE c.id = v.id`;
  }
  summary.changed = updates.length;

  for (let i = 0; i < contactUpdates.length; i += UPDATE_CHUNK) {
    const chunk = contactUpdates.slice(i, i + UPDATE_CHUNK);
    await prisma.$executeRaw`
      UPDATE "Lead" AS l
      SET "confidence" = v.confidence::"Confidence", "name" = v.name
      FROM unnest(
        ${chunk.map((u) => u.id)}::int[],
        ${chunk.map((u) => u.confidence)}::text[],
        ${chunk.map((u) => u.name)}::text[]
      ) AS v(id, confidence, name)
      WHERE l.id = v.id`;
  }
  summary.contactsRegraded = contactUpdates.length;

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
