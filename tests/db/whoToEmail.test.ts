import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { prisma, type CompanyType, type Prisma } from '../../src/db/client.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { markInboxChecked } from '../../src/services/appSettings.js';
import { linkedinToday } from '../../src/services/linkedinToday.js';
import { dueFollowups, followupQueue, initialQueue, OUTREACH_LEAD_INCLUDE, planEmails, sendableWhere, sendStep } from '../../src/services/outreach.js';
import { RANKED_LEAD_SELECT } from '../../src/services/priority.js';
import { addPick } from '../../src/services/picks.js';
import { rescoreCompany } from '../../src/services/rescore.js';
import { approveAll, autoApprove, reviewCounts, reviewGroups, setLeadStatus } from '../../src/services/review.js';
import { emailAnyway, rightTypeLeadWhere, rightTypeWhere, sayType, setWhoToEmail, typeHold, WHO_TO_EMAIL, whoToEmail } from '../../src/services/whoToEmail.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact, emptyDatabase } from './factories.js';
import { startMailServer, useMailServer } from './mailServer.js';
import { goLive } from './sending.js';

// No lookups: every domain here is made up.
vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

const settings = env as { AUTO_APPROVE_MIN_SCORE?: number; AUTO_APPROVE_CITIES: string[] };

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  settings.AUTO_APPROVE_MIN_SCORE = 5;
  settings.AUTO_APPROVE_CITIES = [];
});

const HIRING = { hiring: true, openings: [{ title: 'Backend Intern', url: null, location: null, source: 'site' }] };
/** One company of each kind, each with a contact who could be emailed today. */
async function oneOfEach(status: 'NEW' | 'READY') {
  const at = async (name: string, data: Partial<Prisma.CompanyUncheckedCreateInput>, lead: Partial<Prisma.LeadUncheckedCreateInput> = {}) =>
    [name, await contact(await company(name, data), { status, ...lead })] as const;
  const plain = (companyType: CompanyType | null, extra: Partial<Prisma.CompanyUncheckedCreateInput> = {}) => ({ companyType, productName: null, ...extra });
  return new Map([
    await at('Product', { score: 6 }),
    await at('Product hiring', { score: 9, ...HIRING }),
    await at('Agency', plain('AGENCY', { score: 12 })),
    await at('Agency hiring', plain('AGENCY', { score: 15, ...HIRING })),
    await at('Unclear', plain('UNCLEAR', { score: 11 })),
    await at('Unclear hiring', plain('UNCLEAR', { score: 14, ...HIRING })),
    await at('No type yet', plain(null)),
    await at('Other', plain('OTHER')),
    await at('Other hiring', plain('OTHER', { hiring: true })),
    await at('Your agency', plain('AGENCY', { pickedAt: new Date() }), { emailSource: 'MANUAL' }),
    await at('Agency anyway', plain('AGENCY', { emailAnywayAt: new Date() })),
    await at('Large', { companyType: 'LARGE' }),
    await at('Large, a person you typed in', { companyType: 'LARGE', pickedAt: new Date() }, { emailSource: 'MANUAL' }),
  ]);
}
const PRODUCT_AND_HIRING = ['Agency anyway', 'Large, a person you typed in', 'Other hiring', 'Product', 'Product hiring', 'Your agency'];
const names = async (where: Prisma.LeadWhereInput) => (await prisma.lead.findMany({ where, select: { company: { select: { name: true } } } })).map((lead) => lead.company!.name).sort();

describe('the setting', () => {
  it('is "everyone" until you choose, and only means something where companies have types', async () => {
    expect(await whoToEmail()).toBe('everyone');
    await setWhoToEmail('product');
    expect(await whoToEmail()).toBe('product');
    setActiveProfile(profileSchema.parse({ field: 'design', role: 'UX design', jobTitle: 'UX designer', intro: 'a design student' }));
    expect(await whoToEmail()).toBe('everyone');
  });
});

