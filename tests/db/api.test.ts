import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Lead } from '../../src/db/client.js';
import { checkCompanyContacts } from '../../src/jobs/contacts.js';
import { buildApp } from '../../src/server/app.js';
import { JobRunner } from '../../src/server/jobRunner.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import type { MailboxChecker } from '../../src/services/mailboxCheck.js';
import { recalculateScores } from '../../src/services/rescore.js';
import { STUDENT } from '../profile.setup.js';
import { city, company, contact, emptyDatabase } from './factories.js';

// What the pages ask the server for: who to email, what a company is, companies outside your cities, openings.

const LEVER = 'https://api.lever.co/v0/postings/nova?mode=json';
vi.stubGlobal('fetch', async (url: string | URL) =>
  String(url) === LEVER
    ? new Response(JSON.stringify([{ id: '1', text: 'Backend Engineer', hostedUrl: 'https://jobs.lever.co/nova/1', country: 'IN', categories: { location: 'Pune' }, createdAt: Date.now() }]))
    : new Response('{}', { status: 404 }),
);
vi.mock('../../src/services/crawler.js', async (original) => ({ ...(await original<typeof import('../../src/services/crawler.js')>()), fetchHtml: async () => null }));

const MARKETER = profileSchema.parse({ ...STUDENT, field: 'marketing', role: 'marketing' });

const jobs = new JobRunner();
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp(jobs);
});
afterAll(() => app.close());

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
});

async function ask(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const response = await app.inject({ method, url, payload });
  return { status: response.statusCode, body: response.json() as any };
}
const get = async (url: string) => (await ask('GET', url)).body;
const names = async (url: string) => ((await get(url)).items as { name: string }[]).map((c) => c.name);

describe('who to email', () => {
  it('starts with everyone and maps off, and says what "product" would do to the ones you approved', async () => {
    await city('Pune', 18);
    const ready = { status: 'READY' } as const;
    await contact(await company('Product'), ready);
    const agency = await company('Agency', { companyType: 'AGENCY', productName: null });
    await contact(agency, ready);
    await contact(agency, ready);
    await contact(await company('Unclear', { companyType: 'UNCLEAR', productName: null }), ready);
    // Contacts from an import have no company: each counts, and nobody knows what they are.
    await prisma.lead.createMany({ data: ['a@one.example', 'b@two.example'].map((email) => ({ email, emailSource: 'CSV' as const, confidence: 'HIGH' as const, status: 'READY' as const })) });
    expect(await get('/api/targeting')).toEqual({
      available: true, whoToEmail: 'everyone', searchMaps: false, outside: 'India',
      approved: { emailed: 1, agency: 1, unclear: 3, not_fit: 0, large: 0 },
      unchecked: 1,
    });
    expect((await ask('PATCH', '/api/targeting', { whoToEmail: 'product' })).body).toMatchObject({ whoToEmail: 'product', searchMaps: false });
    expect((await ask('PATCH', '/api/targeting', { searchMaps: true })).body).toMatchObject({ whoToEmail: 'product', searchMaps: true });
    expect((await ask('PATCH', '/api/targeting', { whoToEmail: 'agencies' })).status).toBe(400);
    expect(await get('/api/review/status')).toMatchObject({ types: true, whoToEmail: 'product', outside: 'India' });
    // Each contact waits for one reason: the imported ones' mailboxes aren't confirmed.
    expect(await get('/api/outreach/status')).toMatchObject({ readyToSend: 1, waiting: 5, unconfirmed: 2, wrongType: 3 });
  });

  it('shows on the Outreach page which follow-ups are on hold, and why', async () => {
    const waiting = { status: 'SENT', lastContactedAt: new Date(Date.now() - 30 * 86_400_000) } as const;
    await contact(await company('Product'), waiting);
    const agency = await contact(await company('Agency', { companyType: 'AGENCY', productName: null }), waiting);
    await contact(await company('Agency, all sent', { companyType: 'AGENCY', productName: null }), { ...waiting, status: 'FOLLOWUP_2' });
    const holds = async () => Object.fromEntries((await get('/api/outreach/leads')).items.map((lead: { company: { name: string }; followupHold: string | null }) => [lead.company.name, lead.followupHold]));
    expect(await holds()).toEqual({ Product: null, Agency: null, 'Agency, all sent': null });
    await ask('PATCH', '/api/targeting', { whoToEmail: 'product' });
    expect(await holds()).toEqual({ Product: null, Agency: 'agency', 'Agency, all sent': null });
    expect(await get('/api/outreach/status')).toMatchObject({ followupsDue: 1, followupsHeld: 1 });
    await ask('PATCH', `/api/companies/${agency.companyId}/email-anyway`, { anyway: true });
    expect(await holds()).toEqual({ Product: null, Agency: null, 'Agency, all sent': null });
    expect(await get('/api/outreach/status')).toMatchObject({ followupsDue: 2, followupsHeld: 0 });
  });

  it('takes your word on what a company is, and takes it back', async () => {
    const { id } = await company('Acme', { companyType: 'UNCLEAR', productName: null, score: 5, scoreBreakdown: [] });
    await ask('PATCH', `/api/companies/${id}/type`, { type: 'PRODUCT' });
    expect(await get(`/api/companies/${id}`)).toMatchObject({ type: 'PRODUCT', typeByYou: 'PRODUCT', product: true });
    await ask('PATCH', `/api/companies/${id}/type`, { type: 'AGENCY' });
    expect(await get(`/api/companies/${id}`)).toMatchObject({ type: 'AGENCY', typeByYou: 'AGENCY', product: false });
    await ask('PATCH', `/api/companies/${id}/type`, { type: null });
    expect(await get(`/api/companies/${id}`)).toMatchObject({ type: 'UNCLEAR', typeByYou: null });
    await ask('PATCH', `/api/companies/${id}/email-anyway`, { anyway: true });
    expect(await get(`/api/companies/${id}`)).toMatchObject({ emailAnyway: true });
    expect((await ask('PATCH', `/api/companies/${id}/type`, { type: 'LARGE' })).status).toBe(400);
    expect((await ask('PATCH', '/api/companies/999999/type', { type: 'AGENCY' })).status).toBe(400);
  });
});

