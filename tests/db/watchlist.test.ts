import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { addWatches, checkWatchlist, markOpening, newOpenings, openingsPage, removeWatch } from '../../src/services/watchlist.js';
import { STUDENT } from '../profile.setup.js';
import { city, company, emptyDatabase } from './factories.js';

// The watchlist with a made-up web: pasting, finding boards, what's new, what closed.

/** Pages and boards by address; anything else can't be reached. */
let web: Record<string, unknown> = {};
const asked: string[] = [];
vi.mock('../../src/services/crawler.js', async (original) => ({
  ...(await original<typeof import('../../src/services/crawler.js')>()),
  fetchHtml: async (url: string) => {
    asked.push(url);
    const html = web[url.replace(/\/$/, '')];
    return typeof html === 'string' ? { url, html } : null;
  },
}));
vi.stubGlobal('fetch', async (url: string | URL) => {
  asked.push(String(url));
  const body = web[String(url)];
  if (body === 'down') throw new Error('connection refused');
  return body === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(body));
});

const lever = (handle: string) => `https://api.lever.co/v0/postings/${handle}?mode=json`;
const job = (id: string, title: string, country = 'IN') => ({ id, text: title, hostedUrl: `https://jobs.lever.co/acme/${id}`, country, categories: { location: 'Somewhere' }, createdAt: 1764547200000 });

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  asked.length = 0;
  web = {};
  await city('Pune', 18);
});

const page = async () => Object.fromEntries((await openingsPage()).companies.map((c) => [c.name, c]));
const titles = async (name: string) => (await page())[name]!.openings.filter((o) => !o.closed).map((o) => o.title).sort();

describe('the list', () => {
  it('starts with your field’s big companies, which you apply to on their site', async () => {
    await checkWatchlist();
    const listed = await page();
    expect(listed.Razorpay).toMatchObject({ big: true, board: 'greenhouse' });
    expect(listed.Postman).toMatchObject({ big: true, board: null, careersUrl: 'https://www.postman.com/company/careers/' });
    // Taken off, it stays off.
    expect(await removeWatch(listed.Postman!.id)).toBe(true);
    await checkWatchlist();
    expect(await page()).not.toHaveProperty('Postman');
    // Unless you paste it.
    expect((await addWatches('https://www.postman.com')).added).toEqual(['Postman']);
    expect(await page()).toHaveProperty('Postman');
  });

  it('takes websites and job boards, once each', async () => {
    expect(await addWatches('acme.example, https://jobs.lever.co/nova\nhttps://apply.workable.com/orbit\nsome name')).toEqual({ added: ['Acme', 'Nova', 'Orbit'], known: [], unread: ['some name'] });
    expect(await addWatches('https://www.acme.example/careers https://jobs.lever.co/nova razorpay.com https://jobs.lever.co/cred')).toEqual({ added: [], known: ['Acme', 'Nova', 'Razorpay', 'CRED'], unread: [] });
    const { Acme } = await page();
    expect(await removeWatch(Acme!.id)).toBe(true);
    expect(await removeWatch(Acme!.id)).toBe(false);
  });
});

