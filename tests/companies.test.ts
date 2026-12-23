import { describe, expect, it } from 'vitest';
import { buildMergePatch, planUpserts, prepareCompany, type PreparedCompany, type StoredCompany } from '../src/services/companies.js';

describe('prepareCompany', () => {
  it('cleans names, websites, emails and phones', () => {
    expect(
      prepareCompany({
        name: '  ACME IT SOLUTIONS PRIVATE LIMITED ',
        source: 'OVERPASS',
        website: 'www.acmeit.in/contact',
        emails: ['Info@AcmeIT.in; hr@acmeit.in', 'bad-email'],
        phone: '+91 20 1234 5678; 020 1234 5678',
        techStack: ['TypeScript', 'typescript', 'Go'],
      }),
    ).toEqual({
      name: 'Acme IT Solutions Private Limited',
      normalizedName: 'acme it solutions',
      source: 'OVERPASS',
      website: 'https://www.acmeit.in',
      domain: 'acmeit.in',
      description: null,
      address: null,
      locality: null,
      phone: '+91 20 1234 5678; 020 1234 5678',
      githubOrg: null,
      techStack: ['TypeScript', 'Go'],
      discoveredEmails: ['info@acmeit.in', 'hr@acmeit.in'],
      lat: null,
      lng: null,
      productCompany: false,
      jobsUrl: null,
      hiring: null,
    });
  });

  it('derives githubOrg from a GitHub website', () => {
    expect(prepareCompany({ name: 'Acme Labs', source: 'GITHUB', website: 'https://github.com/acme-labs' })).toMatchObject({
      website: 'https://github.com/acme-labs',
      domain: null,
      githubOrg: 'acme-labs',
    });
  });

  it('skips nameless and excluded large companies', () => {
    expect(prepareCompany({ name: ' Pvt. Ltd. ', source: 'OVERPASS' })).toBeNull();
    expect(prepareCompany({ name: 'Tata Consultancy Services', source: 'OVERPASS', website: 'https://www.tcs.com' })).toBeNull();
    expect(prepareCompany({ name: 'IBM', source: 'OVERPASS' })).toBeNull();
    expect(prepareCompany({ name: 'L&T Finance - Mahape', source: 'OVERPASS' })).toBeNull();
  });

  it('only excludes by name when there is no website to tell them apart', () => {
    expect(prepareCompany({ name: 'Amazon Web Solutions', source: 'OVERPASS', website: 'amazonwebsolutions.in' })).not.toBeNull();
  });
});

describe('buildMergePatch', () => {
  const existing = {
    website: 'https://acme.in',
    domain: 'acme.in',
    description: null,
    address: 'Baner, Pune',
    locality: null,
    phone: null,
    githubOrg: null,
    techStack: ['Go'],
    discoveredEmails: ['info@acme.in'],
    cityId: 3,
    lat: null,
    lng: null,
    productCompany: false,
    jobsUrl: null,
    hiring: null,
  };
  const incoming = prepareCompany({
    name: 'Acme Infotech',
    source: 'GEOAPIFY',
    website: 'https://other-site.in',
    description: 'Custom software',
    address: 'Somewhere else',
    phone: '+91 98765 43210',
    emails: ['info@acme.in', 'careers@acme.in'],
    techStack: ['go', 'TypeScript'],
  })!;

  it('fills gaps and unions lists without overwriting existing values', () => {
    expect(buildMergePatch(existing, incoming, 3)).toEqual({
      description: 'Custom software',
      phone: '+91 98765 43210',
      techStack: ['Go', 'TypeScript'],
      discoveredEmails: ['info@acme.in', 'careers@acme.in'],
    });
  });

  it('attaches a city only to companies that have none', () => {
    expect(buildMergePatch({ ...existing, cityId: null }, incoming, 3).cityId).toBe(3);
    expect(buildMergePatch(existing, incoming, 7).cityId).toBeUndefined();
  });

  it('fills missing coordinates', () => {
    const located = prepareCompany({ name: 'Acme', source: 'OVERTURE', website: 'https://acme.in', lat: 19.07, lng: 72.99 })!;
    expect(buildMergePatch(existing, located, 3)).toEqual({ lat: 19.07, lng: 72.99 });
    expect(buildMergePatch({ ...existing, lat: 19.1, lng: 73 }, located, 3)).toEqual({});
  });

  it('marks product companies and follows the latest hiring flag', () => {
    const yc = prepareCompany({ name: 'Acme Infotech', source: 'YC', productCompany: true, hiring: true, jobsUrl: 'https://www.ycombinator.com/companies/acme/jobs' })!;
    expect(buildMergePatch(existing, yc, 3)).toMatchObject({ productCompany: true, hiring: true, jobsUrl: 'https://www.ycombinator.com/companies/acme/jobs' });
    expect(buildMergePatch({ ...existing, productCompany: true, hiring: true, jobsUrl: 'https://acme.in/careers' }, { ...yc, productCompany: false, hiring: null }, 3)).toEqual({});
  });

  it('replaces only the openings this source found before', () => {
    const opening = (title: string, source: 'yc' | 'site') => ({ title, url: null, location: null, source });
    const from = (openings?: ReturnType<typeof opening>[]) => prepareCompany({ name: 'Acme', source: 'YC', openings })!;
    const stored = { ...existing, openings: [opening('Backend Intern', 'site'), opening('Backend Engineer', 'yc')] };
    expect(buildMergePatch(stored, from([opening('Full Stack Developer', 'yc')]), 3)).toEqual({ openings: [opening('Backend Intern', 'site'), opening('Full Stack Developer', 'yc')] });
    // It looked and there are none now; the same ones as before; it didn't look.
    expect(buildMergePatch(stored, from([]), 3)).toEqual({ openings: [opening('Backend Intern', 'site')] });
    expect(buildMergePatch(stored, from([opening('Backend Engineer', 'yc')]), 3)).toEqual({});
    expect(buildMergePatch(stored, from(), 3)).toEqual({});
  });

  it('returns an empty patch when nothing is new', () => {
    const same = prepareCompany({ name: 'Acme', source: 'OVERPASS', website: 'https://acme.in' })!;
    expect(buildMergePatch(existing, same, 3)).toEqual({});
  });
});

