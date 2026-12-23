import { describe, expect, it } from 'vitest';
import { scoreCompany, withProductItem } from '../src/services/scorer.js';
import { postingsOnPage, ycCompaniesIn, ycCompaniesOutside, ycOpenings, type YcCompany } from '../src/sources/yc.js';
import type { Home } from '../src/utils/jobPlace.js';

const yc = (name: string, extra: Partial<YcCompany> = {}): YcCompany => ({
  name,
  slug: name.toLowerCase(),
  website: `https://${name.toLowerCase()}.com`,
  all_locations: 'Bengaluru, KA, India',
  one_liner: 'Payroll software for SMEs',
  status: 'Active',
  isHiring: false,
  url: `https://www.ycombinator.com/companies/${name.toLowerCase()}`,
  ...extra,
});

describe('ycCompaniesIn', () => {
  const directory = [
    yc('Acme', { isHiring: true }),
    yc('Bangalore Labs', { all_locations: 'Bangalore, KA, India; Remote' }),
    yc('Gone', { status: 'Inactive' }),
    yc('Delhi Co', { all_locations: 'New Delhi, DL, India' }),
    yc('SF Co', { all_locations: 'San Francisco, CA, USA' }),
  ];

  it('keeps active startups in the city, under any of its names', () => {
    expect(ycCompaniesIn(directory, 'Bengaluru').map((c) => c.name)).toEqual(['Acme', 'Bangalore Labs']);
    expect(ycCompaniesIn(directory, 'Delhi').map((c) => c.name)).toEqual(['Delhi Co']);
    expect(ycCompaniesIn(directory, 'Pune')).toEqual([]);
  });

  it('marks them as product companies, with the YC jobs page when hiring', () => {
    const [acme, labs] = ycCompaniesIn(directory, 'Bengaluru');
    expect(acme).toMatchObject({
      source: 'YC',
      website: 'https://acme.com',
      description: 'Payroll software for SMEs',
      locality: 'Bengaluru',
      productCompany: true,
      hiring: true,
      jobsUrl: 'https://www.ycombinator.com/companies/acme/jobs',
    });
    expect(labs).toMatchObject({ hiring: false, jobsUrl: null });
  });
});

