import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { prisma, type Prisma } from '../../src/db/client.js';
import { enrich } from '../../src/jobs/enrich.js';
import { buildApp } from '../../src/server/app.js';
import { JobRunner } from '../../src/server/jobRunner.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { linkedinToday } from '../../src/services/linkedinToday.js';
import { dueFollowups, initialQueue, sendableWhere } from '../../src/services/outreach.js';
import { recalculateScores } from '../../src/services/rescore.js';
import { approveAll, autoApprove, reviewCounts } from '../../src/services/review.js';
import { approvedByType, WHO_TO_EMAIL } from '../../src/services/whoToEmail.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact, emptyDatabase } from './factories.js';

// A company whose own website says that it has shut down gets no email, in every field, and you see why.

let homepage: string | null = null;
vi.mock('../../src/services/crawler.js', async (original) => {
  const real = await original<typeof import('../../src/services/crawler.js')>();
  return {
    ...real,
    crawlSite: async (website: string, name: string) => {
      if (homepage === null) throw new real.CrawlError('Unreachable');
      return { url: website, host: new URL(website).hostname, pages: [{ ...real.parsePage(homepage, website, name), kind: 'home' as const }] };
    },
  };
});
vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));
vi.mock('../../src/utils/network.js', async (original) => ({ ...(await original<typeof import('../../src/utils/network.js')>()), isOnline: async () => true }));
vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));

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
  homepage = null;
});

const NOTICE = 'We have shut down.';
const closed = (name: string, data: Partial<Prisma.CompanyUncheckedCreateInput> = {}) => company(name, { closedNotice: NOTICE, ...data });
async function ask(method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) {
  const response = await app.inject({ method, url, payload });
  return { status: response.statusCode, body: response.json() as any };
}
const get = async (url: string) => (await ask('GET', url)).body;
const stored = (id: number) => prisma.company.findUniqueOrThrow({ where: { id }, select: { closedNotice: true, openByYouAt: true } });

describe.each([
  ['software', STUDENT],
  ['design', profileSchema.parse({ field: 'design', role: 'UX design', jobTitle: 'UX designer', intro: 'a design student' })],
  ['your own', profileSchema.parse({ field: 'custom', role: 'architecture', jobTitle: 'architect', intro: 'an architecture student', custom: { name: 'architecture', nameWords: ['architects'], siteWords: ['residential design'] } })],
])('in the field %s, a company that has shut down', (_field, field) => {
  beforeEach(() => setActiveProfile(field));

  it('gets no first email, whoever chose it, until you say that it’s still open', async () => {
    const ready = { status: 'READY' } as const;
    const open = await contact(await company('Open'), ready);
    const found = await contact(await closed('Found'), ready);
    await contact(await closed('Yours', { pickedAt: new Date() }), { ...ready, emailSource: 'MANUAL' });
    const kept = await contact(await closed('Still open', { openByYouAt: new Date() }), ready);
    await prisma.lead.create({ data: { email: 'ravi@nowhere.example', emailSource: 'MANUAL', confidence: 'HIGH', status: 'READY', mailboxCheck: 'valid' } });

    const { queue, ...waits } = await initialQueue(true);
    expect(queue.map((lead) => lead.email).sort()).toEqual([open.email, kept.email, 'ravi@nowhere.example'].sort());
    expect(waits).toEqual({ waiting: 2, unconfirmed: 0, closed: 2, wrongType: 0, sameDomain: 0 });
    for (const who of WHO_TO_EMAIL) {
      const sendable = await prisma.lead.findMany({ where: { AND: [sendableWhere(true, who), { companyId: { not: null } }] }, select: { email: true } });
      expect(sendable.map((lead) => lead.email).sort(), who).toEqual([open.email, kept.email].sort());
    }
    expect(await reviewCounts()).toMatchObject({ readyCompanies: 5, held: 2 });
    expect(await get('/api/outreach/status')).toMatchObject({ readyToSend: 3, waiting: 2, closed: 2, wrongType: 0 });

    // The Review page has them last, with the words on their website.
    const { items } = await get('/api/leads?view=ready');
    expect(items.slice(-2)).toMatchObject([0, 1].map(() => ({ hold: 'closed', company: { closedNotice: NOTICE, openByYouAt: null } })));
    expect(items.slice(0, -2).map((lead: { hold: unknown }) => lead.hold)).toEqual([null, null, null]);

    expect((await ask('PATCH', `/api/companies/${found.companyId}/still-open`, { open: true })).status).toBe(200);
    expect((await initialQueue(true)).queue.map((lead) => lead.email)).toContain(found.email);
    await ask('PATCH', `/api/companies/${found.companyId}/still-open`, { open: false });
    expect((await initialQueue(true)).queue.map((lead) => lead.email)).not.toContain(found.email);
    expect((await ask('PATCH', '/api/companies/999999/still-open', { open: true })).status).toBe(400);
  });

  it('gets no follow-up either, and the Outreach page says why', async () => {
    const waiting = { status: 'SENT', lastContactedAt: new Date(Date.now() - 30 * 86_400_000) } as const;
    const open = await contact(await company('Open'), waiting);
    await contact(await closed('Closed'), waiting);
    expect((await dueFollowups()).map((lead) => lead.email)).toEqual([open.email]);
    const { items } = await get('/api/outreach/leads?view=active');
    expect(items.map((lead: { company: object }) => lead.company)).toMatchObject([{ name: 'Open', closedNotice: null }, { name: 'Closed', closedNotice: NOTICE }]);
  });

  it('is never approved without you, and isn’t on the LinkedIn list', async () => {
    await contact(await company('Open'));
    const shut = await contact(await closed('Closed'));
    await company('Open, no email');
    await closed('Closed, no email');
    expect(await autoApprove()).toBe(1);
    expect(await approveAll(0)).toBe(0);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: shut.id } })).status).toBe('NEW');
    const listed = (await linkedinToday()).items.map(({ id }) => id);
    expect((await prisma.company.findMany({ where: { id: { in: listed } }, select: { name: true } })).map((c) => c.name)).toEqual(['Open, no email']);
  });
});

