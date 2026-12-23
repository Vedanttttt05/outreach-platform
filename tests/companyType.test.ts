import { describe, expect, it } from 'vitest';
import { FIELD_KEYS, fieldFor } from '../src/config/fields/index.js';
import { SCORE_POINTS, TARGETING_RULES } from '../src/config/keywords.js';
import { AGENCY_SIGNS, PRODUCT_SIGNS } from '../src/config/product.js';
import { env } from '../src/config/env.js';
import type { CompanyType } from '../src/generated/prisma/enums.js';
import { activeField } from '../src/services/activeProfile.js';
import { companyTypeOf, typeRank, withTypeItems, type TypeFacts } from '../src/services/companyType.js';
import { rankByCompany, type RankedLead } from '../src/services/priority.js';
import type { ProductSignals } from '../src/services/productSignals.js';
import { rescored, type RescorableCompany } from '../src/services/rescore.js';
import { scoreCompany, scoreTotals, type ScoreItem } from '../src/services/scorer.js';

const { agencySigns } = activeField().targeting!;
const signs = (product: string[], agency: string[], namesCompany = true): ProductSignals => ({ product, agency, namesCompany });
const AGENCY_SITE = signs([], [AGENCY_SIGNS.services, AGENCY_SIGNS.portfolio, AGENCY_SIGNS.outsourcing, AGENCY_SIGNS.clients]);
const PRODUCT_SITE = signs([PRODUCT_SIGNS.pricing, PRODUCT_SIGNS.trial, PRODUCT_SIGNS.signup], []);

const facts = (extra: Partial<TypeFacts> = {}): TypeFacts => ({
  domain: 'nova.example',
  source: 'OVERTURE',
  productCompany: false,
  productName: null,
  typeByYou: null,
  hiring: null,
  openings: null,
  ...extra,
});

describe('companyTypeOf', () => {
  const type = (company: Partial<TypeFacts>, signals: ProductSignals | null, kind: string | null) => companyTypeOf(facts(company), { signals, kind });

  it('knows a product company by its product or by the list it came from', () => {
    expect(type({ productName: 'Nova' }, PRODUCT_SITE, 'software_products')).toBe('PRODUCT');
    expect(type({ productCompany: true }, null, null)).toBe('PRODUCT');
  });

  it('calls a site with several signs of client work an agency, whatever the AI check says', () => {
    expect(AGENCY_SITE.agency.length - 1).toBe(agencySigns); // "talks about clients" doesn't count
    for (const kind of ['software_services', 'software_products', 'unclear', null]) expect(type({}, AGENCY_SITE, kind)).toBe('AGENCY');
  });

  it('takes the AI check’s word for an agency only when the site shows it too', () => {
    const oneSign = signs([], [AGENCY_SIGNS.services]);
    expect(type({}, oneSign, 'software_services')).toBe('AGENCY');
    expect(type({}, oneSign, 'marketing_agency')).toBe('AGENCY');
    expect(type({}, oneSign, 'unclear')).toBe('UNCLEAR');
    // Nothing on its site says so: product companies talk about their clients too.
    expect(type({}, signs([], []), 'software_services')).toBe('UNCLEAR');
    expect(type({}, signs([], [AGENCY_SIGNS.clients]), 'software_services')).toBe('UNCLEAR');
    // Looks like a product, but the check couldn't name it: for you to look at.
    expect(type({}, signs([PRODUCT_SIGNS.pricing, PRODUCT_SIGNS.trial], [AGENCY_SIGNS.services]), 'software_services')).toBe('UNCLEAR');
  });

  it('is unclear until its site was read for signs, even when the AI check calls it something', () => {
    for (const kind of ['software_services', 'training_institute', null]) expect(type({}, null, kind)).toBe('UNCLEAR');
  });

  it('knows other lines of business', () => {
    expect(type({}, signs([], []), 'training_institute')).toBe('OTHER');
    expect(type({}, signs([], [AGENCY_SIGNS.services]), 'it_hardware_networking')).toBe('OTHER');
  });

  it('believes you over all of that, but a company too big for a cold email stays one', () => {
    expect(type({ typeByYou: 'PRODUCT' }, AGENCY_SITE, 'software_services')).toBe('PRODUCT');
    expect(type({ typeByYou: 'AGENCY', productCompany: true }, PRODUCT_SITE, 'software_products')).toBe('AGENCY');
    expect(type({ domain: 'razorpay.com', productCompany: true, typeByYou: 'PRODUCT' }, PRODUCT_SITE, 'software_products')).toBe('LARGE');
    // On software's own list.
    expect(type({ domain: 'cashfree.com', productName: 'Payments' }, PRODUCT_SITE, 'software_products')).toBe('LARGE');
  });
});

