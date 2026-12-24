import { env, placeKey } from '../config/env.js';
import { prisma, type LeadStatus, type Prisma } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { cleanText } from '../utils/normalize.js';
import { composeEmail, EMAIL_COMPANY_SELECT, GREETING_FALLBACK, recipientName, resumeAttachment, sendingSetupIssues, templateFor } from './composer.js';
import { isDepartmentMailbox, isFreeEmail } from './emailExtractor.js';
import { inCity, type CityFilter } from './cities.js';
import { NOT_SHUT_DOWN } from './closedCompany.js';
import { productWhere } from './companyType.js';
import { hiringWhere } from './openings.js';
import { openEmails, takeBack } from './outbox.js';
import { firstEmailRules, holdFor, type FirstEmailRules, type Hold } from './outreach.js';
import { companiesInTouch, COMPANY_IN_TOUCH } from './sendRules.js';
import { MAILBOX_NOT_GONE } from './rescore.js';
import { activeField } from './activeProfile.js';
import { compareContacts, rankByCompany, RANKED_LEAD_SELECT, type CompanyGroup, type RankedLead } from './priority.js';
import { rightTypeLeadWhere, type WhoToEmail } from './whoToEmail.js';

/** Statuses a person can move a lead between before it's contacted. */
const REVIEWABLE: readonly LeadStatus[] = ['NEW', 'READY', 'REJECTED'];

export type ReviewView = 'review' | 'ready' | 'rejected';

export interface LeadFilters {
  view: ReviewView;
  city?: CityFilter;
  /** Company score at least this (on top of MIN_SCORE for the review queue). */
  minScore?: number;
  /** Matches company name, domain, or the contact's email/name. */
  q?: string;
  /** Only leads whose opening line was written this way. */
  lineSource?: 'OLLAMA' | 'FALLBACK' | 'MANUAL' | 'NONE';
  /** Only product companies, companies hiring now, or the ones you added yourself; where the field has types, also the unclear ones or agencies. */
  kind?: 'all' | 'product' | 'unclear' | 'agency' | 'hiring' | 'picked';
  /** Only companies that get their email once approved ("now"), or the ones held back ("held"). */
  send?: 'any' | 'now' | 'held';
}

export interface ReviewGroup extends CompanyGroup<RankedLead> {
  /** Why `best` would get no email yet; null when it would. */
  hold: Hold | null;
}

/** A contact who isn't just a shared inbox, unless those are fine: SHARED_INBOXES, or at a company you added yourself. */
const directContact = (): Prisma.LeadWhereInput =>
  env.SHARED_INBOXES ? {} : { OR: [{ confidence: { not: 'LOW' } }, { company: { pickedAt: { not: null } } }] };

/** Where the field has types: the shared inbox of a product company that has nobody better. At a startup, the founders read it. */
const productInbox = (): Prisma.LeadWhereInput | null =>
  activeField().targeting && {
    company: { companyType: 'PRODUCT', leads: { none: { confidence: { not: 'LOW' }, status: { notIn: ['REJECTED', 'BOUNCED'] }, ...MAILBOX_NOT_GONE } } },
  };

/**
 * Contacts worth an email: not a mailbox its mail server says doesn't exist, and (unless SHARED_INBOXES)
 * not a shared inbox like info@ or support@, which nobody who hires reads. At a company you added yourself
 * you see every contact, shared inboxes too, and decide; the same goes for a product company with nothing else.
 */
const reachableContact = (): Prisma.LeadWhereInput => {
  const inbox = productInbox();
  return { AND: [MAILBOX_NOT_GONE, inbox ? { OR: [directContact(), inbox] } : directContact()] };
};

/** Nothing to decide at these companies: you're in touch, or someone there who can be emailed is approved. */
const SETTLED: Prisma.CompanyWhereInput = { OR: [COMPANY_IN_TOUCH, { leads: { some: { status: 'READY', mailboxCheck: 'valid' } } }] };

/**
 * review   NEW leads of companies scoring MIN_SCORE+ with a contact worth emailing (the queue), unless the
 *          company is settled: they come back if that contact's email bounces
 * ready    approved, waiting to be sent
 * rejected rejected by a person (score-based rejections aren't listed: they'd be thousands)
 */