describe('the queue of first emails', () => {
  const queue = async () => (await initialQueue(true)).queue.map((lead) => lead.company!.name);

  it('has everyone but companies too big for it, agencies last', async () => {
    await oneOfEach('READY');
    const order = await queue();
    expect(order).toHaveLength(12);
    expect(order).not.toContain('Large');
    // Yours, then product companies by score, the unclear ones, other businesses, and agencies whatever they score.
    expect(order.slice(2)).toEqual(['Product hiring', 'Product', 'Unclear hiring', 'Unclear', 'No type yet', 'Other hiring', 'Other', 'Agency hiring', 'Agency', 'Agency anyway']);
  });

  it('leaves out agencies, even hiring ones, and unclear companies when you email product companies only', async () => {
    await oneOfEach('READY');
    await setWhoToEmail('product');
    const { queue: emails, waiting, wrongType, unconfirmed } = await initialQueue(true);
    expect(emails.map((lead) => lead.company!.name).sort()).toEqual(PRODUCT_AND_HIRING);
    expect({ waiting, wrongType, unconfirmed }).toEqual({ waiting: 7, wrongType: 7, unconfirmed: 0 });
    // They stay approved: switching back sends them.
    expect(await prisma.lead.count({ where: { status: 'READY' } })).toBe(13);
  });

  it('is what the counts and the filters say, whatever the setting', async () => {
    await oneOfEach('READY');
    const leads = await prisma.lead.findMany({ select: { ...RANKED_LEAD_SELECT, company: { select: { ...RANKED_LEAD_SELECT.company.select, name: true } } } });
    for (const who of WHO_TO_EMAIL) {
      await setWhoToEmail(who);
      const expected = leads.filter((lead) => typeHold(lead, who) === null).map((lead) => lead.company!.name).sort();
      expect(await names(rightTypeLeadWhere(who)), who).toEqual(expected);
      expect(await names(sendableWhere(true, who)), who).toEqual(expected);
      expect((await queue()).sort(), who).toEqual(expected);
      const companies = (await prisma.company.findMany({ where: rightTypeWhere(who), select: { name: true } })).map((c) => c.name).sort();
      expect(companies, who).toEqual(expected.filter((name) => !name.startsWith('Large')));
      const counts = await reviewCounts();
      expect(counts.readyCompanies - counts.held, who).toBe(expected.length);
    }
  });
});

describe('the queue of follow-ups', () => {
  it('goes by the same rule as first emails, whatever the setting, and counts the ones it holds', async () => {
    const leads = await oneOfEach('READY');
    await prisma.lead.updateMany({ data: { status: 'SENT', lastContactedAt: new Date(Date.now() - 6 * 86_400_000) } });
    const queue = async () => {
      const { due, held } = await followupQueue();
      return { names: due.map((lead) => lead.company!.name).sort(), held };
    };
    expect(await queue()).toEqual({ names: [...leads.keys()].filter((name) => name !== 'Large').sort(), held: 1 });
    await setWhoToEmail('product');
    expect(await queue()).toEqual({ names: PRODUCT_AND_HIRING, held: 7 });
    // They stay where they are: nothing is lost when you switch back.
    expect(await prisma.lead.count({ where: { status: 'SENT' } })).toBe(13);
  });

  it('is what a run plans, next to the first emails', async () => {
    await contact(await company('Agency', { companyType: 'AGENCY', productName: null }), { status: 'SENT', lastContactedAt: new Date(Date.now() - 6 * 86_400_000) });
    const product = await contact(await company('Product'), { status: 'READY' });
    await setWhoToEmail('product');
    const plan = planEmails(await dueFollowups(), (await initialQueue(true)).queue, { left: { yours: 1, found: 1, followups: 1 } });
    expect(plan.map(([lead, type]) => [lead.id, type])).toEqual([[product.id, 'INITIAL']]);
  });
});

describe('approving', () => {
  it('auto-approves no agency and no unclear company under "product", even one that is hiring', async () => {
    await oneOfEach('NEW');
    await setWhoToEmail('product');
    // Companies you added wait for you to read their email, as ever.
    expect(await autoApprove()).toBe(4);
    expect(await names({ status: 'READY' })).toEqual(['Agency anyway', 'Other hiring', 'Product', 'Product hiring']);
  });

  it('auto-approves as before under "everyone"', async () => {
    await oneOfEach('NEW');
    expect(await autoApprove()).toBe(10);
    expect(await names({ status: 'NEW' })).toEqual(['Large', 'Large, a person you typed in', 'Your agency']);
  });

  it('never approves a shared inbox by itself, but shows a product company’s for you to decide', async () => {
    const startup = await contact(await company('Startup'), { email: 'info@startup.example', name: null, confidence: 'LOW' });
    await contact(await company('Unclear', { companyType: 'UNCLEAR' }), { email: 'info@unclear.example', name: null, confidence: 'LOW' });
    const better = await company('Better contact');
    await contact(better, { email: 'info@better.example', name: null, confidence: 'LOW' });
    const person = await contact(better);
    await setWhoToEmail('product');

    const { groups } = await reviewGroups({ view: 'review' });
    expect(groups.map((group) => [group.best.id, group.others.length, group.hold])).toEqual([[person.id, 0, null], [startup.id, 0, null]]);
    expect(await approveAll(0)).toBe(1);
    expect(await autoApprove()).toBe(0);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: startup.id } })).status).toBe('NEW');
    // By hand it's yours to send.
    await setLeadStatus(startup.id, 'READY');
    expect((await initialQueue(true)).queue.map((lead) => lead.id)).toContain(startup.id);
    // Its other contact bounced: the shared inbox is all that's left.
    await prisma.lead.update({ where: { id: person.id }, data: { status: 'BOUNCED' } });
    expect((await reviewGroups({ view: 'review' })).groups.map((group) => group.best.email)).toContain('info@better.example');
  });

  it('"Approve all" leaves the ones for you to look at', async () => {
    await oneOfEach('NEW');
    await setWhoToEmail('product');
    await approveAll(0);
    expect(await names({ status: 'READY' })).toEqual(PRODUCT_AND_HIRING);
  });

  it('approving an agency or an unclear company by hand does not send it', async () => {
    const leads = await oneOfEach('NEW');
    await setWhoToEmail('product');
    for (const name of ['Agency hiring', 'Unclear hiring']) await setLeadStatus(leads.get(name)!.id, 'READY');
    const { queue, wrongType } = await initialQueue(true);
    expect([queue.length, wrongType]).toEqual([0, 2]);
  });
});

