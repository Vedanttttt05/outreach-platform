import { Prisma, prisma, type EmailSource } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import type { CompanyType } from '../generated/prisma/enums.js';
import { activeField, isBigCompany } from './activeProfile.js';
import { hasShutDown } from './closedCompany.js';
import { isSharedInbox } from './emailExtractor.js';
import { isHiringNow } from './openings.js';
import { rescoreCompany } from './rescore.js';

// "Who to email" (Setup): every company that qualifies, or only product companies and other companies that
// are hiring. It holds for auto-approve, the autopilot and each email as it goes out, follow-ups too. An agency is never
// written to under "product", even one that's hiring, and an unclear company waits until you say what it is;
// approving either by hand isn't enough ("Email anyway" is). A company you wrote to before you narrowed it down gets no
// further follow-ups, until its answer or the setting changes.
//
// Only in fields that tell their companies apart (Field.targeting): the others email everyone.

export const WHO_TO_EMAIL = ['everyone', 'product'] as const;
export type WhoToEmail = (typeof WHO_TO_EMAIL)[number];

const SETTING = 'whoToEmail';

/** The setting, kept in the database: every computer running the app follows it. "everyone" until you choose. */
export async function whoToEmail(): Promise<WhoToEmail> {
  if (!activeField().targeting) return 'everyone';
  const stored = (await prisma.appSetting.findUnique({ where: { key: SETTING } }))?.value;
  return stored === 'product' ? 'product' : 'everyone';
}

export async function setWhoToEmail(who: WhoToEmail): Promise<void> {
  await prisma.appSetting.upsert({ where: { key: SETTING }, create: { key: SETTING, value: who }, update: { value: who } });
}

/** Why a company's type keeps its contacts from getting an email. */
export type TypeHold = 'large' | 'agency' | 'unclear' | 'not_fit';

/** What decides it, about a contact and its company. */
export const TYPE_HOLD_SELECT = {
  email: true,
  emailSource: true,
  company: { select: { domain: true, companyType: true, hiring: true, openings: true, pickedAt: true, emailAnywayAt: true, closedNotice: true, openByYouAt: true } },
} satisfies Prisma.LeadSelect;

export interface TypeHoldFacts {
  email?: string;
  emailSource: EmailSource;
  company: {
    domain?: string | null;
    companyType?: CompanyType | null;
    hiring?: boolean | null;
    openings?: unknown;
    pickedAt?: Date | null;
    emailAnywayAt?: Date | null;
    closedNotice?: string | null;
    openByYouAt?: Date | null;
  } | null;
}

/** An address you typed in that is one person's, not a company's shared inbox. */
const personYouTyped = ({ email, emailSource }: TypeHoldFacts): boolean => emailSource === 'MANUAL' && (email === undefined || !isSharedInbox(email));

/**
 * Why this contact gets no email, first or follow-up, because of what its company is, or null. A company too big for a cold
 * email never gets one, whatever the setting, except at the address of a person there that you typed in.
 */
export function typeHold(lead: TypeHoldFacts, who: WhoToEmail): TypeHold | null {
  if (!activeField().targeting) return null;
  const { company } = lead;
  if ((company?.companyType === 'LARGE' || isBigCompany(company?.domain ?? null)) && !personYouTyped(lead)) return 'large';
  if (who === 'everyone' || company?.pickedAt || company?.emailAnywayAt) return null;
  switch (company?.companyType ?? null) {
    case 'PRODUCT':
      return null;
    case 'AGENCY':
      return 'agency';
    case 'OTHER':
      return company && isHiringNow(company) ? null : 'not_fit';
    default: // not worked out yet, too
      return 'unclear';
  }
}

/** The companies "product" writes to. */
const PRODUCT_OR_HIRING: Prisma.CompanyWhereInput = {
  OR: [
    { pickedAt: { not: null } },
    { emailAnywayAt: { not: null } },
    { companyType: 'PRODUCT' },
    { companyType: 'OTHER', OR: [{ hiring: true }, { openings: { not: Prisma.DbNull } }] },
  ],
};