export function leadWhere(filters: LeadFilters): Prisma.LeadWhereInput {
  const and: Prisma.LeadWhereInput[] = [];
  if (filters.view === 'review') {
    and.push({ status: 'NEW', company: { score: { gte: env.MIN_SCORE }, enrichedAt: { not: null } } }, reachableContact(), { company: { NOT: SETTLED } });
  }
  if (filters.view === 'ready') and.push({ status: 'READY' });
  if (filters.view === 'rejected') and.push({ status: 'REJECTED', reviewedAt: { not: null } });
  if (filters.city !== undefined) and.push({ company: inCity(filters.city) });
  if (filters.minScore !== undefined) and.push({ company: { score: { gte: filters.minScore } } });
  if (filters.kind === 'product') and.push({ company: productWhere() });
  if (filters.kind === 'unclear') and.push({ company: { OR: [{ companyType: 'UNCLEAR' }, { companyType: null }] } });
  if (filters.kind === 'agency') and.push({ company: { companyType: 'AGENCY' } });
  if (filters.kind === 'hiring') and.push({ company: hiringWhere() });
  if (filters.kind === 'picked') and.push({ company: { pickedAt: { not: null } } });
  if (filters.lineSource === 'NONE') and.push({ personalizedLine: null });
  else if (filters.lineSource) and.push({ lineSource: filters.lineSource });
  if (filters.q) {
    and.push({
      OR: [
        { email: { contains: filters.q, mode: 'insensitive' } },
        { name: { contains: filters.q, mode: 'insensitive' } },
        { company: { name: { contains: filters.q, mode: 'insensitive' } } },
        { company: { domain: { contains: filters.q, mode: 'insensitive' } } },
      ],
    });
  }
  return { AND: and };
}

/** Best companies first, and their most direct contact first. */
export const LEAD_ORDER: Prisma.LeadOrderByWithRelationInput[] = [
  { company: { score: 'desc' } },
  { company: { name: 'asc' } },
  { confidence: 'asc' },
  { id: 'asc' },
];

export const LEAD_COMPANY_SELECT = {
  id: true,
  name: true,
  score: true,
  website: true,
  domain: true,
  locality: true,
  phone: true,
  matchedKeywords: true,
  techStack: true,
  description: true,
  productCompany: true,
  productName: true,
  fitCheck: true,
  jobsUrl: true,
  hiring: true,
  companyType: true,
  typeByYou: true,
  emailAnywayAt: true,
  closedNotice: true,
  openByYouAt: true,
  openings: true,
  productSignals: true,
  appliedAt: true,
  pickedAt: true,
  pitch: true,
  openRole: true,
  city: { select: { name: true } },
} satisfies Prisma.CompanySelect;

/**
 * Companies with their contacts, the ones that can be emailed now first, then the ones that could be if you
 * said so ("Who to email" leaves them out). Within a company, a contact who can be emailed comes before a
 * better one who can't. `sameDomain`: the companies that wait because of another one with the same email domain.
 * `holds` has the reason for every contact.
 */
export function groupBySendability(
  leads: readonly RankedLead[],
  inTouch: ReadonlySet<number>,
  confirmedOnly: boolean,
  who: WhoToEmail = 'everyone',
  sameDomain: Pick<ReadonlySet<number>, 'has'> = new Set(),
): { groups: ReviewGroup[]; holds: Map<number, Hold | null> } {
  const isIn = (companies: Pick<ReadonlySet<number>, 'has'>, { companyId }: RankedLead) => companyId !== null && companies.has(companyId);
  const hold = (lead: RankedLead, to: WhoToEmail) => holdFor(lead, { inTouch: isIn(inTouch, lead), sameDomain: isIn(sameDomain, lead), confirmedOnly, who: to });
  const holds = new Map(leads.map((lead) => [lead.id, hold(lead, who)]));
  const groups = rankByCompany(leads).map((group) => {
    const contacts = [group.best, ...group.others];
    const [best, ...others] = contacts.sort((a, b) => Number(holds.get(a.id) !== null) - Number(holds.get(b.id) !== null) || compareContacts(a, b));
    return { best: best!, others, hold: holds.get(best!.id) ?? null };
  });
  const upToYou = (group: ReviewGroup) => group.hold !== null && hold(group.best, 'everyone') === null;
  const place = (group: ReviewGroup) => (group.hold === null ? 0 : upToYou(group) ? 1 : 2);
  return { groups: [0, 1, 2].flatMap((n) => groups.filter((group) => place(group) === n)), holds };
}