describe('Review', () => {
  it('shows the ones waiting for your word after the ones that can go out, with why', async () => {
    await oneOfEach('NEW');
    await contact(await company('Unclear, unconfirmed', { companyType: 'UNCLEAR', score: 20 }), { mailboxCheck: 'unknown' });
    await setWhoToEmail('product');
    const { groups } = await reviewGroups({ view: 'review' });
    const rows = await prisma.lead.findMany({ select: { id: true, company: { select: { name: true } } } });
    const nameOf = new Map(rows.map((row) => [row.id, row.company!.name]));
    expect(groups.map((group) => [nameOf.get(group.best.id), group.hold]).slice(PRODUCT_AND_HIRING.length)).toEqual([
      ['Unclear hiring', 'unclear'], ['Unclear', 'unclear'], ['No type yet', 'unclear'],
      ['Other', 'not_fit'],
      ['Agency hiring', 'agency'], ['Agency', 'agency'],
      // Saying what these are wouldn't get them an email yet.
      ['Unclear, unconfirmed', 'unclear'], ['Large', 'large'],
    ]);
  });
});

describe('each first email as it goes out', async () => {
  const load = (id: number) => prisma.lead.findUniqueOrThrow({ where: { id }, include: OUTREACH_LEAD_INCLUDE });
  const server = await startMailServer();
  afterAll(() => server.close());
  beforeEach(async () => {
    server.reset();
    useMailServer(server.ports);
    await goLive();
  });

  it('is asked about once more: the setting or the company may have changed since the run was planned', async () => {
    const at = await company('Turns out an agency');
    const lead = await contact(at, { status: 'READY' });
    await setWhoToEmail('product');
    const planned = (await initialQueue(true)).queue[0]!;
    await prisma.company.update({ where: { id: at.id }, data: { companyType: 'AGENCY' } });

    const outcome = await sendStep(planned, 'INITIAL', { confirmedOnly: true });
    expect(outcome).toMatchObject({ status: 'skipped', reason: expect.stringContaining('works for clients') });
    expect(server.accepted).toEqual([]);
    expect(await load(lead.id)).toMatchObject({ status: 'READY', emailLogs: [] });

    // "Email anyway" sends it.
    await emailAnyway(at.id, true);
    expect(await sendStep(planned, 'INITIAL', { confirmedOnly: true })).toMatchObject({ status: 'sent' });
    expect(server.accepted.map((email) => email.to)).toEqual([lead.email]);
    expect((await load(lead.id)).status).toBe('SENT');
  });

  it('never goes to a big company’s shared inbox, even one you typed in, under either setting', async () => {
    const at = await company('Razorpay', { domain: 'razorpay.com', companyType: null, pickedAt: new Date() });
    const careers = await contact(at, { email: 'careers@razorpay.com', name: null, emailSource: 'MANUAL', status: 'READY' });
    const person = await contact(at, { email: 'asha.rao@razorpay.com', emailSource: 'MANUAL', status: 'READY' });
    for (const who of WHO_TO_EMAIL) {
      await setWhoToEmail(who);
      expect((await initialQueue(true)).queue.map((lead) => lead.id), who).toEqual([person.id]);
      expect(await sendStep(await load(careers.id), 'INITIAL', { confirmedOnly: true }), who).toMatchObject({ status: 'skipped', reason: expect.stringContaining('too big') });
    }
    expect(server.accepted).toEqual([]);
  });

  it('holds back follow-ups to an agency you wrote to before, until you say otherwise', async () => {
    const at = await company('Agency', { companyType: 'AGENCY', productName: null });
    const lead = await contact(at, {
      status: 'SENT', lastContactedAt: new Date(Date.now() - 6 * 86_400_000), subject: 'Backend internship', messageId: '<a@gmail.com>', lastMessageId: '<a@gmail.com>',
    });
    await prisma.emailLog.create({ data: { leadId: lead.id, type: 'INITIAL', subject: 'Backend internship', body: 'Hi', messageId: '<a@gmail.com>', sentAt: lead.lastContactedAt } });
    await setWhoToEmail('product');
    await markInboxChecked(); // they haven't answered
    // Also when a run had planned it before you chose.
    expect(await sendStep(await load(lead.id), 'FOLLOWUP_1', { confirmedOnly: true })).toMatchObject({ status: 'skipped', reason: expect.stringContaining('works for clients') });
    expect(server.accepted).toEqual([]);
    expect((await load(lead.id)).status).toBe('SENT');

    await emailAnyway(at.id, true);
    expect((await dueFollowups()).map((due) => due.id)).toEqual([lead.id]);
    expect(await sendStep(await load(lead.id), 'FOLLOWUP_1', { confirmedOnly: true })).toMatchObject({ status: 'sent' });
    expect(server.accepted).toHaveLength(1);
  });
});

