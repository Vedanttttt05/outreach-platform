import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARED_EMAIL_DOMAINS } from '../../src/config/domains.js';
import { env } from '../../src/config/env.js';
import { prisma, type Lead, type Prisma } from '../../src/db/client.js';
import { describeOutreachEvent } from '../../src/jobs/send.js';
import { buildApp } from '../../src/server/app.js';
import { JobRunner } from '../../src/server/jobRunner.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { linkedinToday } from '../../src/services/linkedinToday.js';
import { dueFollowups, initialQueue } from '../../src/services/outreach.js';
import { approveAll, autoApprove, reviewCounts } from '../../src/services/review.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact, emptyDatabase } from './factories.js';
import { goLive, run } from './sending.js';

// Two companies in the list with addresses at the same email domain: only one of them gets a first email, in every field.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

const settings = env as { AUTO_APPROVE_MIN_SCORE?: number; AUTO_APPROVE_CITIES: string[] };
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp(new JobRunner());
});
afterAll(() => app.close());
beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  settings.AUTO_APPROVE_MIN_SCORE = 5;
  settings.AUTO_APPROVE_CITIES = [];
});

const get = async (url: string) => (await app.inject({ method: 'GET', url })).json() as any;
/** A company with one contact at this address, approved unless told otherwise. */
const at = async (name: string, email: string, lead: Partial<Prisma.LeadUncheckedCreateInput> = {}, data: Partial<Prisma.CompanyUncheckedCreateInput> = {}): Promise<Lead> =>
  contact(await company(name, data), { email, status: 'READY', ...lead });
const queued = async () => (await initialQueue(true)).queue.map((lead) => lead.email);
const becomes = (lead: Lead, status: Lead['status']) => prisma.lead.update({ where: { id: lead.id }, data: { status } });

describe.each([
  ['software', STUDENT],
  ['design', profileSchema.parse({ field: 'design', role: 'UX design', jobTitle: 'UX designer', intro: 'a design student' })],
  ['your own', profileSchema.parse({ field: 'custom', role: 'architecture', jobTitle: 'architect', intro: 'an architecture student', custom: { name: 'architecture', nameWords: ['architects'], siteWords: ['residential design'] } })],
])('in the field %s, of two companies with the same email domain', (_field, field) => {
  beforeEach(() => setActiveProfile(field));

  it('only the better one is emailed, and you see why the other one waits', async () => {
    const first = await at('Shelfwise', 'asha@shelfwise.example', {}, { score: 9 });
    const second = await at('Shelfwise Analytics', 'hr@shelfwise.example', {}, { score: 7 });
    await contact({ id: second.companyId!, domain: null }, { email: 'press@shelfwise.example', status: 'READY' });
    const acme = await at('Acme', 'ravi@acme.example', {}, { score: 8 });
    const listed = async () => (await get('/api/leads?view=ready')).items.map((lead: any) => [lead.email, lead.hold, lead.sameDomain]);
    const shelfwise = { id: first.companyId, name: 'Shelfwise', domain: 'shelfwise.example' };

    const { queue, ...waits } = await initialQueue(true);
    expect(queue.map((lead) => lead.email)).toEqual([first.email, acme.email]);
    expect(waits).toEqual({ waiting: 2, unconfirmed: 0, closed: 0, wrongType: 0, sameDomain: 2 });
    expect(await get('/api/outreach/status')).toMatchObject({ readyToSend: 2, waiting: 2, sameDomain: 2 });
    expect(await reviewCounts()).toMatchObject({ readyCompanies: 3, held: 1 });
    expect(await listed()).toEqual([[first.email, null, null], [acme.email, null, null], [second.email, 'same_domain', { ...shelfwise, inTouch: false }]]);

    // It got its email: the other one waits for good...
    for (const status of ['SENT', 'FOLLOWUP_2', 'REPLIED', 'UNSUBSCRIBED'] as const) {
      await becomes(first, status);
      expect(await queued(), status).toEqual([acme.email]);
      expect(await listed(), status).toEqual([[acme.email, null, null], [second.email, 'same_domain', { ...shelfwise, inTouch: true }]]);
    }
    // ...unless that email bounced.
    await becomes(first, 'BOUNCED');
    expect(await queued()).toEqual([acme.email, second.email]);
    expect(await reviewCounts()).toMatchObject({ readyCompanies: 2, held: 0 });
  });

  it('the other one isn’t approved without you, and isn’t on the LinkedIn list', async () => {
    const [waiting, open] = [{ status: 'NEW' }, { status: 'NEW', mailboxCheck: 'catch_all' }] as const;
    await at('In touch', 'asha@shelfwise.example', { status: 'SENT' });
    await at('Approved', 'asha@acme.example');
    const held = [await at('Shelfwise Analytics', 'ravi@shelfwise.example', waiting), await at('Acme Foods', 'ravi@acme.example', waiting)];
    await at('Shelfwise, no email', 'zoe@shelfwise.example', open);
    await at('Acme, no email', 'zoe@acme.example', open);
    await at('Free, no email', 'zoe@free.example', open);
    const free = await at('Free', 'ravi@freedom.example', waiting);

    expect((await get('/api/leads?view=review&send=held')).items.map((lead: any) => [lead.company.name, lead.hold, lead.sameDomain?.name, lead.sameDomain?.inTouch]).sort()).toEqual([
      ['Acme Foods', 'same_domain', 'Approved', false], ['Acme, no email', 'same_domain', 'Approved', false], ['Free, no email', 'unconfirmed', undefined, undefined],
      ['Shelfwise Analytics', 'same_domain', 'In touch', true], ['Shelfwise, no email', 'same_domain', 'In touch', true],
    ]);
    expect(await reviewCounts()).toMatchObject({ toReview: 6, sendable: 1 });
    const linkedin = (await linkedinToday()).items.map(({ id }) => id);
    expect((await prisma.company.findMany({ where: { id: { in: linkedin } }, select: { name: true } })).map((c) => c.name)).toEqual(['Free, no email']);

    expect(await approveAll(0, undefined, true)).toBe(1);
    await becomes(free, 'NEW');
    expect(await autoApprove()).toBe(1);
    await becomes(free, 'NEW');
    // The unconfirmed one too: that one you may approve before its mailbox is confirmed.
    expect(await approveAll(0)).toBe(2);
    expect((await prisma.lead.findMany({ where: { id: { in: held.map(({ id }) => id) } } })).map((lead) => lead.status)).toEqual(['NEW', 'NEW']);
  });
});

