import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { profileSchema, setActiveProfile } from '../src/services/activeProfile.js';
import { parsePost, postsInCity, postsOutside, threadIds, topLevelPosts } from '../src/sources/hn.js';
import { STUDENT } from './profile.setup.js';
import { evaluateListRecord, mapListHeaders, StartupListSource } from '../src/sources/startupList.js';
import { pickCityItem, techCompanies } from '../src/sources/wikidata.js';
import { UserError } from '../src/utils/errors.js';

describe('Wikidata', () => {
  const point = (latitude: number, longitude: number) => ({
    claims: { P625: [{ mainsnak: { datavalue: { value: { latitude, longitude } } } }] },
  });

  it('picks the city near the saved center, not its district or a namesake', () => {
    const hits = [
      { id: 'Q806464', description: 'district of Karnataka, India' },
      { id: 'Q9999', description: 'village in Indonesia' },
      { id: 'Q1355', description: 'capital city of Karnataka state in India' },
    ];
    const entities = { Q806464: point(12.97, 77.59), Q9999: point(1.5, 127.8), Q1355: point(12.97, 77.59) };
    expect(pickCityItem(hits, entities, 12.9716, 77.5946)).toBe('Q1355');
    expect(pickCityItem(hits.slice(0, 2), entities, 12.9716, 77.5946)).toBeNull();
  });

  const row = (company: string, companyLabel: string, website: string, extra: Record<string, string> = {}) =>
    Object.fromEntries(Object.entries({ company, companyLabel, website, ...extra }).map(([key, value]) => [key, { value }]));

  it('keeps small tech companies and leaves out big, listed and other ones', () => {
    const companies = techCompanies(
      [
        row('Q1', 'Hasura', 'https://hasura.io/', { industryLabel: 'software industry', companyDescription: 'GraphQL engine' }),
        row('Q1', 'Hasura', 'https://hasura.io/', { typeLabel: 'startup company' }),
        row('Q2', 'Wipro', 'https://wipro.com', { industryLabel: 'information technology consulting' }),
        row('Q3', 'Flipkart', 'https://flipkart.com', { industryLabel: 'e-commerce', parent: 'Q4' }),
        row('Q5', 'Biocon', 'https://biocon.com', { industryLabel: 'biotechnology', exchange: 'Q6' }),
        row('Q7', 'Big Software', 'https://big.example', { industryLabel: 'software industry', employees: '5000' }),
        row('Q8', 'Q8', 'https://unnamed.example', { industryLabel: 'software industry' }),
        row('Q9', 'Chai Point', 'https://chaipoint.com', { industryLabel: 'food' }),
      ],
      'Bengaluru',
    );
    expect(companies).toEqual([
      {
        name: 'Hasura',
        source: 'WIKIDATA',
        website: 'https://hasura.io/',
        description: 'GraphQL engine. software industry; startup company',
        locality: 'Bengaluru',
      },
    ]);
  });
});