describe('planUpserts', () => {
  const prepared = (name: string, website?: string, extra: Partial<PreparedCompany> = {}): PreparedCompany => ({
    ...prepareCompany({ name, source: 'OVERTURE', website })!,
    ...extra,
  });
  const stored = (id: number, normalizedName: string, extra: Partial<StoredCompany> = {}): StoredCompany => ({
    id,
    normalizedName,
    website: null,
    domain: null,
    description: null,
    address: null,
    locality: null,
    phone: null,
    githubOrg: null,
    techStack: [],
    discoveredEmails: [],
    cityId: 1,
    lat: null,
    lng: null,
    productCompany: false,
    jobsUrl: null,
    hiring: null,
    ...extra,
  });

  it('creates new companies, merging repeats within the batch into the first', () => {
    const plan = planUpserts(
      [prepared('Acme Infotech', 'acme.in'), prepared('ACME INFOTECH PVT LTD', undefined, { phone: '020 1234 5678' }), prepared('Zeta Labs')],
      [],
      new Set(),
      1,
    );
    expect(plan.counts).toEqual({ created: 2, merged: 1, unchanged: 0, skipped: 0 });
    expect(plan.creates.map((c) => [c.normalizedName, c.domain, c.phone, c.cityId])).toEqual([
      ['acme infotech', 'acme.in', '020 1234 5678', 1],
      ['zeta labs', null, null, 1],
    ]);
    expect(plan.updates).toEqual([]);
  });

  it('merges into a stored company by name in the city, else by domain anywhere', () => {
    const rows = [stored(10, 'acme infotech'), stored(11, 'zeta technologies', { website: 'https://zeta.io', domain: 'zeta.io', cityId: 2 })];
    const plan = planUpserts([prepared('Acme Infotech', 'acme.in'), prepared('Zeta Labs', 'https://zeta.io')], rows, new Set(), 1);
    expect(plan.counts).toEqual({ created: 0, merged: 1, unchanged: 1, skipped: 0 });
    expect(plan.updates).toEqual([{ id: 10, patch: { website: 'https://acme.in', domain: 'acme.in' } }]);
  });

  it("never takes another company's domain or its name slot in the city", () => {
    const rows = [
      stored(10, 'acme infotech', { website: 'https://sites.google.com/view/acme' }),
      stored(11, 'acme global', { website: 'https://acme.in', domain: 'acme.in' }),
      stored(12, 'beta soft', { website: 'https://beta.in', domain: 'beta.in', cityId: null }),
    ];
    const plan = planUpserts([prepared('Acme Infotech', 'acme.in'), prepared('Beta Systems', 'beta.in')], rows, new Set(['beta soft']), 1);
    // Acme's domain belongs to row 11; Beta Soft's name is already used in city 1 by another row.
    expect(plan.updates).toEqual([]);
    expect(plan.counts.unchanged).toBe(2);
  });

  it('moves a company without a city into this one when its name is free there', () => {
    const plan = planUpserts([prepared('Beta Systems', 'beta.in')], [stored(12, 'beta soft', { website: 'https://beta.in', domain: 'beta.in', cityId: null })], new Set(), 1);
    expect(plan.updates).toEqual([{ id: 12, patch: { cityId: 1 } }]);
  });
});