describe('adding a big company yourself', () => {
  it('takes the address of a person there, and refuses its shared inboxes', async () => {
    await company('Razorpay', { domain: 'razorpay.com', website: 'https://razorpay.com', companyType: 'LARGE' });
    await expect(addPick({ email: 'careers@razorpay.com', pitch: 'job' })).rejects.toThrow('shared inbox');
    expect(await prisma.lead.count()).toBe(0);
    expect(await addPick({ email: 'asha.rao@razorpay.com', pitch: 'job' })).toMatchObject({ created: false, email: 'asha.rao@razorpay.com' });
    // At any other company, the inbox you typed in is yours to choose.
    await company('Startup', { website: 'https://startup.example' });
    expect(await addPick({ email: 'careers@startup.example', pitch: 'job' })).toMatchObject({ email: 'careers@startup.example' });
  });
});

describe('the daily LinkedIn list', () => {
  it('leaves out the same companies', async () => {
    for (const [name, companyType] of [['Startup', 'PRODUCT'], ['Agency', 'AGENCY'], ['Unclear', 'UNCLEAR'], ['Large', 'LARGE']] as const) {
      await contact(await company(name, { companyType, score: 8 }), { mailboxCheck: 'unknown' });
    }
    const listed = async () => {
      const { items } = await linkedinToday();
      const rows = await prisma.company.findMany({ where: { id: { in: items.map((item) => item.id) } }, select: { id: true, name: true } });
      return items.map((item) => rows.find((row) => row.id === item.id)!.name);
    };
    expect(await listed()).toEqual(['Startup', 'Unclear', 'Agency']);
    await setWhoToEmail('product');
    expect(await listed()).toEqual(['Startup']);
  });

  it('has no company whose shared inbox you approved', async () => {
    const lead = await contact(await company('Startup'), { email: 'hello@startup.example', name: null, confidence: 'LOW' });
    expect((await linkedinToday()).items).toHaveLength(1);
    await setLeadStatus(lead.id, 'READY');
    expect((await linkedinToday()).items).toEqual([]);
  });
});

describe('your answer', () => {
  it('sets the type and the score at once', async () => {
    const signs = { product: [], agency: ['services menu', 'client portfolio', 'asks for a quote'], namesCompany: true };
    const breakdown = [{ key: 'backendTech', rule: 'Backend tech', points: 3 }, { key: 'namedEmail', rule: 'Named or leader email', points: 2 }];
    const at = await company('Studio', { companyType: null, productName: null, productSignals: signs, scoreBreakdown: breakdown, score: 5 });
    await contact(at);
    const read = () => prisma.company.findUniqueOrThrow({ where: { id: at.id }, select: { companyType: true, score: true } });

    await rescoreCompany(at.id);
    expect(await read()).toEqual({ companyType: 'AGENCY', score: 1 });
    await sayType(at.id, 'PRODUCT');
    expect(await read()).toEqual({ companyType: 'PRODUCT', score: 11 });
    // Taking it back gives what the site said again.
    await sayType(at.id, null);
    expect(await read()).toEqual({ companyType: 'AGENCY', score: 1 });
    await expect(sayType(-1, 'AGENCY')).rejects.toThrow('not found');
  });
});
