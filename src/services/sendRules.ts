import { env } from '../config/env.js';
import { BOUNCE_GUARD, WARMUP_DAILY_LIMITS } from '../config/sending.js';
import { prisma, type EmailSource, type EmailType, type Lead, type LeadStatus, type Prisma } from '../db/client.js';
import { addDays, describeSendWindow, formatLocal, inSendWindow, nextSendWindow, startOfDay, type SendWindow } from '../utils/time.js';
import { AWAITING_REPLY } from './inbox.js';

// Who may get an email, how many a day, and when: the rules a run plans with (outreach.ts) and that hold again
// right before each email goes out (outboxWorker.ts).

// ─── In touch ───────────────────────────────────────────────────────────────

/** We're talking to the company through one of its contacts: the others wait (one conversation per company). */
export const IN_TOUCH: readonly LeadStatus[] = [...AWAITING_REPLY, 'REPLIED', 'UNSUBSCRIBED'];

/** Contacts with an email that isn't settled: it waits, is being sent, failed, or nobody knows whether they got it. */
export const WITH_OPEN_EMAIL = { emailLogs: { some: { sentAt: null } } } satisfies Prisma.LeadWhereInput;

/** Companies we're already talking to, by email or on LinkedIn, or with an email that isn't settled. */
export const COMPANY_IN_TOUCH = {
  OR: [{ leads: { some: { OR: [{ status: { in: [...IN_TOUCH] } }, WITH_OPEN_EMAIL] } } }, { conversation: { isNot: null } }],
} satisfies Prisma.CompanyWhereInput;

/** Someone there answered or asked to stop. */
export const ANSWERED: readonly LeadStatus[] = ['REPLIED', 'UNSUBSCRIBED'];

/** Companies where nobody gets a follow-up: someone answered, you're in a conversation, or an email isn't settled. */
export const NO_FOLLOWUPS_THERE = {
  OR: [{ leads: { some: { OR: [{ status: { in: [...ANSWERED] } }, WITH_OPEN_EMAIL] } } }, { conversation: { isNot: null } }],
} satisfies Prisma.CompanyWhereInput;