describe('the daily check', () => {
  it('finds a website’s board and shows its openings for you', async () => {
    web['https://acme.example'] = '<title>Acme | Billing</title><a href="/careers">Careers</a>';
    web['https://acme.example/careers'] = '<script src="https://jobs.lever.co/acme-inc/embed"></script>';
    web[lever('acme-inc')] = [job('1', 'Backend Engineer'), job('2', 'Senior Backend Engineer'), job('3', 'Backend Engineer, New York', 'US'), job('4', 'Engineering Intern'), job('5', 'Sales Intern')];
    await addWatches('acme.example');
    const seen: string[] = [];
    await checkWatchlist({ newOnly: true, onResult: (result) => result.name === 'Acme' && seen.push(...result.found) });
    expect(seen).toEqual(['Backend Engineer', 'Engineering Intern']);
    const { Acme } = await page();
    expect(Acme).toMatchObject({ board: 'lever', careersUrl: 'https://acme.example/careers', problem: null });
    expect(Acme!.openings.map((o) => [o.title, o.place, o.isNew, o.url])).toEqual([
      ['Backend Engineer', 'here', true, 'https://jobs.lever.co/acme/1'],
      ['Backend Engineer, New York', 'elsewhere', true, 'https://jobs.lever.co/acme/3'],
      ['Engineering Intern', 'here', true, 'https://jobs.lever.co/acme/4'],
    ]);
    // The number in the menu: only ones you could take.
    expect(await newOpenings()).toBe(2);
  });

  it('remembers what you did, and what was there before', async () => {
    await addWatches('https://jobs.lever.co/acme');
    web[lever('acme')] = [job('1', 'Backend Engineer'), job('2', 'Backend Intern'), job('3', 'Full Stack Developer')];
    await checkWatchlist();
    const [first, second] = (await page()).Acme!.openings;
    await markOpening(first!.id, 'applied');
    await markOpening(second!.id, 'hidden');
    expect(await newOpenings()).toBe(1);

    web[lever('acme')] = [job('2', 'Backend Intern (Pune)'), job('4', 'Backend Developer')];
    const { found } = await checkWatchlist();
    expect(found).toBe(1);
    const now = (await page()).Acme!.openings;
    // Closed ones go, except where you applied.
    expect(now.map((o) => [o.title, o.closed, o.appliedAt !== null, o.hidden])).toEqual([
      ['Backend Developer', false, false, false],
      ['Backend Engineer', true, true, false],
      ['Backend Intern (Pune)', false, false, true],
    ]);
    // Back again: not new, it was there before.
    await prisma.opening.updateMany({ data: { firstSeenAt: new Date('2026-01-01') } });
    web[lever('acme')] = [job('3', 'Full Stack Developer')];
    expect((await checkWatchlist()).found).toBe(0);
    expect(await titles('Acme')).toEqual(['Full Stack Developer']);
    expect(await newOpenings()).toBe(0);
  });

  it('keeps the openings when a board doesn’t answer, and checks the others', async () => {
    await addWatches('https://jobs.lever.co/acme https://jobs.lever.co/nova');
    web[lever('acme')] = [job('1', 'Backend Engineer')];
    await checkWatchlist();
    web[lever('nova')] = [job('9', 'Backend Intern')];
    web[lever('acme')] = { error: 'not a list' };
    await prisma.watch.updateMany({ where: { name: 'Acme' }, data: { handle: 'gone' } });
    await checkWatchlist();
    const listed = await page();
    expect(listed.Acme).toMatchObject({ problem: expect.stringContaining('isn’t there any more') });
    expect(await titles('Acme')).toEqual(['Backend Engineer']);
    expect(await titles('Nova')).toEqual(['Backend Intern']);
  });

  it('leaves boards it can’t read to you, and looks for a new one only once a week', async () => {
    web['https://acme.example'] = '<title>Acme</title><a href="/jobs">Jobs</a>';
    web['https://acme.example/jobs'] = '<a href="https://acme.darwinbox.in/ms/candidate/careers">See our openings</a>';
    await addWatches('acme.example');
    await checkWatchlist();
    expect((await page()).Acme).toMatchObject({ board: null, careersUrl: 'https://acme.example/jobs', problem: null, openings: [] });
    asked.length = 0;
    await checkWatchlist();
    expect(asked.filter((url) => url.includes('acme.example'))).toEqual([]);
    await prisma.watch.updateMany({ where: { domain: 'acme.example' }, data: { checkedAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) } });
    await checkWatchlist();
    expect(asked.filter((url) => url.includes('acme.example'))).not.toEqual([]);
  });

  it('counts for the company in your list, but never makes a big one worth emailing', async () => {
    const acme = await company('Acme', { score: 6, fitScore: 6, scoreBreakdown: [], productSignals: { product: ['pricing page', 'sign-up'], agency: [], namesCompany: true } });
    web['https://acme.example'] = '<script src="https://jobs.lever.co/acme/embed"></script>';
    web[lever('acme')] = [job('1', 'Backend Intern')];
    web['https://boards-api.greenhouse.io/v1/boards/razorpaysoftwareprivatelimited/jobs'] = { jobs: [{ id: 1, title: 'Backend Engineer', absolute_url: 'https://razorpay.example/1', location: { name: 'Bengaluru' } }] };
    const razorpay = await company('Razorpay', { domain: 'razorpay.com', companyType: 'LARGE', score: 5, openings: undefined });
    await addWatches('acme.example');
    await checkWatchlist();
    const updated = await prisma.company.findUniqueOrThrow({ where: { id: acme.id } });
    expect(updated).toMatchObject({ hiring: true, openings: [{ title: 'Backend Intern', source: 'board' }] });
    expect((updated.scoreBreakdown as Array<{ key: string }>).map((item) => item.key)).toEqual(expect.arrayContaining(['hiringNow', 'matchingOpening']));
    expect(await titles('Razorpay')).toEqual(['Backend Engineer']);
    expect(await prisma.company.findUniqueOrThrow({ where: { id: razorpay.id } })).toMatchObject({ score: 5, openings: null });

    web[lever('acme')] = [];
    await checkWatchlist();
    expect(await prisma.company.findUniqueOrThrow({ where: { id: acme.id } })).toMatchObject({ hiring: false, openings: null });
  });
});

it('does nothing in fields that don’t look for openings', async () => {
  setActiveProfile(profileSchema.parse({ field: 'design' }));
  expect(await checkWatchlist()).toEqual({ checked: 0, found: 0 });
  expect(await newOpenings()).toBe(0);
  expect(await prisma.watch.count()).toBe(0);
  expect(asked).toEqual([]);
});