/**
 * The review queue, or the approved list, one entry per company (its best contact, plus the others to switch
 * to): companies that can be emailed now first, each part best company first. See services/priority.ts.
 */
export async function reviewGroups(filters: LeadFilters): Promise<{ groups: ReviewGroup[]; holds: Map<number, Hold | null>; held: FirstEmailRules['held'] }> {
  const [leads, { confirmedOnly, who, held }] = await Promise.all([prisma.lead.findMany({ where: leadWhere(filters), select: RANKED_LEAD_SELECT }), firstEmailRules()]);
  const inTouch = await companiesInTouch(leads.map((lead) => lead.companyId));
  const { groups, holds } = groupBySendability(leads, inTouch, confirmedOnly, who, held);
  const wanted = filters.send === 'now' ? groups.filter((g) => g.hold === null) : filters.send === 'held' ? groups.filter((g) => g.hold !== null) : groups;
  return { groups: wanted, holds, held };
}

async function getReviewableLead(id: number) {
  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) throw new UserError(`Lead #${id} not found`);
  if (!REVIEWABLE.includes(lead.status)) {
    throw new UserError(`${lead.email} was already contacted (${lead.status.toLowerCase().replace('_', ' ')}); it can't be changed here.`);
  }
  // An email that waits to go out was written before your change, so it's taken back. One on its way can't be.
  for (const open of await openEmails({ id })) {
    if (!(await takeBack(open, 'you changed something on the Review page'))) throw new UserError(`An email to ${lead.email} may have gone out already. See "Emails that need you" on the Outreach page.`);
  }
  return lead;
}

export interface LeadEdit {
  personalizedLine?: string | null;
  /** The contact's name; its first word is used in "Hi <name>,", whatever the app thinks of it. Empty = "Hi there,". */
  name?: string | null;
}

/** Saves an edited opening line and/or name. Clearing the line of an approved lead un-approves it. */
export async function editLead(id: number, edit: LeadEdit) {
  const lead = await getReviewableLead(id);
  const data: Prisma.LeadUpdateInput = { reviewedAt: new Date() };
  if (edit.personalizedLine !== undefined) {
    const line = edit.personalizedLine?.replace(/\s+/g, ' ').trim() || null;
    if (line !== lead.personalizedLine) {
      data.personalizedLine = line;
      data.lineSource = line ? 'MANUAL' : null;
      if (!line && lead.status === 'READY') data.status = 'NEW';
    }
  }
  if (edit.name !== undefined) {
    const name = cleanText(edit.name);
    data.name = name?.toLowerCase() === GREETING_FALLBACK ? null : name;
    data.nameByHand = true;
  }
  return prisma.lead.update({ where: { id }, data });
}

/** approve (READY, needs an opening line), back to the queue (NEW), or reject (REJECTED). */
export async function setLeadStatus(id: number, status: 'READY' | 'NEW' | 'REJECTED') {
  const lead = await getReviewableLead(id);
  if (status === 'READY' && !lead.personalizedLine?.trim()) {
    throw new UserError(`${lead.email} has no opening line yet; write one or run personalize first.`);
  }
  return prisma.lead.update({ where: { id }, data: { status, reviewedAt: new Date() } });
}

const HAS_LINE: Prisma.LeadWhereInput = { AND: [{ personalizedLine: { not: null } }, { NOT: { personalizedLine: '' } }] };

/** Approves these leads if they're still queued and have an opening line. */
export async function approveLeads(ids: readonly number[]): Promise<number> {
  const { count } = await prisma.lead.updateMany({
    where: { AND: [{ id: { in: [...ids] }, status: 'NEW' }, HAS_LINE] },
    data: { status: 'READY', reviewedAt: new Date() },
  });
  return count;
}

