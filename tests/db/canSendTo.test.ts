import { describe, expect, it, vi } from 'vitest';
import { BOUNCE_GUARD, INBOX_FRESH_HOURS, WARMUP_DAILY_LIMITS } from '../../src/config/sending.js';
import { prisma, type EmailType, type Lead } from '../../src/db/client.js';
import { markInboxChecked } from '../../src/services/appSettings.js';
import { setWhoToEmail } from '../../src/services/whoToEmail.js';
import { change, rulesTest, type Rule } from './canSend.js';
import { company, contact } from './factories.js';
import { approved, emailedBefore, leftBehind, run, tendUntil } from './sending.js';

// When one contact's email doesn't go out: it's taken back, and planned again once it may.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

/** This many emails went out today, to other companies. */
async function sentToday(count: number, at: Parameters<typeof company>[1] = {}, type: EmailType = 'INITIAL'): Promise<void> {
  for (let i = 0; i < count; i++) {
    const lead = await contact(await company(`Got one today ${i}`, at), { status: 'SENT', lastContactedAt: new Date() });
    await prisma.emailLog.create({ data: { leadId: lead.id, type, subject: 'Hi', body: 'Hi', messageId: `<today-${i}@mail.example>`, sentAt: new Date() } });
  }
}
const atYourCompany = (name: string) => approved(name, {}, { pickedAt: new Date() });
const setStatus = (status: Lead['status']) => (leads: readonly Lead[]) => prisma.lead.updateMany({ where: { id: { in: leads.map((lead) => lead.id) } }, data: { status } });
const setTypes = (companyType: 'AGENCY' | 'UNCLEAR' | 'PRODUCT') => (leads: readonly Lead[]) => prisma.company.updateMany({ where: { id: { in: leads.map((lead) => lead.companyId!) } }, data: { companyType } });
/** "Who to email" is "product", and then their type changes. */
const turnsOut = (companyType: 'AGENCY' | 'UNCLEAR', because: string): Rule => ({ hold: async (leads) => (await setWhoToEmail('product'), setTypes(companyType)(leads)), because, lift: setTypes('PRODUCT') });
/** Each company's website says that it has shut down, until you say that it's still open. */
const SHUTS_DOWN: Rule = {
  hold: (leads) => prisma.company.updateMany({ where: { id: { in: leads.map((lead) => lead.companyId!) } }, data: { closedNotice: 'We have shut down.' } }),
  because: 'its website says it has shut down: “We have shut down.”',
  lift: (leads) => prisma.company.updateMany({ where: { id: { in: leads.map((lead) => lead.companyId!) } }, data: { openByYouAt: new Date() } }),
};
/** Someone else at each company gets this status. */
const colleagues = (status: Lead['status']) => async (leads: readonly Lead[]) => {
  for (const lead of leads) await contact({ id: lead.companyId!, domain: 'colleague.example' }, { status });
};
const noColleagues = () => prisma.lead.deleteMany({ where: { email: { endsWith: '@colleague.example' } } });