/** typeHold for companies in the database: the ones whose type lets them get an email. */
export function rightTypeWhere(who: WhoToEmail): Prisma.CompanyWhereInput {
  if (!activeField().targeting) return {};
  const notLarge: Prisma.CompanyWhereInput = { OR: [{ companyType: null }, { companyType: { not: 'LARGE' } }] };
  return who === 'everyone' ? notLarge : { AND: [notLarge, PRODUCT_OR_HIRING] };
}

/** typeHold for contacts in the database. */
export function rightTypeLeadWhere(who: WhoToEmail): Prisma.LeadWhereInput {
  if (!activeField().targeting) return {};
  const large: Prisma.LeadWhereInput = { emailSource: 'MANUAL', company: { companyType: 'LARGE' } };
  if (who === 'everyone') return { OR: [{ companyId: null }, { company: rightTypeWhere(who) }, large] };
  return { OR: [{ company: rightTypeWhere(who) }, { AND: [large, { company: PRODUCT_OR_HIRING }] }] };
}

/**
 * Why this contact's company gets no email as things are now, in words: you may have switched the setting, said what it is,
 * or its website was read again since the email was queued. The same for a first email and a follow-up.
 */
export async function companyHoldNow(leadId: number): Promise<string | null> {
  const [lead, who] = await Promise.all([prisma.lead.findUnique({ where: { id: leadId }, select: TYPE_HOLD_SELECT }), whoToEmail()]);
  if (!lead) return null;
  if (hasShutDown(lead.company)) return `its website says it has shut down: “${lead.company!.closedNotice}”`;
  const hold = typeHold(lead, who);
  return hold && TYPE_HOLD_REASONS[hold];
}

/**
 * What "product" does to the companies you've approved: how many get their email, and how many wait because of
 * what they are. Shown next to the setting, before you choose it.
 */
export async function approvedByType(): Promise<Record<TypeHold | 'emailed', number>> {
  const counts = { emailed: 0, large: 0, agency: 0, unclear: 0, not_fit: 0 };
  if (!activeField().targeting) return counts;
  const leads = await prisma.lead.findMany({ where: { status: 'READY' }, select: { id: true, companyId: true, ...TYPE_HOLD_SELECT } });
  const holds = new Map<string, TypeHold | null>();
  for (const lead of leads) {
    if (hasShutDown(lead.company)) continue; // gets none either way
    const company = lead.companyId === null ? `contact ${lead.id}` : `company ${lead.companyId}`;
    // One contact who can be written to is enough.
    if (holds.get(company) !== null) holds.set(company, typeHold(lead, 'product'));
  }
  for (const hold of holds.values()) counts[hold ?? 'emailed']++;
  return counts;
}

const notFound = (id: number) => () => {
  throw new UserError(`Company #${id} not found`);
};

/** Your word on what a company is (null takes it back), which counts more than its site and the AI check. Its score follows at once. */
export async function sayType(companyId: number, type: 'PRODUCT' | 'AGENCY' | null): Promise<void> {
  await prisma.company.update({ where: { id: companyId }, data: { typeByYou: type } }).catch(notFound(companyId));
  await rescoreCompany(companyId);
}

/** Email this company although "Who to email" leaves its type out, or not any more. */
export async function emailAnyway(companyId: number, anyway: boolean): Promise<void> {
  await prisma.company.update({ where: { id: companyId }, data: { emailAnywayAt: anyway ? new Date() : null } }).catch(notFound(companyId));
}

/** Each hold as the end of "Not sent: ...". */
export const TYPE_HOLD_REASONS: Readonly<Record<TypeHold, string>> = {
  large: 'it’s too big for a cold email; apply on its site instead',
  agency: 'it works for clients, and you email product companies only',
  unclear: 'it isn’t clear yet whether it’s a product company; click its name and say so',
  not_fit: 'it’s another line of business and isn’t hiring',
};