it('isn’t counted next to “Who to email”: it gets no email either way', async () => {
  const ready = { status: 'READY' } as const;
  await contact(await company('Open'), ready);
  await contact(await closed('Closed'), ready);
  await contact(await closed('Closed agency', { companyType: 'AGENCY', productName: null }), ready);
  expect(await approvedByType()).toEqual({ emailed: 1, large: 0, agency: 0, unclear: 0, not_fit: 0 });
});

describe('finding out', () => {
  it('happens when a website is read, title included, and ends when it no longer says so', async () => {
    const acme = await company('Acme', { score: 9 });
    const read = async (html: string | null) => {
      homepage = html;
      await enrich({ force: true, concurrency: 1 });
      return stored(acme.id);
    };
    expect(await read('<title>Acme</title><p>Acme makes software. Applications are closed on Sundays.</p>')).toEqual({ closedNotice: null, openByYouAt: null });
    expect(await read('<title>Acme has shut down</title><p>Thank you for ten years.</p>')).toEqual({ closedNotice: 'Acme has shut down', openByYouAt: null });
    // Your answer holds while the website says the same, also when it can't be read for a day.
    await ask('PATCH', `/api/companies/${acme.id}/still-open`, { open: true });
    expect((await read('<title>Acme has shut down</title><p>Thank you all.</p>')).openByYouAt).not.toBeNull();
    expect(await read(null)).toMatchObject({ closedNotice: 'Acme has shut down', openByYouAt: expect.any(Date) });
    expect(await read('<title>Acme</title><p>Acme ceased operations in 2026.</p>')).toEqual({ closedNotice: 'Acme ceased operations in 2026.', openByYouAt: null });
    expect(await read('<title>Acme</title><p>Acme is back, with software for shops.</p>')).toEqual({ closedNotice: null, openByYouAt: null });
  });

  it('happens for websites read before, when you recalculate, and has no say in the scores', async () => {
    const text = (homepageText: string, data: Partial<Prisma.CompanyUncheckedCreateInput> = {}) => ({ homepageText, scoreBreakdown: [{ key: 'x', rule: 'x', points: 8 }], ...data });
    const found = await company('Found', text('Welcome. We’ve made the difficult decision to close Found. Thank you.'));
    // Somebody else's words, from a listing.
    const described = await company('Described', text('Hello.', { description: 'Described has shut down.' }));
    const open = await company('Open', text('We are closed on Sundays. Applications closed.'));
    const misread = await company('Misread', text('We are closed on Sundays. We make shoes.', { closedNotice: 'We are closed on Sundays.' }));
    const inTitle = await company('In the title', text('We have shut down. Thank you for ten years.', { closedNotice: 'In the title has shut down', openByYouAt: new Date() }));

    expect(await recalculateScores()).toMatchObject({ checked: 5, closed: 2 });
    expect((await stored(found.id)).closedNotice).toBe('We’ve made the difficult decision to close Found.');
    for (const { id } of [described, open, misread]) expect((await stored(id)).closedNotice).toBeNull();
    // Only its website itself can tell, and your answer stays.
    expect(await stored(inTitle.id)).toEqual({ closedNotice: 'In the title has shut down', openByYouAt: expect.any(Date) });
    // They're alike but for that, and score the same.
    expect(new Set((await prisma.company.findMany({ select: { score: true } })).map((c) => c.score)).size).toBe(1);
    // Again: nothing more to change.
    expect(await recalculateScores()).toMatchObject({ closed: 2 });
  });
});
