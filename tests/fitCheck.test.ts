import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildFitPrompt,
  confirmProduct,
  FitChecker,
  fitScoreItem,
  fitTextHash,
  isGenericProductName,
  isOutdated,
  ownProduct,
  parseFitAnswer,
  parseStoredVerdict,
  verdictColumns,
  withFitVerdict,
  worthChecking,
  type FitFacts,
  type FitVerdict,
} from '../src/services/fitCheck.js';
import type { ProductSignals } from '../src/services/productSignals.js';
import { scoreItem, scoreTotals } from '../src/services/scorer.js';

// Qualified "companies" from a real run: a CCTV/AMC shop and a product company.
const fencer: FitFacts = {
  name: 'Fencer Services Private Limited',
  domain: 'fencerservices.in',
  description: 'Get professional services in Pune for IT infrastructure AMC, enterprise IT, CCTV installation and networking.',
  homepageText: 'IT Infrastructure AMC Enterprise IT CCTV Installation Networking Solutions Server Maintenance Backend support',
  matchedKeywords: ['Backend', 'Mobile apps', 'Internships'],
};
const raja: FitFacts = {
  name: 'Raja Software Labs',
  domain: 'rajasoftwarelabs.com',
  description: 'Raja Software Labs is a product engineering company helping clients ship products used by millions.',
  homepageText: 'We build web and mobile products: Node.js and Python backends, REST APIs, React apps.',
  matchedKeywords: ['Node.js', 'Python', 'REST API'],
};

const instamojo: FitFacts = {
  name: 'Instamojo Technologies Pvt. Ltd.',
  domain: 'instamojo.com',
  description: null,
  homepageText: 'Start selling online with Instamojo. Create your free online store, collect payments and grow your D2C brand.',
  matchedKeywords: ['SaaS'],
};

const verdict = (kind: FitVerdict['kind'], relevantWork: boolean, reason = 'From the text.', facts = raja): FitVerdict => ({
  kind,
  product: null,
  relevantWork,
  reason,
  model: 'test',
  textHash: fitTextHash(facts),
  checkedAt: '2026-10-09T00:00:00.000Z',
});

describe('buildFitPrompt', () => {
  it('gives the model the facts without the internship keyword', () => {
    const prompt = buildFitPrompt(fencer);
    expect(prompt).toContain('Company: Fencer Services');
    expect(prompt).toContain('CCTV installation');
    expect(prompt).toContain('Keywords found on the site: Backend, Mobile apps');
    expect(prompt).not.toContain('Internships');
  });
});

describe('parseFitAnswer', () => {
  it('reads a JSON answer, even wrapped in text', () => {
    expect(parseFitAnswer('{"kind":"it_hardware_networking","backendWork":false,"reason":"Sells  CCTV and AMC."}')).toEqual({
      kind: 'it_hardware_networking',
      product: null,
      relevantWork: false,
      reason: 'Sells CCTV and AMC.',
    });
    expect(parseFitAnswer('{"kind":"software_products","product":" Instamojo ","backendWork":true,"reason":"Store builder"}').product).toBe('Instamojo');
    expect(parseFitAnswer('{"kind":"software_services","product":"","backendWork":true,"reason":"Apps"}').product).toBeNull();
    expect(parseFitAnswer('Sure: {"kind":"software_products","backendWork":true,"reason":"SaaS"} done').kind).toBe('software_products');
  });

  it.each(['not json at all', '{"kind":"bakery","backendWork":false,"reason":"x"}', '{"kind":"other"}', '{oops}'])(
    'rejects %s',
    (raw) => {
      expect(() => parseFitAnswer(raw)).toThrow();
    },
  );
});

describe('parseStoredVerdict', () => {
  const stored = { kind: 'software_services', product: null, reason: 'Apps.', model: 'm', textHash: 'h', checkedAt: '2026-12-01T00:00:00.000Z' };

  it('reads verdicts stored before there were other fields', () => {
    expect(parseStoredVerdict({ ...stored, backendWork: true })).toMatchObject({ kind: 'software_services', relevantWork: true });
  });

  it('ignores one made for another field', () => {
    expect(parseStoredVerdict({ ...stored, relevantWork: true, field: 'marketing' })).toBeNull();
    expect(parseStoredVerdict({ ...stored, relevantWork: true, field: 'software' })).not.toBeNull();
  });
});