describe('the lists', () => {
  it('has product companies before a better-scoring agency, and can be narrowed to one kind', async () => {
    await company('Product', { score: 6 });
    await company('Agency', { companyType: 'AGENCY', productName: null, score: 9 });
    await company('Unclear', { companyType: 'UNCLEAR', productName: null, score: 8, openings: [{ title: 'Backend Intern', url: null, location: null, source: 'site' }] });
    await company('Yours', { companyType: 'AGENCY', productName: null, score: 1, pickedAt: new Date() });
    expect(await names('/api/companies?sort=best')).toEqual(['Yours', 'Product', 'Unclear', 'Agency']);
    expect(await names('/api/companies')).toEqual(['Agency', 'Unclear', 'Product', 'Yours']);
    expect(await names('/api/companies?kind=product')).toEqual(['Product']);
    expect(await names('/api/companies?kind=agency&sort=best')).toEqual(['Yours', 'Agency']);
    expect(await names('/api/companies?kind=unclear')).toEqual(['Unclear']);
    // An opening for you means it's hiring, whatever its source said.
    expect(await names('/api/companies?kind=hiring')).toEqual(['Unclear']);
    expect(await names('/api/companies?kind=openings')).toEqual(['Unclear']);
  });

  it('has companies outside your cities as a group of their own', async () => {
    const pune = await city('Pune', 18);
    const near = await company('Near', { cityId: pune.id });
    const remote = await company('Remote');
    for (const c of [near, remote]) await contact(c, { status: 'NEW' });
    expect(await names('/api/companies?city=outside')).toEqual(['Remote']);
    expect(await names(`/api/companies?city=${pune.id}`)).toEqual(['Near']);
    const { items } = await get('/api/leads?city=outside');
    expect(items).toMatchObject([{ company: { name: 'Remote', type: 'PRODUCT', signsRead: false } }]);
    expect(items[0].company).not.toHaveProperty('productSignals');
    expect((await get('/api/review/status?city=outside')).counts).toMatchObject({ toReview: 1 });
    expect(await get('/api/overview')).toMatchObject({ outside: { country: 'India', companies: 1, qualified: 1, leads: 1 }, totals: { companies: 2, leads: 2 }, cities: [{ name: 'Pune', companies: 1 }] });
    expect((await ask('POST', '/api/leads/approve-all', { minScore: 5, city: 'outside' })).body).toEqual({ approved: 1 });
    expect((await prisma.lead.findFirstOrThrow({ where: { companyId: near.id } })).status).toBe('NEW');
  });

  it('shows the map sources as off until you switch them on', async () => {
    expect((await get('/api/overview')).config.sources).toMatchObject({ yc: true, hn: true, overpass: 'maps off', overture: 'maps off' });
    await ask('PATCH', '/api/targeting', { searchMaps: true });
    expect((await get('/api/overview')).config.sources).toMatchObject({ overpass: true, overture: true });
  });
});

