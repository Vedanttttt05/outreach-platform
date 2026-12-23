import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { enrich } from '../../src/jobs/enrich.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact, emptyDatabase } from './factories.js';

// Sites read before the app looked for what a company is are read again, and only those.

const AGENCY = `<title>Pixel</title><nav><a href="/services">Services</a><a href="/portfolio">Portfolio</a><a href="/contact">Get a quote</a></nav>
  <p>We are a software development company. Our clients trust us with web and mobile app development.</p>`;
const PRODUCT = `<title>Ledgerly</title><nav><a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="https://app.ledgerly.example/signup">Start free trial</a></nav>
  <p>Ledgerly is accounting software for small shops. Backend in Node.js.</p>`;
const read: string[] = [];
vi.mock('../../src/services/crawler.js', async (original) => {
  const real = await original<typeof import('../../src/services/crawler.js')>();
  return {
    ...real,
    crawlSite: async (website: string, name: string) => {
      read.push(name);
      const page = real.parsePage(name === 'Pixel' ? AGENCY : PRODUCT, website, name);
      return { url: website, host: new URL(website).hostname, pages: [{ ...page, kind: 'home' as const }] };
    },
  };
});
vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));
vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  read.length = 0;
});

const UNREAD = { companyType: 'UNCLEAR', productName: null } as const;
const verdict = (kind: string, product: string | null) => ({ kind, product, relevantWork: true, reason: 'made up', model: 'test', checkedAt: '2026-12-01T00:00:00.000Z', textHash: 'x' });

describe('reading the unchecked sites again', () => {
  it('reads the unclear ones it matters for, the best first, and settles what they are', async () => {
    await company('Pixel', { ...UNREAD, score: 9 });
    await company('Ledgerly', { ...UNREAD, score: 7 });
    await company('Low', { ...UNREAD, score: 2 });
    await company('Low with a product', { ...UNREAD, score: 3, fitCheck: verdict('product_company', 'Low') });
    await company('Low without one', { ...UNREAD, score: 3, fitCheck: verdict('software_agency', null) });
    await company('Read before', { ...UNREAD, score: 8, productSignals: { product: [], agency: [], namesCompany: true } });
    await company('Product already', { score: 8 });
    await company('You said', { ...UNREAD, companyType: 'AGENCY', typeByYou: 'AGENCY', score: 8 });
    await company('Never loaded', { ...UNREAD, score: 8, homepageText: null });
    await enrich({ unchecked: true, limit: 2, concurrency: 1 });
    expect(read).toEqual(['Pixel', 'Ledgerly']);
    expect(await prisma.company.findFirstOrThrow({ where: { name: 'Pixel' } })).toMatchObject({ companyType: 'AGENCY' });
    expect(await prisma.company.findFirstOrThrow({ where: { name: 'Ledgerly' } })).toMatchObject({ productSignals: { product: expect.arrayContaining(['pricing page']) } });
    // The ones read now are done; the rest follow.
    await enrich({ unchecked: true, concurrency: 1 });
    expect(read.slice(2)).toEqual(['Low with a product']);
  });

  it('keeps every contact, and counts them, even when the site no longer shows them', async () => {
    const found = (source: 'HUNTER' | 'SCRAPED_SITE') => ({ emailSource: source, personalizedLine: null, lineSource: null });
    const ledgerly = await company('Ledgerly', { ...UNREAD, score: 7 });
    await contact(ledgerly, found('HUNTER'));
    await contact(ledgerly, { ...found('SCRAPED_SITE'), confidence: 'LOW' });
    await enrich({ unchecked: true, concurrency: 1 });
    expect(await prisma.lead.count({ where: { companyId: ledgerly.id } })).toBe(2);
    const { scoreBreakdown } = await prisma.company.findUniqueOrThrow({ where: { id: ledgerly.id } });
    expect(scoreBreakdown).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'namedEmail' })]));
  });

  it('means nothing in a field without types', async () => {
    setActiveProfile(profileSchema.parse({ ...STUDENT, field: 'marketing', role: 'marketing' }));
    await company('Pixel', { ...UNREAD, companyType: null });
    await expect(enrich({ unchecked: true })).rejects.toThrow('nothing to check');
    expect(read).toEqual([]);
  });
});
