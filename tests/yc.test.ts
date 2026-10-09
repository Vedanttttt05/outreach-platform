import { describe, expect, it } from 'vitest';
import { scoreCompany, withProductItem } from '../src/services/scorer.js';
import { ycCompaniesIn, type YcCompany } from '../src/sources/yc.js';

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