describe('emails that need you', () => {
  it('lists none on a computer that never sent any, and settles nothing twice', async () => {
    expect(await get('/api/outreach/status')).toMatchObject({ unsettled: [], outboxPaused: null });
    expect(await get('/api/overview')).toMatchObject({ emailsNeedYou: 0 });
    for (const answer of ['sent', 'resend']) expect((await ask('POST', `/api/outreach/emails/1/${answer}`)).status).toBe(400);
    expect(await ask('POST', '/api/outreach/resume')).toEqual({ status: 200, body: { ok: true } });
  });

  it('shows a contact without the email that is still under way', async () => {
    const lead = await contact(await company('Acme'), { status: 'SENT', lastContactedAt: new Date('2026-12-01') });
    const email = { leadId: lead.id, subject: 'Hi', body: 'Hi' };
    await prisma.emailLog.create({ data: { ...email, type: 'INITIAL', messageId: '<1@mail.example>', sentAt: new Date('2026-12-01') } });
    await prisma.emailLog.create({ data: { ...email, type: 'FOLLOWUP_1', messageId: '<2@mail.example>' } });
    expect((await get('/api/outreach/leads')).items).toMatchObject([{ email: lead.email, emails: [{ type: 'INITIAL' }] }]);
  });
});

describe('the greeting on the Review page', () => {
  it('says "there" for a word that may not be a name, until you type one, which stays', async () => {
    const at = await company('Acme');
    const lead = await contact(at, { email: 'zubayra@acme.example', name: 'Zubayra' });
    const edit = async (name: string) => (await ask('PATCH', `/api/leads/${lead.id}`, { name })).body;
    const card = async () => (await get('/api/leads?view=review')).items[0];
    expect(await card()).toMatchObject({ name: 'Zubayra', greeting: 'there' });
    expect((await get(`/api/leads/${lead.id}/preview`)).to).toBe('zubayra@acme.example');

    expect(await edit('Zubayra')).toMatchObject({ name: 'Zubayra', greeting: 'Zubayra', nameByHand: true });
    await recalculateScores();
    const preview = await get(`/api/leads/${lead.id}/preview`);
    expect(preview).toMatchObject({ to: 'Zubayra <zubayra@acme.example>', text: expect.stringMatching(/^Hi Zubayra,/) });

    // "there" is no name, and neither is nothing.
    for (const none of ['there', ' ']) expect(await edit(none)).toMatchObject({ name: null, greeting: 'there', nameByHand: true });
  });

  it('says "there" for the company\'s own name, also after you edited the opening line', async () => {
    const lead = await contact(await company('RideInStep'), { email: 'bikes@rideinstep.example', name: 'Rideinstep Bikes', emailSource: 'NAME_PATTERN' });
    expect((await get('/api/leads?view=review')).items).toMatchObject([{ name: 'Rideinstep Bikes', greeting: 'there' }]);
    const { body } = await ask('PATCH', `/api/leads/${lead.id}`, { personalizedLine: 'I saw that RideInStep rents out bikes.' });
    expect(body).toMatchObject({ greeting: 'there', personalizedLine: 'I saw that RideInStep rents out bikes.' });
    expect(body).not.toHaveProperty('company'); // the page keeps its own, with more in it
  });

  it("isn't changed by the app looking for contacts, once you typed the name", async () => {
    const at = await company('Acme', { people: [{ name: 'Asha Kale', role: 'Founder', source: 'site', url: null }] });
    const [typed, found] = [await contact(at, { email: 'asha@acme.example', name: 'Asha ji', nameByHand: true }), await contact(at, { email: 'ashakale@acme.example', name: 'Ashakale' })];
    const checker = { checkMany: async (emails: string[]) => new Map(emails.map((email) => [email, { status: 'valid', detail: '250 ok' }])) } as unknown as MailboxChecker;
    await checkCompanyContacts({ ...at, domain: at.domain! }, checker);
    const nameOf = async ({ id }: Lead) => (await prisma.lead.findUniqueOrThrow({ where: { id } })).name;
    expect([await nameOf(typed), await nameOf(found)]).toEqual(['Asha ji', 'Asha Kale']);
  });
});