describe('Hacker News', () => {
  const acmebillPost = {
    id: 101,
    html:
      'Acmebill | Bengaluru, India (Hybrid) | Senior Backend Engineer<p>Acmebill is a revenue automation platform.' +
      ' Apply: <a href="https://evolve.keka.com/careers/applyjob/36861">keka</a> or write to asha [at] acmebill.com',
  };
  const logenPost = {
    id: 102,
    html:
      'Logen.io | Founding Engineer | Bengaluru, India | REMOTE<p>Logen.io is building an AI app builder.' +
      ' <a href="https://logen.io/careers">Careers</a>',
  };
  const seeker = { id: 103, html: 'Location: Bengaluru, India. Remote: yes. I am looking for a backend role.' };

  it('reads the name, site, contact and where to apply from a post', () => {
    // The careers site is a job board, so the site comes from the contact's email.
    expect(parsePost(acmebillPost)).toMatchObject({
      name: 'Acmebill',
      website: 'https://acmebill.com',
      emails: ['asha@acmebill.com'],
      jobsUrl: 'https://evolve.keka.com/careers/applyjob/36861',
      hiring: true,
      source: 'HN',
    });
    expect(parsePost(logenPost)).toMatchObject({ name: 'Logen', website: 'https://logen.io', jobsUrl: 'https://logen.io/careers' });
    expect(parsePost(seeker)).toBeNull();
  });

  it('keeps posts that name the city, with the HN link when there is no careers page', () => {
    const mumbai = { id: 104, html: 'Acme Wellness | Mumbai, India | ONSITE<p>Email kabir@acmewellness.in' };
    const found = postsInCity([acmebillPost, mumbai, seeker, acmebillPost], 'Bengaluru');
    expect(found.map((c) => [c.name, c.locality])).toEqual([['Acmebill', 'Bengaluru']]);
    expect(postsInCity([mumbai], 'Mumbai')).toMatchObject([
      { website: 'https://acmewellness.in', jobsUrl: 'https://news.ycombinator.com/item?id=104' },
    ]);
  });

  describe('jobs for you', () => {
    const post = (html: string, old = false) => ({ id: 200, html, old });
    const openings = (html: string, old = false) => postsInCity([post(html, old)], 'Bengaluru')[0]?.openings;

    it('takes the roles of the first line, with where to apply', () => {
      expect(openings('Nova | Backend Engineer | Senior SRE | Bengaluru, India (Hybrid) | Full-time<p>See <a href="https://nova.example/careers">jobs</a>')).toEqual([
        { title: 'Backend Engineer', url: 'https://nova.example/careers', location: 'Bengaluru, India (Hybrid)', source: 'hn' },
      ]);
      expect(openings('Nova | Software Engineering Interns | Bengaluru, India | ONSITE<p>Write to asha@nova.example')).toMatchObject([
        { title: 'Software Engineering Interns', location: 'ONSITE', url: 'https://news.ycombinator.com/item?id=200' },
      ]);
    });

    it('reads the text only when the first line names no job', () => {
      expect(openings('Nova | Bengaluru, India | ONSITE<p>We want a backend developer and a senior backend engineer.')).toMatchObject([{ title: 'backend developer' }]);
      // Everything here is about the senior job.
      expect(openings('Nova | Senior Backend Engineer | Bengaluru, India<p>Our backend engineers own what they ship.')).toEqual([]);
    });

    it('doesn’t trust an old post: the company may have stopped hiring', () => {
      const text = 'Nova | Backend Engineer | Bengaluru, India<p>Write to asha@nova.example';
      expect(postsInCity([post(text, true)], 'Bengaluru')).toMatchObject([{ name: 'Nova', hiring: null, openings: [] }]);
      expect(postsInCity([post(text)], 'Bengaluru')).toMatchObject([{ hiring: true, openings: [{ title: 'Backend Engineer' }] }]);
    });

    it('stays as it was in fields that don’t look for jobs', () => {
      setActiveProfile(profileSchema.parse({ field: 'design' }));
      try {
        const [old] = postsInCity([post('Nova | Backend Engineer | Bengaluru, India<p>asha@nova.example', true)], 'Bengaluru');
        expect(old).toMatchObject({ hiring: true });
        expect(old).not.toHaveProperty('openings');
      } finally {
        setActiveProfile(STUDENT);
      }
    });
  });

  it('finds companies outside your cities that hire in your country or anywhere', () => {
    const post = (header: string, text = 'We need engineers. asha@nova.example') => ({ id: 300, html: `${header}<p>${text}` });
    const home = { country: 'India', cities: [{ name: 'Bengaluru' }] };
    const taken = (header: string, text?: string, from = home) => postsOutside([post(header, text)], from).map((c) => [c.name, c.locality]);
    const nova = [['Nova', 'Remote (India)']];
    expect(taken('Nova | Backend Engineer | REMOTE (India)')).toEqual(nova);
    expect(taken('Nova | Backend Engineer | REMOTE (US/Canada/UK/India) | Full-time')).toEqual(nova);
    expect(taken('Nova | Backend Engineer | Remote (Global)')).toEqual(nova);
    expect(taken('Nova | Backend Engineer | Kochi, India | ONSITE')).toEqual(nova);
    // Already found for that city.
    expect(taken('Nova | Backend Engineer | Bangalore, India | ONSITE')).toEqual([]);
    // Elsewhere, or it doesn't say.
    expect(taken('Nova | Backend Engineer | REMOTE (US only)')).toEqual([]);
    expect(taken('Nova | Backend Engineer | REMOTE')).toEqual([]);
    expect(taken('Nova | Backend Engineer | REMOTE (US)', 'Our engineers work with a team in India. asha@nova.example')).toEqual([]);
    // Not engineers, or nothing to look at.
    expect(taken('Nova | Commission-only Closer | REMOTE (worldwide)', 'Sell for us. asha@nova.example')).toEqual([]);
    expect(taken('Nova | Backend Engineer | REMOTE (India)', 'Write to me on Telegram.')).toEqual([]);
    // Your country, whichever it is.
    expect(taken('Nova | Backend Engineer | REMOTE (Germany)', undefined, { country: 'Germany', cities: [] })).toEqual([['Nova', 'Remote (Germany)']]);
  });

  it('takes the newest monthly threads and their top-level posts', () => {
    const hits = [
      { objectID: '3', title: 'Ask HN: Who is hiring? (October 2026)' },
      { objectID: '2', title: 'Ask HN: Who wants to be hired? (October 2026)' },
      { objectID: '1', title: 'Ask HN: Who is hiring? (September 2026)' },
    ];
    expect(threadIds({ hits }, 6)).toEqual([3, 1]);
    expect(topLevelPosts({ children: [{ id: 7, text: 'A | B' }, { id: 8, text: null }, { text: 'no id' }] })).toEqual([{ id: 7, html: 'A | B' }]);
  });
});