describe('an email doesn’t go out', async () => {
  const { server, holds } = await rulesTest();

  holds('once DAILY_LIMIT is used up', { hold: async () => (await sentToday(3), change({ DAILY_LIMIT: 3 })), because: "today's limit of 3", lift: () => change({ DAILY_LIMIT: 25 }) }, 'is taken back');
  holds('once the warm-up’s limit is used up', { hold: async () => (await sentToday(WARMUP_DAILY_LIMITS[0]), change({ SEND_WARMUP: true })), because: `today's limit of ${WARMUP_DAILY_LIMITS[0]}`, lift: () => change({ SEND_WARMUP: false }) }, 'is taken back');
  holds('to your own companies once PICKS_DAILY_LIMIT is used up', {
    contacts: atYourCompany,
    hold: async () => (await sentToday(2, { pickedAt: new Date() }), change({ PICKS_DAILY_LIMIT: 2 })),
    because: "today's limit of 2",
    lift: () => change({ PICKS_DAILY_LIMIT: 10 }),
  }, 'is taken back');
  holds('to an agency, with “Who to email” on product companies', turnsOut('AGENCY', 'works for clients'), 'is taken back');
  holds('to an unclear company, with “Who to email” on product companies', turnsOut('UNCLEAR', 'clear yet'), 'is taken back');
  holds('to a company that has shut down', SHUTS_DOWN, 'is taken back');
  holds('to a company of yours that has shut down', { ...SHUTS_DOWN, contacts: atYourCompany }, 'is taken back');
  holds('to an unconfirmed mailbox while many emails bounce', {
    contacts: (name) => (change({ SEND_UNCONFIRMED: true }), approved(name, { mailboxCheck: 'catch_all' })),
    hold: async () => {
      for (let i = 0; i < BOUNCE_GUARD.minBounces; i++) await emailedBefore(`Bounced ${i}`, { status: 'BOUNCED', mailboxCheck: 'catch_all' });
    },
    because: "didn't confirm",
    lift: () => prisma.lead.updateMany({ where: { status: 'BOUNCED' }, data: { status: 'FOLLOWUP_2' } }),
  }, 'is taken back');
  holds('to a contact you rejected', { hold: setStatus('REJECTED'), because: "isn't approved any more", lift: setStatus('READY') }, 'is taken back');
  holds('to a company where someone else got one', { hold: colleagues('SENT'), because: 'already in touch', lift: noColleagues }, 'is taken back');
  holds('to a company with the same email domain as another one that got one', {
    hold: async (leads) => {
      for (const { email } of leads) await contact(await company(`Also ${email}`), { email: `other-${email}`, status: 'SENT' });
    },
    because: /^you are already in touch with Also asha\d+@(\S+), which has the same email domain \(\1\)/,
    lift: () => prisma.lead.deleteMany({ where: { email: { startsWith: 'other-' } } }),
  }, 'is taken back');
  holds('to a company you talk to on LinkedIn', {
    hold: async (leads) => {
      for (const lead of leads) await prisma.conversation.create({ data: { companyId: lead.companyId!, channel: 'linkedin', repliedAt: new Date() } });
    },
    because: 'already in touch',
    lift: () => prisma.conversation.deleteMany(),
  }, 'is taken back');

  describe('as a follow-up', () => {
    holds('once FOLLOWUP_DAILY_LIMIT is used up', {
      type: 'FOLLOWUP_1',
      hold: async () => (await sentToday(3, {}, 'FOLLOWUP_1'), change({ FOLLOWUP_DAILY_LIMIT: 3 })),
      because: "today's limit of 3 follow-ups",
      lift: () => change({ FOLLOWUP_DAILY_LIMIT: 20 }),
    }, 'is taken back');
    holds('to someone who answered', { type: 'FOLLOWUP_1', hold: setStatus('REPLIED'), because: 'answered', lift: setStatus('SENT') }, 'is taken back');
    holds('to a company where someone else answered', { type: 'FOLLOWUP_1', hold: colleagues('REPLIED'), because: 'already in touch', lift: noColleagues }, 'is taken back');
    holds('to a company that has shut down', { ...SHUTS_DOWN, type: 'FOLLOWUP_1' }, 'is taken back');
    holds('to an agency, with “Who to email” on product companies', { ...turnsOut('AGENCY', 'works for clients'), type: 'FOLLOWUP_1' }, 'is taken back');
    holds('while the inbox wasn’t checked for hours', {
      type: 'FOLLOWUP_1',
      hold: () => markInboxChecked(new Date(Date.now() - (INBOX_FRESH_HOURS + 1) * 3_600_000)),
      because: 'inbox has to be checked',
      lift: () => undefined, // the next run checks it
    }, 'is taken back');
  });

  it('to both of two companies with the same email domain, also when both emails were saved already', async () => {
    const leads = [await approved('Shelfwise'), await approved('Shelfwise Analytics', { email: 'hr@shelfwise.example' })];
    for (const lead of leads) await leftBehind(lead);
    await tendUntil(async () => expect(await prisma.emailLog.count({ where: { sentAt: null } })).toBe(0));
    await run();
    expect(server.accepted).toHaveLength(1);
    expect((await prisma.lead.findMany()).map((lead) => lead.status).sort()).toEqual(['READY', 'SENT']);
  });

  it('…except follow-ups: they go on to two such companies that both got a first email before', async () => {
    const leads = [await emailedBefore('Shelfwise'), await emailedBefore('Shelfwise Analytics', { email: 'hr@shelfwise.example' })];
    expect(await run()).toMatchObject({ sent: 2, followupsSent: 2 });
    expect(server.accepted.map((email) => email.to).sort()).toEqual(leads.map((lead) => lead.email).sort());
  });

  it('from another Gmail account than the one it was written for', async () => {
    const lead = await approved('Acme');
    await leftBehind(lead);
    change({ GMAIL_USER: 'ravi@mail.example' });
    await tendUntil(async () => expect(await prisma.emailLog.count()).toBe(0));
    expect(server.accepted).toEqual([]);
    // The next run writes it again, from the new one.
    await run();
    expect(server.accepted.map((email) => [email.to, email.headers.get('from')])).toEqual([[lead.email, 'Asha Rao <ravi@mail.example>']]);
  });

  it('beyond its own limit, while the other kind goes on', async () => {
    change({ DAILY_LIMIT: 2, FOLLOWUP_DAILY_LIMIT: 1, PICKS_DAILY_LIMIT: 1 });
    for (const name of ['Before A', 'Before B']) await emailedBefore(name);
    for (const name of ['New A', 'New B', 'New C']) await approved(name);
    // Follow-ups to companies you added are follow-ups like the others.
    await emailedBefore('Yours before', {}, { pickedAt: new Date() });
    expect(await run()).toMatchObject({ sent: 3, followupsSent: 1, sentToday: 2, dailyLimit: 2, followupsSentToday: 1, followupsDailyLimit: 1, picksSentToday: 0 });
    expect(server.accepted).toHaveLength(3);
    // The next run says why the rest waits.
    expect(await run()).toMatchObject({ sent: 0, stoppedBecause: expect.stringMatching(/\(2\) for first emails\. .*\(1\) for follow-ups\. The rest goes out tomorrow\.$/) });
    expect(server.accepted).toHaveLength(3);
  });

  it('goes to the limit and not beyond, also with emails left behind', async () => {
    change({ DAILY_LIMIT: 3 });
    for (const name of ['A', 'B']) await leftBehind(await approved(name));
    for (const name of ['C', 'D', 'E']) await approved(name);
    await run();
    await tendUntil(async () => expect(await prisma.emailLog.count({ where: { sentAt: null } })).toBe(0));
    expect(server.accepted).toHaveLength(3);
    expect(await prisma.lead.count({ where: { status: 'READY' } })).toBe(2);
  });
});