describe('confirmProduct', () => {
  const answer = (kind: FitVerdict['kind'], product: string | null, reason = 'From the text.') => ({ kind, product, relevantWork: true, reason });

  it('keeps a product the site itself names', () => {
    expect(confirmProduct(answer('software_products', 'Instamojo'), instamojo)).toMatchObject({ kind: 'software_products', product: 'Instamojo' });
    expect(confirmProduct(answer('software_products', 'instamojo™'), instamojo).product).toBe('instamojo™');
  });

  it('calls it client work when no real product is named', () => {
    // No name, a category instead of a name, or a name the site never mentions.
    for (const product of [null, '', 'ERP software', 'Mobile Apps & Web Platform', 'Zentrix Cloud']) {
      expect(confirmProduct(answer('software_products', product), instamojo)).toMatchObject({ kind: 'software_services', product: null });
    }
    // The model's own reason says it builds for others.
    expect(confirmProduct(answer('software_products', 'Raja Software Labs', 'Product engineering for clients'), raja)).toMatchObject({
      kind: 'software_services',
      product: null,
    });
    expect(confirmProduct(answer('software_products', 'Instamojo', 'Develops custom software and apps'), instamojo).kind).toBe('software_services');
  });

  it('drops a product named with any other kind', () => {
    expect(confirmProduct(answer('software_services', 'Instamojo'), instamojo)).toMatchObject({ kind: 'software_services', product: null });
    expect(confirmProduct(answer('training_institute', 'Instamojo'), instamojo).product).toBeNull();
  });

  it('tells categories from names', () => {
    expect(isGenericProductName('CRM & ERP Solutions')).toBe(true);
    expect(isGenericProductName('IT services')).toBe(true);
    expect(isGenericProductName('Khatabook')).toBe(false);
    expect(isGenericProductName('Zoho CRM')).toBe(false);
  });
});

describe('fitScoreItem / withFitVerdict', () => {
  it('rewards software companies with backend work and penalises everything else', () => {
    expect(fitScoreItem(verdict('software_services', true))).toMatchObject({ key: 'aiBuildsSoftware', points: 1 });
    expect(fitScoreItem(verdict('software_services', false))).toBeNull();
    expect(fitScoreItem(verdict('unclear', false))).toBeNull();
    // "Marketing agency" plus "writes server-side code" contradicts itself: no penalty.
    expect(fitScoreItem(verdict('marketing_agency', true))).toBeNull();
    expect(fitScoreItem(verdict('training_institute', false, 'Sells Java courses.'))).toMatchObject({
      key: 'aiNotSoftwareCompany',
      points: -4,
      detail: 'training institute or course seller: Sells Java courses.',
    });
  });

  it('replaces an earlier verdict instead of adding a second one', () => {
    const base = [scoreItem('backendTech', 'Backend'), scoreItem('namedEmail')];
    const first = withFitVerdict(base, verdict('software_services', true));
    expect(scoreTotals(first).score).toBe(3 + 2 + 1);
    const second = withFitVerdict(first, verdict('it_hardware_networking', false, 'CCTV.', fencer));
    expect(second.filter((i) => i.rule.startsWith('AI check'))).toHaveLength(1);
    expect(scoreTotals(second)).toEqual({ score: 3 + 2 - 4, fitScore: 3 - 4 });
    // Items stored before rules had keys are recognised by their wording.
    expect(withFitVerdict([{ rule: 'AI check: builds software', points: 1 }], null)).toEqual([]);
  });
});