/**
 * Approves every queued contact with an opening line at companies scoring at least `minScore`. Only a
 * company's best contact is emailed; the others wait, and are used only if that one bounces. With `sendableOnly`,
 * contacts who wouldn't get an email yet stay in Review. Shared inboxes, and companies that have shut down, that "Who to
 * email" leaves out or that wait for another one with their email domain, always stay: they're for you to look at one by one.
 */
export async function approveAll(minScore: number, city?: CityFilter, sendableOnly = false): Promise<number> {
  const { who, notHeld, sendable } = await firstEmailRules();
  const where: Prisma.LeadWhereInput = {
    AND: [leadWhere({ view: 'review', city, minScore }), HAS_LINE, directContact(), NOT_SHUT_DOWN, notHeld, rightTypeLeadWhere(who), ...(sendableOnly ? [sendable] : [])],
  };
  const { count } = await prisma.lead.updateMany({ where, data: { status: 'READY', reviewedAt: new Date() } });
  return count;
}

/**
 * Words in a contact's name or mailbox that mean an organisation, a list or an account rather than a
 * person: "NIIT Limited", "Popular Guides", renewals@, ttdemo@.
 */
const NOT_A_PERSON =
  /(?:^|[^a-z])(?:limited|ltd|pvt|private|inc|llp|llc|corp|company|technologies|solutions|systems|services|guides?|team|support|admin|office|desk|renewals?|subscriptions?|orders?|noreply)(?:$|[^a-z])|demo|test/i;

/** Why this contact needs a person's look before it's emailed, or null when auto-approve may send it. */
export function autoApproveProblem(email: string, name: string | null): string | null {
  const local = email.slice(0, email.indexOf('@')).toLowerCase();
  if (isFreeEmail(email)) return "a personal address (Gmail...), not the company's";
  if (NOT_A_PERSON.test(local) || isDepartmentMailbox(local.split(/[._+\-\d]+/).filter(Boolean))) {
    return 'a department or account mailbox, not a person';
  }
  return name && NOT_A_PERSON.test(name) ? `the name "${name}" isn't a person's` : null;
}

/** AUTO_APPROVE_CITIES: the company's saved city or its listing's locality is one of them (any, when empty). */
export const inAutoApproveArea = (city: string | null, locality: string | null, places: readonly string[]): boolean =>
  places.length === 0 || [city, locality].some((place) => place !== null && places.includes(placeKey(place)));

/**
 * AUTO_APPROVE_MIN_SCORE: queued leads with a HIGH-confidence contact and an opening line, at companies
 * scoring at least that, become READY without a review. Contacts that don't look like a person's own
 * mailbox (autoApproveProblem), or whose mail server didn't confirm the mailbox (unless SEND_UNCONFIRMED),
 * stay in Review, as do companies you added yourself (you'll want to read what they get) and those that have shut
 * down, that "Who to email" leaves out or that wait for another one with their email domain. Returns how many (0 when disabled).
 */
export async function autoApprove(): Promise<number> {
  if (env.AUTO_APPROVE_MIN_SCORE === undefined) return 0;
  const { who, notHeld } = await firstEmailRules();
  const candidates = await prisma.lead.findMany({
    where: {
      AND: [
        leadWhere({ view: 'review', minScore: env.AUTO_APPROVE_MIN_SCORE }),
        { confidence: 'HIGH' },
        HAS_LINE,
        { company: { pickedAt: null } },
        NOT_SHUT_DOWN,
        notHeld,
        rightTypeLeadWhere(who),
        // Unconfirmed mailboxes get no first email (SEND_UNCONFIRMED), so they wait in Review.
        env.SEND_UNCONFIRMED ? {} : { mailboxCheck: 'valid' },
      ],
    },
    select: { id: true, email: true, name: true, company: { select: { locality: true, city: { select: { name: true } } } } },
  });
  const ids = candidates
    .filter(({ email, name, company }) => inAutoApproveArea(company?.city?.name ?? null, company?.locality ?? null, env.AUTO_APPROVE_CITIES) && !autoApproveProblem(email, name))
    .map((lead) => lead.id);
  const { count } = await prisma.lead.updateMany({ where: { AND: [{ id: { in: ids }, status: 'NEW' }, HAS_LINE] }, data: { status: 'READY' } });
  return count;
}

