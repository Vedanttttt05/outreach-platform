import { describe, expect, it } from 'vitest';
import { parsePage, type CrawledPage } from '../src/services/crawler.js';
import {
  detectProductSignals,
  looksLikeProduct,
  parseStoredSignals,
  registrableDomain,
  siteNamesCompany,
  type ProductSignals,
} from '../src/services/productSignals.js';

const SAAS = `<html><head><title>Zenskar | Revenue automation for finance teams</title></head><body>
  <nav><a href="/product">Product</a><a href="/pricing">Pricing</a><a href="https://docs.zenskar.com/">Docs</a>
    <a href="https://app.zenskar.com/login">Log in</a><a href="/contact">Book a demo</a></nav>
  <h1>Billing and revenue recognition on autopilot</h1>
  <p>Zenskar is backed by Accel and leading angel investors.</p>
  <a href="https://play.google.com/store/apps/details?id=com.zenskar.mobile">Get it on Google Play</a>
  <a href="https://jobs.ashbyhq.com/zenskar">We're hiring</a>
</body></html>`;

const AGENCY = `<html><head><title>Webcraft Infotech - Web Development Company in Pune</title></head><body>
  <nav><a href="/services">Services</a><a href="/portfolio">Portfolio</a><a href="/get-a-quote">Get a Free Quote</a>
    <a href="https://crm.webcraft.in/login">Client Login</a><a href="/contact">Get Started</a></nav>
  <p>Webcraft Infotech is a custom software development company. Hire dedicated developers for your project.</p>
  <p>Backed by 10 years of experience and 500+ happy clients across India.</p>
  <a href="https://play.google.com/store/apps/details?id=com.freshmart.shop">FreshMart app we built</a>
  <p>Book a free demo class for our coding course.</p>
</body></html>`;

const pages = (html: string, url: string, kind: CrawledPage['kind'] = 'home'): CrawledPage[] => [{ ...parsePage(html, url), kind }];
const signals = (product: string[] = [], agency: string[] = [], namesCompany = false): ProductSignals => ({ product, agency, namesCompany });

describe('white-label', () => {
  const says = (text: string) => detectProductSignals(pages(`<title>Acme</title><p>${text}</p>`, 'https://acme.example/'), 'acme.example', 'Acme').agency;

  it('counts for services done under someone else’s brand', () => {
    for (const text of ['White Label SEO Services', 'white-label web design', 'White Label Development', 'White-label engineering', 'white label digital marketing services', 'White label mobile app development', 'White label for agencies']) {
      expect(says(text), text).toContain('hires out developers');
    }
  });

  it('is a product’s feature otherwise', () => {
    for (const text of ['a white-label cloud management and billing platform', 'White label mobile apps', 'White-label OCPP charging management system', 'White Label Marketplace', 'White-Label Reseller Pricing', 'fully white-labeled under your firm’s brand', 'White Label Solution']) {
      expect(says(text), text).toEqual([]);
    }
  });
});

describe('detectProductSignals', () => {
  it('reads a product site from its links and text', () => {
    const found = detectProductSignals(pages(SAAS, 'https://www.zenskar.com/'), 'www.zenskar.com', 'Zenskar Technologies');
    expect(found.product).toEqual([
      'pricing page',
      'free trial or demo',
      'sign-up or login',
      'developer docs',
      'its own app in the app stores',
      'investors',
      'jobs on a startup job board',
    ]);
    expect(found.agency).toEqual([]);
    expect(looksLikeProduct(found) && found.namesCompany).toBe(true);
  });

  it('reads an agency, ignoring client logins, client apps, experience and demo classes', () => {
    const found = detectProductSignals(pages(AGENCY, 'https://webcraft.in/'), 'webcraft.in', 'Webcraft Infotech');
    expect(found.product).toEqual([]);
    expect(found.agency).toEqual([
      'services menu',
      'client portfolio',
      'asks for a quote',
      'talks about clients',
      'hires out developers',
      'calls itself a development company',
    ]);
    expect(looksLikeProduct(found)).toBe(false);
  });

  it('reads text signs only on pages about the company', () => {
    const contact = pages('<html><body><p>Start your free trial today</p></body></html>', 'https://acme.io/contact', 'contact');
    expect(detectProductSignals(contact, 'acme.io', 'Acme').product).toEqual([]);
  });

  it("knows whether the site is the company's own", () => {
    const calendly = "<html><head><title>Calendly</title></head><body><a href='/pricing'>Pricing</a></body></html>";
    const found = detectProductSignals(pages(calendly, 'https://calendly.com/'), 'calendly.com', 'Pragmatic Techsoft Pvt Ltd');
    expect(looksLikeProduct(found)).toBe(true);
    expect(found.namesCompany).toBe(false);
  });
});

describe('siteNamesCompany', () => {
  it('wants the brand and most of the name', () => {
    expect(siteNamesCompany('spintly.com Spintly smart access control', 'spintly smart access bangalore office')).toBe(true);
    expect(siteNamesCompany('pro.spyn.co Spyn Pro (c) Atzos Ventures Pvt Ltd', 'atzos ventures p l')).toBe(true);
    expect(siteNamesCompany('grab.com Grab superapp', 'grab greco')).toBe(false);
    expect(siteNamesCompany('calendly.com Easy scheduling', 'pragmatic techsoft')).toBe(false);
    expect(siteNamesCompany('anything', 'pvt ltd')).toBe(false);
  });
});

describe('looksLikeProduct', () => {
  it('weighs product signs against agency signs, except talk of clients', () => {
    expect(looksLikeProduct(signals(['pricing page'], ['talks about clients']))).toBe(true);
    expect(looksLikeProduct(signals(['pricing page'], ['services menu']))).toBe(false);
    expect(looksLikeProduct(signals(['pricing page', 'sign-up or login'], ['services menu']))).toBe(true);
    expect(looksLikeProduct(signals())).toBe(false);
  });
});

it('registrableDomain keeps country second levels', () => {
  expect(registrableDomain('app.acme.co.in')).toBe('acme.co.in');
  expect(registrableDomain('www.zenskar.com')).toBe('zenskar.com');
  expect(registrableDomain('live.elabassist.com')).toBe('elabassist.com');
});

it('stored signals round-trip, and malformed ones are ignored', () => {
  const stored = signals(['pricing page'], ['services menu'], true);
  expect(parseStoredSignals(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  expect(parseStoredSignals(null)).toBeNull();
  expect(parseStoredSignals({ product: 'pricing page', agency: [3] })).toEqual(signals());
});
