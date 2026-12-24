import { env } from '../config/env.js';
import { REPLY_WITHIN_DAYS } from '../config/sending.js';
import { prisma, type Conversation, type LeadStatus } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { addDays, startOfDay } from '../utils/time.js';
import { cancelEmails } from './outbox.js';

// What happens after a company answers: whose turn it is, where it stands (a call, a test task, an
// interview), and what to remember. One conversation per company, however many contacts it has.

export const STAGES = ['replied', 'call', 'task', 'interview', 'offer', 'closed'] as const;
export type Stage = (typeof STAGES)[number];
export const CHANNELS = ['email', 'linkedin', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];

type Turn = Pick<Conversation, 'stage' | 'repliedAt' | 'answeredAt' | 'nextAt'>;

/** They wrote last, and the conversation isn't over. */
export const yourTurn = (c: Turn): boolean => c.stage !== 'closed' && (c.answeredAt === null || c.answeredAt < c.repliedAt);

/** You've left them waiting longer than REPLY_WITHIN_DAYS. */
export const overdue = (c: Turn, now = new Date()): boolean => yourTurn(c) && c.repliedAt < addDays(now, -REPLY_WITHIN_DAYS);

/** The call, interview or deadline is today, or passed without being cleared. */
export const nextIsDue = (c: Turn, now = new Date(), timeZone = env.TIMEZONE): boolean =>
  c.stage !== 'closed' && c.nextAt !== null && c.nextAt < addDays(startOfDay(now, timeZone), 1);

/** Yours to answer first (the longest-waiting on top), then by what comes next, then the latest; closed ones last. */
export function compareConversations(a: Turn, b: Turn): number {
  const rank = (c: Turn) => (c.stage === 'closed' ? 3 : yourTurn(c) ? 0 : c.nextAt ? 1 : 2);
  return (
    rank(a) - rank(b) ||
    (rank(a) === 0 ? a.repliedAt.getTime() - b.repliedAt.getTime() : rank(a) === 1 ? a.nextAt!.getTime() - b.nextAt!.getTime() : b.repliedAt.getTime() - a.repliedAt.getTime())
  );
}

/** They wrote: starts the conversation, or makes it your turn again (a closed one opens up). */
export async function recordReply(companyId: number, repliedAt: Date, channel: Channel): Promise<void> {
  const before = await prisma.conversation.findUnique({ where: { companyId } });
  if (!before) {
    await prisma.conversation.createMany({ data: [{ companyId, repliedAt, channel }], skipDuplicates: true });
  } else if (repliedAt > before.repliedAt) {
    await prisma.conversation.update({ where: { companyId }, data: { repliedAt, ...(before.stage === 'closed' ? { stage: 'replied' } : {}) } });
  }
}

/** You wrote back at this time. */
export async function recordAnswer(companyId: number, answeredAt: Date): Promise<boolean> {
  const { count } = await prisma.conversation.updateMany({
    where: { companyId, repliedAt: { lt: answeredAt }, OR: [{ answeredAt: null }, { answeredAt: { lt: answeredAt } }] },
    data: { answeredAt },
  });
  return count > 0;
}

const AWAITING: LeadStatus[] = ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2'];

/** They answered on LinkedIn or by phone: the conversation starts, and the company gets no more emails. */
export async function startConversation(companyId: number, channel: Channel): Promise<void> {
  if (!(await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new UserError('Company not found');
  await recordReply(companyId, new Date(), channel);
  await prisma.lead.updateMany({ where: { companyId, status: { in: AWAITING } }, data: { status: 'REPLIED' } });
  await cancelEmails({ companyId }, 'you are in a conversation with the company');
}

export interface ConversationEdit {
  stage?: Stage;
  notes?: string | null;
  nextAt?: Date | null;
  /** True: you answered them. False: it's still your turn. */
  answered?: boolean;
}

export async function editConversation(companyId: number, { answered, ...edit }: ConversationEdit): Promise<Conversation> {
  if (!(await prisma.conversation.findUnique({ where: { companyId } }))) throw new UserError('No conversation with this company yet.');
  return prisma.conversation.update({ where: { companyId }, data: { ...edit, ...(answered === undefined ? {} : { answeredAt: answered ? new Date() : null }) } });
}

/** Every conversation, the ones that need you first. */
export async function listConversations(now = new Date()) {
  const rows = await prisma.conversation.findMany({
    include: {
      company: {
        select: {
          id: true, name: true, score: true, website: true, domain: true, openRole: true, linkedinUrl: true,
          city: { select: { name: true } },
          leads: {
            where: { status: { in: [...AWAITING, 'REPLIED', 'UNSUBSCRIBED'] } },
            orderBy: { lastContactedAt: 'desc' },
            select: {
              email: true, name: true, status: true, subject: true,
              inboxEvents: { where: { type: { in: ['REPLY', 'OPT_OUT'] } }, orderBy: { receivedAt: 'desc' }, take: 3, select: { type: true, snippet: true, receivedAt: true, fromEmail: true, messageId: true } },
            },
          },
        },
      },
    },
  });
  return rows.sort(compareConversations).map(({ company, ...c }) => {
    const { leads, city, ...rest } = company;
    const contact = leads.find((lead) => lead.inboxEvents.length > 0) ?? leads[0] ?? null;
    return {
      ...c,
      yourTurn: yourTurn(c),
      overdue: overdue(c, now),
      nextIsDue: nextIsDue(c, now),
      company: { ...rest, city: city?.name ?? null },
      contact: contact && { email: contact.email, name: contact.name },
      messages: leads.flatMap((lead) => lead.inboxEvents).sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime()).slice(0, 3),
    };
  });
}

/** For the menu and Overview: conversations waiting on you, and what's on today. */
export async function conversationCounts(now = new Date()) {
  const open = await prisma.conversation.findMany({ where: { stage: { not: 'closed' } } });
  return {
    open: open.length,
    yourTurn: open.filter(yourTurn).length,
    overdue: open.filter((c) => overdue(c, now)).length,
    due: open.filter((c) => nextIsDue(c, now)).length,
  };
}