export interface EmailPreview {
  leadId: number;
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Where its wording comes from (the job email for companies you asked for a job). */
  template: string;
  /** File name of the resume that would be attached, or null when there's no file to attach. */
  attachment: string | null;
  /** Things to fix before sending for real (example .env values, missing resume...). */
  setupIssues: string[];
}

/** The initial email exactly as it would be sent to this lead. */
export async function previewEmail(id: number): Promise<EmailPreview> {
  const lead = await prisma.lead.findUnique({ where: { id }, include: { company: { select: EMAIL_COMPANY_SELECT } } });
  if (!lead) throw new UserError(`Lead #${id} not found`);
  const email = await composeEmail('initial', { lead, company: lead.company });
  return {
    leadId: lead.id,
    to: recipientName(lead, lead.company) ? `${lead.name} <${lead.email}>` : lead.email,
    subject: email.subject ?? '',
    text: email.text,
    html: email.html,
    template: `templates/${templateFor('initial', lead.company)}.md`,
    attachment: resumeAttachment(lead.company)?.filename ?? null,
    setupIssues: await sendingSetupIssues(),
  };
}

/** Companies with a contact in the queue: one email each (contacts without a company count alone). */
export async function companiesToReview(city?: CityFilter, kind: LeadFilters['kind'] = 'all'): Promise<number> {
  return countCompanies(leadWhere({ view: 'review', city, kind }));
}

/** Qualifying companies that aren't in the queue because all they publish is a shared inbox. */
export async function companiesWithSharedInboxOnly(city?: CityFilter): Promise<number> {
  if (env.SHARED_INBOXES) return 0;
  return prisma.company.count({
    where: {
      score: { gte: env.MIN_SCORE },
      enrichedAt: { not: null },
      ...inCity(city),
      leads: { some: { status: 'NEW' }, none: { status: { not: 'REJECTED' }, ...reachableContact() } },
    },
  });
}

const countCompanies = async (where: Prisma.LeadWhereInput): Promise<number> =>
  (await prisma.lead.groupBy({ by: ['companyId'], where, _count: true })).reduce((sum, group) => sum + (group.companyId === null ? group._count : 1), 0);

export async function reviewCounts(city?: CityFilter) {
  const { sendable } = await firstEmailRules();
  const count = (where: Prisma.LeadWhereInput) => prisma.lead.count({ where });
  const [toReview, sharedOnly, products, contacts, withoutLine, ruleBased, ready, rejected, canSend, readyCompanies, readySendable] = await Promise.all([
    companiesToReview(city),
    // Companies in the queue's range whose only contacts are shared inboxes (reach them on LinkedIn).
    companiesWithSharedInboxOnly(city),
    // Of those, companies selling their own product.
    companiesToReview(city, 'product'),
    count(leadWhere({ view: 'review', city })),
    count({ AND: [leadWhere({ view: 'review', city }), { personalizedLine: null }] }),
    count({ AND: [leadWhere({ view: 'review', city }), { lineSource: 'FALLBACK' }] }),
    count(leadWhere({ view: 'ready', city })),
    count(leadWhere({ view: 'rejected', city })),
    countCompanies({ AND: [leadWhere({ view: 'review', city }), sendable] }),
    countCompanies(leadWhere({ view: 'ready', city })),
    countCompanies({ AND: [leadWhere({ view: 'ready', city }), sendable] }),
  ]);
  return {
    // Of the companies to review, the ones whose email goes out once approved.
    sendable: canSend,
    // Approved companies whose email doesn't go out for now.
    held: readyCompanies - readySendable,
    readyCompanies,
    toReview,
    sharedOnly,
    products,
    contacts,
    withoutLine,
    ruleBased,
    ready,
    rejected,
  };
}