describe('openings', () => {
  it('watches what you paste, checks it at once, and keeps your marks', async () => {
    await city('Pune', 18);
    const { body } = await ask('POST', '/api/openings/watch', { text: 'https://jobs.lever.co/nova\nsome name' });
    expect(body).toMatchObject({ added: ['Nova'], unread: ['some name'], job: { type: 'openings' } });
    await jobs.waitForRunning(10_000);
    const nova = async () => (await get('/api/openings')).companies.find((c: any) => c.name === 'Nova');
    const { id, openings } = await nova();
    expect(openings).toMatchObject([{ title: 'Backend Engineer', isNew: true, appliedAt: null, hidden: false }]);
    expect(await get('/api/nav')).toMatchObject({ openings: 1 });
    expect(await get('/api/overview')).toMatchObject({ openings: 1 });
    await ask('PATCH', `/api/openings/${openings[0].id}`, { mark: 'applied' });
    expect((await nova()).openings[0].appliedAt).not.toBeNull();
    expect(await get('/api/nav')).toMatchObject({ openings: 0 });
    expect((await ask('DELETE', `/api/openings/watch/${id}`)).status).toBe(200);
    expect(await nova()).toBeUndefined();
    expect((await ask('DELETE', `/api/openings/watch/${id}`)).status).toBe(400);
    expect((await ask('POST', '/api/openings/watch', { text: '  ' })).status).toBe(400);
  });
});

describe('a field without company types', () => {
  it('has none of this: no setting, no openings, no group outside your cities, maps on', async () => {
    await city('Pune', 18);
    await prisma.appSetting.createMany({ data: [{ key: 'whoToEmail', value: 'product' }, { key: 'searchMaps', value: 'false' }] });
    await contact(await company('Agency', { companyType: null, productName: null, score: 9 }), { status: 'READY' });
    await company('Second', { companyType: null, score: 6 });
    setActiveProfile(MARKETER);
    expect(await get('/api/targeting')).toEqual({ available: false, whoToEmail: 'everyone', searchMaps: true, outside: null, approved: { emailed: 0, agency: 0, unclear: 0, not_fit: 0, large: 0 }, unchecked: 0 });
    expect((await ask('PATCH', '/api/targeting', { whoToEmail: 'product' })).status).toBe(400);
    expect((await ask('POST', '/api/openings/watch', { text: 'acme.example' })).status).toBe(400);
    expect(await get('/api/openings')).toMatchObject({ available: false });
    expect(await get('/api/nav')).toMatchObject({ openings: null });
    const overview = await get('/api/overview');
    expect(overview).toMatchObject({ outside: null, openings: null });
    expect(overview.config.sources).toMatchObject({ overpass: true, overture: true });
    expect(await get('/api/outreach/status')).toMatchObject({ readyToSend: 1, waiting: 0, wrongType: 0 });
    expect(await get('/api/review/status')).toMatchObject({ types: false, whoToEmail: 'everyone', outside: null });
    // "Best first" is by score there.
    expect(await names('/api/companies?sort=best')).toEqual(['Agency', 'Second']);
  });
});
