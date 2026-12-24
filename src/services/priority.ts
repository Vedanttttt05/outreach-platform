import type { CompanyType, Confidence, EmailSource, Prisma } from '../db/client.js';
import { activeField } from './activeProfile.js';
import { isProduct, typeRank } from './companyType.js';

/** What ordering needs to know about a lead and its company. */
export interface RankedLead {
  id: number;
  email?: string;
  companyId: number | null;
  confidence: Confidence;
  emailSource: EmailSource;
  mailboxCheck?: string | null;
  company: {
    score: number;
    hiring: boolean | null;
    productCompany: boolean;
    productName: string | null;
    pickedAt?: Date | null;
    // For who gets first emails (whoToEmail.ts).
    domain?: string | null;
    companyType?: CompanyType | null;
    openings?: unknown;
    emailAnywayAt?: Date | null;
    // For who gets no email at all (closedCompany.ts).
    closedNotice?: string | null;
    openByYouAt?: Date | null;
  } | null;
}

export const RANKED_LEAD_SELECT = {
  id: true,
  email: true,
  companyId: true,
  confidence: true,
  emailSource: true,
  mailboxCheck: true,
  company: {
    select: {
      score: true, hiring: true, productCompany: true, productName: true, pickedAt: true,
      domain: true, companyType: true, openings: true, emailAnywayAt: true, closedNotice: true, openByYouAt: true,
    },
  },
} as const;

const CONFIDENCE_RANK: Record<Confidence, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
/** Guessed addresses last: they bounce the most. */
const guessed = (lead: Pick<RankedLead, 'emailSource'>) => Number(lead.emailSource === 'PATTERN_GUESS');

/** Addresses you typed in yourself first: you chose who to write to. */
const typed = (lead: Pick<RankedLead, 'emailSource'>) => Number(lead.emailSource === 'MANUAL');

/** A company's contacts, most direct first: the one you typed in, a named person or leader, then HR, then generic or guessed. */
export function compareContacts(a: RankedLead, b: RankedLead): number {
  return typed(b) - typed(a) || CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || guessed(a) - guessed(b) || a.id - b.id;
}

/**
 * In fields that tell companies apart: the ones you added yourself first, then product companies, unclear ones
 * and agencies (companyType.ts). An agency never comes before a product company, whatever it scores.
 */
export function compareTypes(a: RankedLead['company'], b: RankedLead['company']): number {
  if (!activeField().targeting) return 0;
  const yours = (company: RankedLead['company']) => Number(Boolean(company?.pickedAt));
  return yours(b) - yours(a) || typeRank(a?.companyType) - typeRank(b?.companyType);
}

/** The same order in the database, before its other sort keys. */
export const typesFirst = (): Prisma.CompanyOrderByWithRelationInput[] =>
  activeField().targeting ? [{ pickedAt: { sort: 'asc', nulls: 'last' } }, { companyType: { sort: 'asc', nulls: 'last' } }] : [];

/**
 * Companies (each by its best contact) in the order to email them: by type where the field has types, then
 * by score; at the same score, companies hiring now, then those selling their own product, then the one with
 * the most direct contact.
 */
export function compareCompanies(a: RankedLead, b: RankedLead): number {
  const flag = (lead: RankedLead, test: (company: NonNullable<RankedLead['company']>) => boolean) =>
    Number(lead.company !== null && test(lead.company));
  return (
    compareTypes(a.company, b.company) ||
    (b.company?.score ?? 0) - (a.company?.score ?? 0) ||
    flag(b, (c) => c.hiring === true) - flag(a, (c) => c.hiring === true) ||
    flag(b, isProduct) - flag(a, isProduct) ||
    compareContacts(a, b)
  );
}

export interface CompanyGroup<T extends RankedLead> {
  /** The contact who gets the email. */
  best: T;
  /** The company's other contacts, best first. */
  others: T[];
}

/**
 * One entry per company: its best contact and the others, best company first. Only one contact per
 * company is emailed (one conversation at a time), so this is also the order emails go out in.
 */
export function rankByCompany<T extends RankedLead>(leads: readonly T[]): Array<CompanyGroup<T>> {
  const groups = new Map<string, T[]>();
  for (const lead of leads) {
    const key = lead.companyId === null ? `lead:${lead.id}` : `company:${lead.companyId}`;
    const group = groups.get(key);
    if (group) group.push(lead);
    else groups.set(key, [lead]);
  }
  return [...groups.values()]
    .map((group) => {
      const [best, ...others] = [...group].sort(compareContacts);
      return { best: best!, others };
    })
    .sort((x, y) => compareCompanies(x.best, y.best));
}