describe('outside your cities', () => {
  const india: Home = { country: 'India', cities: [{ name: 'Bengaluru' }, { name: 'Delhi' }] };
  const directory = [
    yc('InYourCity', { isHiring: true }),
    yc('JaipurCo', { all_locations: 'Jaipur, RJ, India; Remote' }),
    yc('SomewhereInIndia', { all_locations: 'India' }),
    yc('StateOnly', { all_locations: 'MH, India' }),
    yc('HiresThere', { all_locations: 'San Francisco, CA, USA; Remote', isHiring: true }),
    yc('RemoteElsewhere', { all_locations: 'San Francisco, CA, USA; Remote', isHiring: true }),
    yc('BerlinCo', { all_locations: 'Berlin, BE, Germany', isHiring: true }),
    yc('Gone', { all_locations: 'Jaipur, RJ, India', status: 'Inactive' }),
  ];
  const found = (home: Home, slugs: string[] = []) => ycCompaniesOutside(directory, home, new Set(slugs)).map((c) => [c.name, c.locality]);

  it('finds startups elsewhere in your country, and ones with a job there', () => {
    expect(found(india, ['hiresthere', 'inyourcity', 'gone'])).toEqual([
      ['JaipurCo', 'Jaipur'],
      ['SomewhereInIndia', 'Remote (India)'],
      ['StateOnly', 'Remote (India)'],
      ['HiresThere', 'Remote (India)'],
    ]);
  });

  it('goes by the country of your cities, whichever it is', () => {
    expect(found({ country: 'Germany', cities: [{ name: 'Munich' }] })).toEqual([['BerlinCo', 'Berlin']]);
    expect(found({ country: 'Germany', cities: [{ name: 'Berlin' }] }, ['hiresthere'])).toEqual([['HiresThere', 'Remote (Germany)']]);
  });

  const page = (jobs: Array<Record<string, unknown>>) =>
    `<div data-page="${JSON.stringify({ props: { jobPostings: jobs } }).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></div>`;
  const job = (title: string, extra: Record<string, unknown> = {}) => ({
    title, companyUrl: '/companies/acme', url: `/companies/acme/jobs/1-${title.toLowerCase().replace(/\W+/g, '-')}`,
    location: 'IN', role: 'eng', roleSpecificType: 'Full stack', minExperience: 'Any (new grads ok)', createdAt: '7 days', ...extra,
  });

  it('reads the jobs on a YC page, without ones nobody took down', () => {
    const [first, ...rest] = postingsOnPage(page([job('Backend Engineer', { minExperience: '3+ years' }), job('Old', { createdAt: 'over 4 years' }), job('', {})]));
    expect(rest).toEqual([]);
    expect(first).toEqual({
      title: 'Backend Engineer', company: 'acme', url: 'https://www.ycombinator.com/companies/acme/jobs/1-backend-engineer',
      location: 'IN', department: 'eng Full stack', years: 3,
    });
    expect(postingsOnPage('<p>Not found</p>')).toEqual([]);
    expect(postingsOnPage(page([]))).toEqual([]);
  });

  it('keeps the jobs for you, in your country or open to anyone', () => {
    const wanted = (...jobs: Array<Record<string, unknown>>) => ycOpenings(postingsOnPage(page(jobs)), india).map((opening) => opening.title);
    expect(
      wanted(
        job('Backend Engineer'),
        job('Software Engineer'),
        job('Software Engineer, Payments', { roleSpecificType: 'Android' }),
        job('DevOps Engineer'),
        job('Senior Backend Engineer'),
        job('Full Stack Engineer', { minExperience: '6+ years' }),
        job('Engineering Intern', { roleSpecificType: '' }),
        job('Marketing Intern', { role: 'marketing', roleSpecificType: '' }),
        job('Content Intern', { role: 'operations', roleSpecificType: '' }),
      ),
    ).toEqual(['Backend Engineer', 'Software Engineer', 'Engineering Intern']);
    expect(
      wanted(
        job('Backend Engineer', { location: 'Remote (US)' }),
        job('Backend Engineer - India', { location: 'Remote (US)' }),
        job('Backend Developer', { location: 'Remote (Worldwide)' }),
        job('Full Stack Developer', { location: 'Remote' }),
      ),
    ).toEqual(['Backend Engineer - India', 'Backend Developer']);
  });
});

describe('product points', () => {
  it('scores a product company even when its site names no tech', () => {
    const plain = scoreCompany({ text: 'We help small businesses run payroll.', careersText: '', emailConfidences: ['HIGH'] });
    const product = scoreCompany({ text: 'We help small businesses run payroll.', careersText: '', emailConfidences: ['HIGH'], productCompany: true });
    expect(product.score - plain.score).toBe(6);
    expect(product.breakdown[0]).toMatchObject({ key: 'productCompany', points: 6 });
  });

  it("doesn't hold a product company's marketing site against it", () => {
    const site = { text: 'Built with WordPress. SEO and social media marketing for our brand.', careersText: '', emailConfidences: [] as const };
    expect(scoreCompany({ ...site }).breakdown.map((item) => item.key)).toEqual(expect.arrayContaining(['cmsOnly']));
    expect(scoreCompany({ ...site, productCompany: true }).breakdown.map((item) => item.key)).not.toContain('cmsOnly');
    const stored = scoreCompany({ ...site }).breakdown;
    expect(withProductItem(stored, true).map((item) => item.key)).not.toContain('cmsOnly');
  });

  it('adds or removes the item to match the flag, once', () => {
    const base = scoreCompany({ text: 'Node.js APIs', careersText: '', emailConfidences: [] }).breakdown;
    const once = withProductItem(withProductItem(base, true), true);
    expect(once.filter((item) => item.key === 'productCompany')).toHaveLength(1);
    expect(withProductItem(once, false)).toEqual(base);
  });
});