describe('FitChecker', () => {
  afterEach(() => vi.unstubAllGlobals());

  const ollamaReplies = (...replies: Array<string | Error>) => {
    const fetchMock = vi.fn(async () => {
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify({ response: next }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('asks the model with a JSON schema and reuses a verdict while the text is unchanged', async () => {
    // "Products" without naming one: client work (see confirmProduct).
    const fetchMock = ollamaReplies('{"kind":"software_products","product":"","backendWork":true,"reason":"Builds products."}');
    const checker = new FitChecker(true);
    const fresh = await checker.verdictFor(raja, null, 6);
    expect(fresh).toMatchObject({ kind: 'software_services', product: null, relevantWork: true });
    const body = JSON.parse(((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body as string);
    expect(body.format.properties.kind.enum).toContain('training_institute');
    expect(body.format.required).toContain('product');

    expect(await checker.verdictFor(raja, fresh, 6)).toEqual(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips companies far below MIN_SCORE and pages without text', async () => {
    const fetchMock = ollamaReplies();
    const checker = new FitChecker(true);
    expect(await checker.verdictFor(raja, null, 0)).toBeNull();
    expect(await checker.verdictFor({ ...raja, homepageText: null, description: null }, null, 8)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stops asking after three failures in a row', async () => {
    const down = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const fetchMock = ollamaReplies(down(), down(), down());
    const checker = new FitChecker(true);
    for (let i = 0; i < 4; i++) expect(await checker.verdictFor(raja, null, 6)).toBeNull();
    expect(checker.active).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

const PRODUCT_SITE: ProductSignals = { product: ['pricing page', 'sign-up or login'], agency: [], namesCompany: true };
const named = (product: string | null, kind: FitVerdict['kind'] = 'software_products'): FitVerdict => ({
  ...verdict(kind, true, 'From the text.', instamojo),
  product,
});

describe('ownProduct', () => {
  it("needs a named product on the company's own product-looking site", () => {
    expect(ownProduct(named('Instamojo'), PRODUCT_SITE)).toBe('Instamojo');
    expect(ownProduct(named(null, 'software_services'), PRODUCT_SITE)).toBeNull();
    expect(ownProduct(named('Instamojo'), null)).toBeNull();
    const agency = { product: ['pricing page'], agency: ['services menu', 'asks for a quote'], namesCompany: true };
    expect(ownProduct(named('Instamojo'), agency)).toBeNull();
    expect(ownProduct(named('Instamojo'), { ...PRODUCT_SITE, namesCompany: false })).toBeNull();
    expect(verdictColumns(named('Instamojo'), PRODUCT_SITE)).toEqual({ productName: 'Instamojo' });
    expect(verdictColumns(null, PRODUCT_SITE)).toEqual({ productName: null });
  });

  it('adds its points first and drops the site-builder penalty', () => {
    const base = [scoreItem('cmsOnly', 'WordPress'), scoreItem('onlyGenericEmails')];
    const after = withFitVerdict(base, named('Instamojo'), PRODUCT_SITE);
    expect(after.map((item) => item.key)).toEqual(['ownProduct', 'onlyGenericEmails', 'aiBuildsSoftware']);
    expect(after[0]!.detail).toBe('Instamojo · pricing page, sign-up or login');
    expect(scoreTotals(after).score).toBe(6 - 1 + 1);
    // Asked again with the product gone: its points go too.
    const again = withFitVerdict(after, named(null, 'software_services'), PRODUCT_SITE);
    expect(again.map((item) => item.key)).toEqual(['onlyGenericEmails', 'aiBuildsSoftware']);
  });

  it('leaves a listed product company its own item instead', () => {
    const yc = [scoreItem('productCompany'), scoreItem('onlyGenericEmails')];
    const after = withFitVerdict(yc, named('Instamojo'), PRODUCT_SITE);
    expect(after.map((item) => item.key)).toEqual(['productCompany', 'onlyGenericEmails', 'aiBuildsSoftware']);
  });
});

it('product-looking sites are checked whatever their score', () => {
  expect(worthChecking(0, PRODUCT_SITE)).toBe(true);
  expect(worthChecking(0, { product: ['pricing page'], agency: ['services menu'], namesCompany: false })).toBe(false);
  expect(worthChecking(0, null)).toBe(false);
  expect(worthChecking(5, null)).toBe(true);
});

describe('outdated verdicts', () => {
  it('are product verdicts without a product name', () => {
    expect(isOutdated(named(null))).toBe(true);
    expect(isOutdated(named('Instamojo'))).toBe(false);
    expect(isOutdated(named(null, 'software_services'))).toBe(false);
  });

  it('are asked again even though the text is unchanged', async () => {
    const answer = '{"kind":"software_products","product":"Instamojo","backendWork":true,"reason":"Online stores."}';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: answer })));
    vi.stubGlobal('fetch', fetchMock);
    const fresh = await new FitChecker(true).verdictFor(instamojo, named(null), 0, PRODUCT_SITE);
    expect(fresh?.product).toBe('Instamojo');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
