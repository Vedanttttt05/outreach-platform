import { env } from '../config/env.js';
import { LINKEDIN_A_DAY } from '../config/sending.js';
import { prisma, Prisma } from '../db/client.js';
import { startOfDay } from '../utils/time.js';
import { parseStoredPeople } from './linkedin.js';
import { COMPANY_IN_TOUCH, firstEmailsConfirmedOnly, sendableWhere } from './outreach.js';

// The short daily list of companies to write to on LinkedIn: they fit, but no email can reach them.

/** Why a company is on the list. */
export type LinkedinReason = 'bounced' | 'approved' | 'unconfirmed' | 'shared' | 'no_email';
const REASONS: readonly LinkedinReason[] = ['bounced', 'approved', 'unconfirmed', 'shared', 'no_email'];

export function linkedinReason(leads: ReadonlyArray<{ status: string; confidence: string }>): LinkedinReason {
  if (leads.some((lead) => lead.status === 'BOUNCED')) return 'bounced';
  if (leads.some((lead) => lead.status === 'READY')) return 'approved';
  if (leads.some((lead) => lead.confidence !== 'LOW')) return 'unconfirmed';
  return leads.length > 0 ? 'shared' : 'no_email';
}

interface Candidate {
  id: number;
  score: number;
  hiring: boolean | null;
  linkedinUrl: string | null;
  hasPeople: boolean;
  reason: LinkedinReason;
}

/** The ones you already chose first (their email bounced, or you approved it), then the best with someone to write to. */
export function compareCandidates(a: Candidate, b: Candidate): number {
  const chosen = (c: Candidate) => (c.reason === 'bounced' ? 0 : c.reason === 'approved' ? 1 : 2);
  return (
    chosen(a) - chosen(b) ||
    b.score - a.score ||
    Number(b.hasPeople) - Number(a.hasPeople) ||
    Number(b.linkedinUrl !== null) - Number(a.linkedinUrl !== null) ||
    Number(b.hiring ?? false) - Number(a.hiring ?? false) ||
    REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason) ||
    a.id - b.id
  );
}

/** Companies that qualify, aren't in touch, weren't turned down by you, and have nobody an email can go to. */
async function unreachableByEmail(): Promise<Prisma.CompanyWhereInput> {
  const sendable = sendableWhere(await firstEmailsConfirmedOnly());
  const named: Prisma.LeadWhereInput = env.SHARED_INBOXES ? {} : { OR: [{ confidence: { not: 'LOW' } }, { company: { pickedAt: { not: null } } }] };
  return {
    enrichedAt: { not: null },
    OR: [{ score: { gte: env.MIN_SCORE } }, { pickedAt: { not: null } }],
    linkedinContactedAt: null,
    NOT: [
      COMPANY_IN_TOUCH,
      { leads: { some: { status: 'REJECTED', reviewedAt: { not: null } } } },
      // Someone can be emailed, or their mailbox is still to be checked.
      { leads: { some: { status: { in: ['NEW', 'READY'] }, AND: [named, { OR: [sendable, { mailboxCheck: null }] }] } } },
    ],
  };
}

/** How many are left on today's list, for Overview. */
export async function linkedinLeftToday(now = new Date()): Promise<{ done: number; goal: number; left: number }> {
  const [waiting, done] = await Promise.all([
    unreachableByEmail().then((where) => prisma.company.count({ where })),
    prisma.company.count({ where: { linkedinContactedAt: { gte: startOfDay(now, env.TIMEZONE) } } }),
  ]);
  return { done, goal: LINKEDIN_A_DAY, left: Math.min(waiting, Math.max(0, LINKEDIN_A_DAY - done)) };
}

/** Today's list: company ids in order with why, and how many you've written to today. */
export async function linkedinToday(now = new Date()): Promise<{ done: number; goal: number; waiting: number; items: Array<{ id: number; reason: LinkedinReason }> }> {
  const [rows, done] = await Promise.all([
    prisma.company.findMany({
      where: await unreachableByEmail(),
      select: { id: true, score: true, hiring: true, linkedinUrl: true, linkedinPeople: true, leads: { select: { status: true, confidence: true } } },
    }),
    prisma.company.count({ where: { linkedinContactedAt: { gte: startOfDay(now, env.TIMEZONE) } } }),
  ]);
  const ranked = rows
    .map(({ leads, linkedinPeople, ...row }) => ({ ...row, hasPeople: parseStoredPeople(linkedinPeople).length > 0, reason: linkedinReason(leads) }))
    .sort(compareCandidates);
  return {
    done,
    goal: LINKEDIN_A_DAY,
    waiting: ranked.length,
    items: ranked.slice(0, Math.max(0, LINKEDIN_A_DAY - done)).map(({ id, reason }) => ({ id, reason })),
  };
}