/** Which of these companies we're already talking to. */
export async function companiesInTouch(ids: ReadonlyArray<number | null>): Promise<Set<number>> {
  const companyIds = [...new Set(ids.filter((id): id is number => id !== null))];
  const rows = await prisma.company.findMany({ where: { id: { in: companyIds }, ...COMPANY_IN_TOUCH }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

// ─── Companies you added ────────────────────────────────────────────────────

/** Leads at companies you added yourself: their first emails count toward PICKS_DAILY_LIMIT, not DAILY_LIMIT. */
export const AT_YOUR_COMPANIES = { company: { pickedAt: { not: null } } } satisfies Prisma.LeadWhereInput;

export type WithCompany = { company: { pickedAt: Date | null } | null };
export const addedByYou = (lead: WithCompany): boolean => Boolean(lead.company?.pickedAt);

/** Addresses made up from a name or a common pattern, not read anywhere: only their mail server can vouch for them. */
export const GUESSED_SOURCES: EmailSource[] = ['PATTERN_GUESS', 'NAME_PATTERN'];

/**
 * You typed the address in, or it's one the app found (not guessed) at a company you added and approved
 * yourself. Either way you know where it's from; the bounces came from guesses at companies found in bulk.
 */
export const chosenByYou = (lead: Pick<Lead, 'emailSource'> & WithCompany): boolean =>
  lead.emailSource === 'MANUAL' || (addedByYou(lead) && !GUESSED_SOURCES.includes(lead.emailSource));

// ─── Limits ─────────────────────────────────────────────────────────────────

/**
 * What each daily limit is for: first emails to companies you added (PICKS_DAILY_LIMIT), first emails to the ones
 * found for you (DAILY_LIMIT), and follow-ups to anyone (FOLLOWUP_DAILY_LIMIT). None takes another's place.
 */
export const LANES = ['yours', 'found', 'followups'] as const;
export type Lane = (typeof LANES)[number];
export const laneOf = (type: EmailType, lead: WithCompany): Lane => (type !== 'INITIAL' ? 'followups' : addedByYou(lead) ? 'yours' : 'found');

/** Emails sent today in this lane, in TIMEZONE. */
export function sentToday(lane: Lane, now = new Date()): Promise<number> {
  const yours: Prisma.EmailLogWhereInput = { lead: AT_YOUR_COMPANIES };
  const inLane: Record<Lane, Prisma.EmailLogWhereInput> = { yours: { type: 'INITIAL', ...yours }, found: { type: 'INITIAL', NOT: yours }, followups: { type: { not: 'INITIAL' } } };
  return prisma.emailLog.count({ where: { sentAt: { gte: startOfDay(now, env.TIMEZONE) }, ...inLane[lane] } });
}

export interface DailyLimit {
  limit: number;
  /** What the warm-up allows and until when, while it holds the limit below that. */
  warmup: string | null;
}

const DAY_MS = 86_400_000;
const shortDate = (date: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, day: 'numeric', month: 'short' }).format(date);

/**
 * Emails allowed on `now`'s day to the companies found for you, first emails and follow-ups together: the sum of
 * their limits. With SEND_WARMUP, the first weeks of real sending allow fewer (WARMUP_DAILY_LIMITS), counted from
 * the first email sent: a new sender that starts at full volume looks like spam to Gmail.
 */
export function dailyLimitFor(
  firstSentAt: Date | null,
  now = new Date(),
  { dailyLimit = env.DAILY_LIMIT + env.FOLLOWUP_DAILY_LIMIT, warmup = env.SEND_WARMUP }: { dailyLimit?: number; warmup?: boolean } = {},
): DailyLimit {
  if (!warmup) return { limit: dailyLimit, warmup: null };
  const week = firstSentAt ? Math.floor((now.getTime() - firstSentAt.getTime()) / (7 * DAY_MS)) : 0;
  const cap = WARMUP_DAILY_LIMITS[week];
  if (cap === undefined || cap >= dailyLimit) return { limit: dailyLimit, warmup: null };
  const steps = WARMUP_DAILY_LIMITS.filter((limit) => limit < dailyLimit).join(', then ');
  return {
    limit: cap,
    warmup: firstSentAt
      ? `Warm-up: ${cap} emails a day, follow-ups included, in week ${week + 1} of sending; up to ${dailyLimit} from ${shortDate(new Date(firstSentAt.getTime() + WARMUP_DAILY_LIMITS.length * 7 * DAY_MS))}.`
      : `Warm-up: the first weeks of sending allow ${steps} emails a day, follow-ups included, then up to ${dailyLimit}.`,
  };
}

/** Today's limit for first emails and follow-ups together, warm-up included. */
export async function todaysLimit(now = new Date()): Promise<DailyLimit> {
  const first = await prisma.emailLog.findFirst({ orderBy: { sentAt: 'asc' }, select: { sentAt: true } });
  return dailyLimitFor(first?.sentAt ?? null, now);
}

export interface BounceState {
  /** Why nothing goes out: even confirmed mailboxes bounce too often. Null: sending may go on. */
  problem: string | null;
  /** Too many bounces overall, but confirmed mailboxes are fine: only they get first emails for now. */
  note: string | null;
}

export const NO_BOUNCE_PROBLEM: BounceState = { problem: null, note: null };

/** BOUNCE_GUARD: at least `minBounces` bounces, and more than `maxRate` of the emails sent. */
export const tooManyBounces = ({ sent, bounced }: { sent: number; bounced: number }): boolean =>
  bounced >= BOUNCE_GUARD.minBounces && bounced / Math.max(sent, 1) > BOUNCE_GUARD.maxRate;

/**
 * BOUNCE_GUARD over the first emails of the last days. Unconfirmed mailboxes bounce far more often than
 * confirmed ones, so a high rate first narrows sending to confirmed mailboxes; it pauses only when those
 * bounce too often as well.
 */
export async function bounceState(now = new Date()): Promise<BounceState> {
  const since = addDays(now, -BOUNCE_GUARD.days);
  const count = async (extra: Prisma.LeadWhereInput) => {
    const where: Prisma.LeadWhereInput = { ...extra, emailLogs: { some: { type: 'INITIAL', sentAt: { gte: since } } } };
    const [sent, bounced] = await Promise.all([prisma.lead.count({ where }), prisma.lead.count({ where: { ...where, status: 'BOUNCED' } })]);
    return { sent, bounced };
  };
  const all = await count({});
  if (!tooManyBounces(all)) return NO_BOUNCE_PROBLEM;
  const rate = `over ${Math.round(BOUNCE_GUARD.maxRate * 100)}%`;
  const confirmed = await count({ mailboxCheck: 'valid' });
  if (tooManyBounces(confirmed)) {
    return {
      problem:
        `${confirmed.bounced} of the ${confirmed.sent} first emails of the last ${BOUNCE_GUARD.days} days to mailboxes their server had ` +
        `confirmed bounced (${rate}). Sending is paused to protect your Gmail account: look at the bounced addresses on the Outreach page before sending more.`,
      note: null,
    };
  }
  return {
    problem: null,
    note:
      `${all.bounced} of the ${all.sent} first emails of the last ${BOUNCE_GUARD.days} days bounced (${rate}), so to protect your Gmail ` +
      'account, first emails only go to mailboxes their mail server confirmed until that drops.',
  };
}

// ─── Mailboxes ──────────────────────────────────────────────────────────────

/** First emails go only to confirmed mailboxes: SEND_UNCONFIRMED is off, or too many bounced lately. */
export const confirmedOnlyNow = (bounces: BounceState) => !env.SEND_UNCONFIRMED || bounces.note !== null;
export const firstEmailsConfirmedOnly = async (): Promise<boolean> => !env.SEND_UNCONFIRMED || confirmedOnlyNow(await bounceState());

/**
 * A first email may go to this contact: its mail server confirmed the mailbox, or unconfirmed ones are
 * allowed, or you chose the address yourself. "invalid" never is (sendStep records it as bounced instead).
 */
export const mayGetFirstEmail = (mailboxCheck: string | null, confirmedOnly: boolean, chosen = false): boolean =>
  confirmedOnly && !chosen ? mailboxCheck === 'valid' : mailboxCheck !== 'invalid';

// ─── Hours ──────────────────────────────────────────────────────────────────

/** SEND_HOURS and SEND_WEEKENDS from .env, in TIMEZONE. */
export const sendWindow = (): SendWindow => ({ ...env.SEND_HOURS, weekends: env.SEND_WEEKENDS, timeZone: env.TIMEZONE });

/** Why real emails can't go out right now, or null inside the window. */
export function outsideSendWindow(now = new Date(), window = sendWindow()): string | null {
  if (inSendWindow(now, window)) return null;
  return `Real emails go out ${describeSendWindow(window)} (SEND_HOURS, SEND_WEEKENDS); the next window opens ${formatLocal(nextSendWindow(now, window), window.timeZone)}.`;
}