describe('the points for it', () => {
  const { points } = activeField().targeting!;
  const items = (type: CompanyType, company: Partial<TypeFacts>, signals: ProductSignals | null) =>
    Object.fromEntries(withTypeItems([], type, facts(company), signals).map((item) => [item.key, [item.points, item.detail]]));

  it('takes points off for working for clients, and says why', () => {
    expect(items('AGENCY', {}, AGENCY_SITE)).toEqual({ clientWork: [points.clientWork, AGENCY_SITE.agency.join(', ')] });
    expect(items('AGENCY', { typeByYou: 'AGENCY' }, null)).toEqual({ clientWork: [points.clientWork, 'you said so'] });
    expect(items('UNCLEAR', {}, signs([], [AGENCY_SIGNS.services]))).toEqual({});
  });

  it('adds points for hiring now, for an opening for you, and for investors', () => {
    expect(items('PRODUCT', { hiring: true }, PRODUCT_SITE)).toEqual({ hiringNow: [points.hiringNow, undefined] });
    const opening = { title: 'Backend Intern', url: 'https://nova.example/jobs/1', location: 'Pune', source: 'board' };
    expect(items('PRODUCT', { openings: [opening, { ...opening, url: 'https://nova.example/jobs/2' }] }, null)).toEqual({
      hiringNow: [points.hiringNow, undefined],
      matchingOpening: [points.matchingOpening, 'Backend Intern'],
    });
    expect(items('PRODUCT', { source: 'YC' }, null)).toEqual({ funded: [points.funded, 'Y Combinator'] });
    expect(items('PRODUCT', { source: 'OVERPASS', productCompany: true }, PRODUCT_SITE)).toEqual({ funded: [points.funded, expect.stringContaining('list')] });
    expect(items('UNCLEAR', {}, signs([PRODUCT_SIGNS.funding], []))).toEqual({ funded: [points.funded, 'its site names them'] });
  });

  it('follows your word: a product company’s points, or none of them', () => {
    const product = [{ key: 'ownProduct' as const, rule: 'Sells its own product', points: SCORE_POINTS.ownProduct, detail: 'Nova' }];
    const said = (typeByYou: 'PRODUCT' | 'AGENCY', before: ScoreItem[]) => withTypeItems(before, typeByYou, facts({ typeByYou }), null).map((item) => [item.key, item.points, item.detail]);
    expect(said('PRODUCT', [])).toEqual([['ownProduct', SCORE_POINTS.ownProduct, 'you said so']]);
    expect(said('PRODUCT', product)).toEqual([['ownProduct', SCORE_POINTS.ownProduct, 'Nova']]);
    expect(said('AGENCY', product)).toEqual([['clientWork', points.clientWork, 'you said so']]);
    // Taken back: nothing of it stays.
    expect(withTypeItems(withTypeItems([], 'PRODUCT', facts({ typeByYou: 'PRODUCT' }), null), 'UNCLEAR', facts(), null)).toEqual([]);
  });

  it('replaces the items of an earlier score instead of adding to them', () => {
    const agency = withTypeItems([], 'AGENCY', facts({ hiring: true }), AGENCY_SITE);
    expect(withTypeItems(agency, 'PRODUCT', facts(), PRODUCT_SITE)).toEqual([]);
  });

  it('are part of what is stored, so a recalculation prices them again', () => {
    const company: RescorableCompany = {
      scoreBreakdown: [{ key: 'clientWork', rule: 'Works for clients', points: -100 }],
      fitCheck: null, productCompany: false, productName: null, productSignals: AGENCY_SITE as never,
      domain: 'nova.example', pickedAt: null, source: 'OVERTURE', typeByYou: null, hiring: true, openings: null,
    };
    const { breakdown, companyType } = rescored(company, []);
    expect(companyType).toBe('AGENCY');
    expect(breakdown.map((item) => [item.key, item.points])).toEqual([['clientWork', points.clientWork], ['hiringNow', points.hiringNow]]);
  });
});