it('every address known of a company counts, also one that isn’t emailed', async () => {
  const first = await at('Shelfwise', 'asha@shelfwise.example', {}, { score: 9 });
  // Its approved contact has a Gmail address, but another one was at that domain, and you rejected it.
  const second = await at('Shelfwise Analytics', 'shelfwise.analytics@gmail.com', {}, { score: 7 });
  await contact({ id: second.companyId!, domain: null }, { email: 'hr@shelfwise.example', status: 'REJECTED' });
  // Only a part of the domain, or its name with another ending.
  const others = [await at('Sub', 'asha@in.shelfwise.example', {}, { score: 6 }), await at('Ending', 'asha@shelfwise.test', {}, { score: 5 })];
  expect(await queued()).toEqual([first, ...others].map((lead) => lead.email));
});

it('providers that all sorts of companies use don’t count', async () => {
  // Two at each, and two more at different servers of one provider.
  const domains = [...SHARED_EMAIL_DOMAINS, 'bom2.vsnl.net.in'];
  const emails = domains.flatMap((domain) => ['asha', 'ravi'].map((name) => `${name}@${domain}`));
  const companies = await prisma.company.createManyAndReturn({
    data: emails.map((email, i) => ({ name: `Company ${i}`, normalizedName: `company ${i}`, source: 'OVERTURE' as const, companyType: 'PRODUCT' as const, score: 8 })),
    select: { id: true },
  });
  await prisma.lead.createMany({ data: emails.map((email, i) => ({ email, companyId: companies[i]!.id, status: 'READY' as const, confidence: 'HIGH' as const, emailSource: 'SCRAPED_SITE' as const, mailboxCheck: 'valid' })) });
  expect((await queued()).sort()).toEqual([...emails].sort());
});

it('is about pairs: one that waits holds nobody back', async () => {
  const [a, b, c] = [await at('A', 'asha@one.example', {}, { score: 9 }), await at('B', 'ravi@one.example', {}, { score: 8 }), await at('C', 'asha@two.example', {}, { score: 7 })];
  await contact({ id: b.companyId!, domain: null }, { email: 'hr@two.example', status: 'BOUNCED' });
  expect(await queued()).toEqual([a.email, c.email]);
  // Not in touch with A any more, but with C now.
  await becomes(a, 'BOUNCED');
  expect(await queued()).toEqual([b.email]);
  await becomes(c, 'SENT');
  expect(await queued()).toEqual([]);
});

it('one you talk to on LinkedIn, or whose email isn’t settled, comes first too', async () => {
  const [linkedin, unsettled] = [await at('On LinkedIn', 'asha@one.example', { status: 'NEW' }), await at('Unsettled', 'asha@two.example')];
  await at('One', 'ravi@one.example');
  await at('Two', 'ravi@two.example');
  expect(await queued()).toEqual(['asha@two.example', 'ravi@one.example']);
  await prisma.conversation.create({ data: { companyId: linkedin.companyId!, channel: 'linkedin', repliedAt: new Date() } });
  await prisma.emailLog.create({ data: { leadId: unsettled.id, type: 'INITIAL', subject: 'Hi', body: 'Hi', messageId: '<unsettled@mail.example>' } });
  expect(await queued()).toEqual([]);
});

it('follow-ups to two that both got a first email before go on', async () => {
  const before = { status: 'SENT', lastContactedAt: new Date(Date.now() - 30 * 86_400_000) } as const;
  const leads = [await at('Shelfwise', 'asha@shelfwise.example', before), await at('Shelfwise Analytics', 'hr@shelfwise.example', before)];
  expect((await dueFollowups()).map((lead) => lead.id).sort()).toEqual(leads.map((lead) => lead.id).sort());
});

it('a run says how many wait for it', async () => {
  await goLive({ DRY_RUN: true });
  await at('Shelfwise', 'asha@shelfwise.example');
  await at('Shelfwise Analytics', 'hr@shelfwise.example');
  const { events, ...summary } = await run();
  expect(summary).toMatchObject({ sent: 1, waiting: 1 });
  const plan = events.find((event) => event.type === 'plan')!;
  expect(describeOutreachEvent(plan)?.message).toContain('1 first emails ready (1 more wait: 1 because another company with the same email domain comes first).');
});