describe('Startup lists', () => {
  const bengaluru = { id: 1, name: 'Bengaluru' };
  const pune = { id: 2, name: 'Pune' };
  const cities = [bengaluru, pune];
  const headers = [
    'data_as_on', 'state', 'city', 'company_name', 'legal_name', 'cin', 'company_website', 'company_status',
    'focus_industry', 'focus_sector', 'services_provided',
  ];

  it('reads the DPIIT columns and every industry column', () => {
    const columns = mapListHeaders(headers);
    expect(columns[headers.indexOf('company_name')]).toBe('name');
    expect(columns[headers.indexOf('legal_name')]).toBeNull();
    expect(columns[headers.indexOf('company_website')]).toBe('website');
    expect(columns.filter((c) => c === 'industry')).toHaveLength(3);
    expect(() => mapListHeaders(['Website', 'Sector'])).toThrow(UserError);
  });

  it('needs a saved city, and a tech industry when there is one', () => {
    const record = { name: 'Acmebill', city: 'Bangalore', website: 'https://acmebill.com', industry: 'Enterprise Software, SaaS' };
    const options = { hasIndustry: true, product: false };
    expect(evaluateListRecord(record, cities, options)).toMatchObject({
      city: bengaluru,
      company: { website: 'https://acmebill.com', locality: 'Bengaluru', source: 'CSV' },
    });
    expect(evaluateListRecord({ ...record, industry: 'Food & Beverages, Food Processing' }, cities, options)).toEqual({ skipped: 'industry' });
    expect(evaluateListRecord({ ...record, city: 'Kochi' }, cities, options)).toEqual({ skipped: 'city' });
    // A list without an industry column (a portfolio) keeps every startup in a saved city.
    expect(evaluateListRecord({ name: 'Acme', city: 'Pune' }, cities, { hasIndustry: false, product: true })).toMatchObject({
      company: { productCompany: true },
    });
  });

  it('reads a CSV and buckets its rows by city, whatever the encoding', async () => {
    const lines = [
      headers.join(','),
      '05-10-2026,Karnataka,Bengaluru,Acmebíll,ACMEBILL PRIVATE LIMITED,U1,https://acmebill.com,Scaling,Enterprise Software,SaaS,Billing',
      '05-10-2026,Maharashtra,Pune,Chai Co,CHAI CO PVT LTD,U2,https://chai.co,Validation,Food & Beverages,Food Processing,',
      '05-10-2026,Maharashtra,Pune,"Fleet, Inc.",FLEET PVT LTD,U3,fleet.in,Prototype,AI,Machine Learning,"Platform, SaaS"',
    ].join('\n');
    const dir = await mkdtemp(join(tmpdir(), 'cold-email-list-'));
    const files = { 'utf8.csv': Buffer.from(`\uFEFF${lines}`, 'utf8'), 'windows.csv': Buffer.from(lines, 'latin1') };
    for (const [name, data] of Object.entries(files)) {
      await writeFile(join(dir, name), data);
      const source = new StartupListSource(join(dir, name), cities);
      expect(await source.discover(pune)).toMatchObject([{ name: 'Fleet, Inc.', description: 'AI, Machine Learning, Platform, SaaS' }]);
      expect((await source.discover(bengaluru)).map((c) => c.name)).toEqual(['Acmebíll']);
    }
  });
});