describe('an agency against a product startup', () => {
  /** A company as it is scored and stored, from its site's text on. */
  const scored = (text: string, confidences: Array<'HIGH' | 'MEDIUM' | 'LOW'>, company: Partial<RescorableCompany>, kind: string, product: string | null) => {
    const read = scoreCompany({ text, careersText: '', emailConfidences: confidences, productCompany: company.productCompany });
    const { breakdown, companyType, productName } = rescored(
      {
        scoreBreakdown: read.breakdown as never,
        fitCheck: { kind, product, relevantWork: true, reason: 'Says so.', model: 'm', textHash: 'h', checkedAt: '2026-12-24' },
        productCompany: false, productName: null, productSignals: null, domain: 'nova.example', pickedAt: null,
        source: 'OVERTURE', typeByYou: null, hiring: null, openings: null,
        ...company,
      },
      confidences,
    );
    return { ...scoreTotals(breakdown), companyType, productName };
  };
  // The typical agency of the database: its stack on the homepage, a named contact, the AI check's point.
  const agency = scored('Custom software and mobile app development. Node.js, React Native, Laravel.', ['HIGH'], { productSignals: AGENCY_SITE as never }, 'software_services', null);
  // A startup that says nothing about its stack and lists only info@.
  const startup = scored('Payroll in minutes. Start your free trial.', ['LOW'], { productSignals: PRODUCT_SITE as never }, 'software_products', 'Nova');

  it('scores a typical agency below a product startup that only has an info@ email', () => {
    expect([agency.companyType, startup.companyType]).toEqual(['AGENCY', 'PRODUCT']);
    expect(agency.score).toBeLessThan(startup.score);
    // And the startup qualifies while the agency doesn't.
    expect(agency.score).toBeLessThan(env.MIN_SCORE);
    expect(startup.score).toBeGreaterThanOrEqual(env.MIN_SCORE);
  });

  it('emails the startup first, even against an agency with every point there is', () => {
    const best = Object.values(SCORE_POINTS).filter((points) => points > 0).reduce((sum, points) => sum + points, 0) + 100;
    const row = (id: number, company: Partial<NonNullable<RankedLead['company']>>): RankedLead => ({
      id, companyId: id, confidence: 'HIGH', emailSource: 'SCRAPED_SITE',
      company: { score: 5, hiring: null, productCompany: false, productName: null, pickedAt: null, ...company },
    });
    const order = rankByCompany([
      row(1, { companyType: 'AGENCY', score: best, hiring: true, productCompany: true }),
      row(2, { companyType: 'OTHER', score: best }),
      row(3, { companyType: 'UNCLEAR', score: 6 }),
      row(4, { companyType: null, score: 8 }),
      row(5, { companyType: 'PRODUCT', score: 5 }),
      row(6, { companyType: 'PRODUCT', score: 9 }),
      row(7, { companyType: 'LARGE', score: best }),
      row(8, { companyType: 'AGENCY', score: 1, pickedAt: new Date() }),
    ]).map((group) => group.best.id);
    // Yours, product companies by score, unclear ones (a type not worked out yet is unclear), other, agencies.
    expect(order).toEqual([8, 6, 5, 4, 3, 2, 1, 7]);
  });
});

describe('fields', () => {
  const custom = { name: 'architecture', siteWords: ['Urban planning'], nameWords: ['architects'] };

  it('only software tells companies apart', () => {
    expect(FIELD_KEYS.filter((key) => fieldFor(key, custom).targeting)).toEqual(['software']);
  });

  it('has a kind for every type and points for every rule', () => {
    const { targeting, fitCheck, sources } = fieldFor('software', custom);
    const kinds = Object.keys(fitCheck.kinds);
    for (const kind of [...targeting!.agencyKinds, ...targeting!.otherKinds]) expect(kinds).toContain(kind);
    expect(targeting!.agencyKinds.some((kind) => targeting!.otherKinds.includes(kind))).toBe(false);
    expect(Object.keys(targeting!.points).sort()).toEqual([...TARGETING_RULES].sort());
    for (const source of targeting!.maps.sources) expect(sources).toContain(source);
    for (const company of targeting!.bigCompanies) {
      expect(company.careers).toMatch(/^https:\/\//);
      expect(company.domain).toBe(company.domain.toLowerCase());
    }
  });

  it('ranks types from product companies down', () => {
    const types: CompanyType[] = ['LARGE', 'AGENCY', 'OTHER', 'UNCLEAR', 'PRODUCT'];
    expect(types.sort((a, b) => typeRank(a) - typeRank(b))).toEqual(['PRODUCT', 'UNCLEAR', 'OTHER', 'AGENCY', 'LARGE']);
  });
});
