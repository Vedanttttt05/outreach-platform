import {
  AGENCY_SIGNS,
  APP_SUBDOMAINS,
  CLIENT_WORK,
  DEV_COMPANY,
  DOCS_PATH,
  DOCS_SUBDOMAINS,
  DOCS_TEXT,
  FUNDING,
  INVESTOR_NAMES,
  OUTSOURCING,
  PORTAL_LOGIN,
  PORTFOLIO_PATH,
  PORTFOLIO_TEXT,
  PRICE_PER_PERIOD,
  PRICING_PATH,
  PRICING_TEXT,
  PRODUCT_SIGNS,
  QUOTE,
  SERVICES_PATH,
  SERVICES_TEXT,
  SIGNUP_PATH,
  SIGNUP_TEXT,
  STARTUP_JOB_BOARDS,
  TRIAL_OR_DEMO,
  WEAK_AGENCY_SIGNS,
} from '../config/product.js';
import { hostMatches } from '../config/domains.js';
import { normalizeCompanyName } from '../utils/normalize.js';
import type { CrawledPage } from './crawler.js';
import type { PageKind } from './emailExtractor.js';
import { WEAK_WORDS } from './websiteResolver.js';

/**
 * What a company's site shows, as labels (PRODUCT_SIGNS / AGENCY_SIGNS), stored as Company.productSignals:
 * a pricing page, sign-up, docs or an app of its own on one side; a services menu, client work and quotes on
 * the other. The AI check's product name only counts when the site backs it up (services/fitCheck.ts).
 */
export interface ProductSignals {
  product: string[];
  agency: string[];
  /**
   * The site names the company. Listings sometimes carry another company's site (a Calendly booking
   * link, a parent brand): its pricing page says nothing about this company.
   */
  namesCompany: boolean;
}

/** More signs of a product than of an agency (and at least one). */
export const looksLikeProduct = (signals: ProductSignals): boolean =>
  signals.product.length > signals.agency.filter((sign) => !WEAK_AGENCY_SIGNS.has(sign)).length;

/** A stored Company.productSignals (null when there's none, or it's malformed). */
export function parseStoredSignals(value: unknown): ProductSignals | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { product, agency, namesCompany } = value as Record<string, unknown>;
  const labels = (items: unknown) => (Array.isArray(items) ? items.filter((item): item is string => typeof item === 'string') : []);
  return { product: labels(product), agency: labels(agency), namesCompany: namesCompany === true };
}

/** Second-level labels under which a country's domains are registered ("acme.co.in"). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'res', 'firm', 'gen', 'ind']);

/** "app.acme.co.in" -> "acme.co.in", "www.zenskar.com" -> "zenskar.com". */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.+$/, '').split('.');
  const countryLevel = labels.length >= 3 && SECOND_LEVEL.has(labels.at(-2)!) && labels.at(-1)!.length === 2;
  return labels.slice(countryLevel ? -3 : -2).join('.');
}

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Words of listing names that sites don't repeat ("Spintly Smart Access - Bangalore Office"). */
const LISTING_WORDS = new Set([...WEAK_WORDS, 'office', 'branch', 'pvt', 'inc', 'corp', 'corporation', 'group', 'opc', 'unit']);

/**
 * Whether a site is this company's: it shows the name's first distinctive word (the brand) and most of
 * the others. "Pragmatic Techsoft" listed with calendly.com, or "Grab Greco" with grab.com, are not.
 */
export function siteNamesCompany(siteText: string, normalizedName: string): boolean {
  const text = ` ${siteText.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const squashed = text.replaceAll(' ', '');
  const words = normalizedName.split(' ').filter((w) => w.length >= 3 && !LISTING_WORDS.has(w));
  if (words.length === 0) return false;
  const found = words.map((w) => text.includes(` ${w} `) || (w.length >= 5 && squashed.includes(w)));
  return found[0]! && found.filter(Boolean).length >= 0.6 * words.length;
}

/**
 * A Play Store or App Store listing whose app id or name carries the company's name: its own app,
 * not one it built for a client.
 */
function isOwnApp(url: URL, stems: readonly string[]): boolean {
  if (url.hostname === 'play.google.com' && url.pathname.startsWith('/store/apps/details')) {
    const appId = (url.searchParams.get('id') ?? '').toLowerCase();
    return appId.split('.').some((part) => stems.some((stem) => part.includes(stem)));
  }
  if ((url.hostname === 'apps.apple.com' || url.hostname === 'itunes.apple.com') && url.pathname.includes('/app/')) {
    const name = url.pathname.split('/app/')[1]!.split('/')[0]!;
    const slug = compact(safeDecode(name));
    return stems.some((stem) => slug.includes(stem));
  }
  return false;
}

/** The text of a URL part, as it is when it isn't valid percent-encoding. */
function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** What the company's own app ids and names contain: its domain's name, or its name squashed. */
function nameStems(site: string, companyName: string): string[] {
  const stems = [compact(site.split('.')[0]!), compact(normalizeCompanyName(companyName).split(' ')[0]!)];
  return [...new Set(stems)].filter((stem) => stem.length >= 4);
}

/** Pages whose text is read for signs (contact and team pages are addresses and names). */
const TEXT_PAGES: readonly PageKind[] = ['home', 'about', 'services', 'technologies', 'careers'];

type SitePage = Pick<CrawledPage, 'kind' | 'title' | 'text' | 'links'>;

/**
 * The product and agency signs on a company's site: its links (pricing, sign-up, docs, app store,
 * job board; services, portfolio) and its text (free trial, investors; client work, outsourcing).
 */
export function detectProductSignals(pages: readonly SitePage[], host: string, companyName = ''): ProductSignals {
  const site = registrableDomain(host);
  const stems = nameStems(site, companyName);
  const product = new Set<keyof typeof PRODUCT_SIGNS>();
  const agency = new Set<keyof typeof AGENCY_SIGNS>();

  for (const page of pages) {
    for (const link of page.links) {
      if (!URL.canParse(link.url)) continue;
      const url = new URL(link.url);
      const linkHost = url.hostname.toLowerCase();
      const text = link.text.replace(/\s+/g, ' ').trim();
      const path = url.pathname || '/';
      if (isOwnApp(url, stems)) product.add('app');
      if (hostMatches(linkHost, STARTUP_JOB_BOARDS)) product.add('jobBoard');
      if (TRIAL_OR_DEMO.test(text)) product.add('trial');
      if (QUOTE.test(text)) agency.add('quote');
      if (linkHost !== site && !linkHost.endsWith(`.${site}`)) continue;

      const subdomain = linkHost === site ? '' : linkHost.slice(0, -site.length - 1);
      if (PRICING_PATH.test(path) || PRICING_TEXT.test(text)) product.add('pricing');
      if (!PORTAL_LOGIN.test(text) && (APP_SUBDOMAINS.has(subdomain) || SIGNUP_TEXT.test(text) || SIGNUP_PATH.test(path))) {
        product.add('signup');
      }
      if (DOCS_SUBDOMAINS.has(subdomain) || DOCS_PATH.test(path) || DOCS_TEXT.test(text)) product.add('docs');
      if (subdomain === '' || subdomain === 'www') {
        if (SERVICES_PATH.test(path) || SERVICES_TEXT.test(text)) agency.add('services');
        if (PORTFOLIO_PATH.test(path) || PORTFOLIO_TEXT.test(text)) agency.add('portfolio');
      }
    }

    if (!TEXT_PAGES.includes(page.kind)) continue;
    if (PRICE_PER_PERIOD.test(page.text)) product.add('pricing');
    if (TRIAL_OR_DEMO.test(page.text)) product.add('trial');
    if (FUNDING.test(page.text) || INVESTOR_NAMES.test(page.text)) product.add('funding');
    if (QUOTE.test(page.text)) agency.add('quote');
    if (CLIENT_WORK.test(page.text)) agency.add('clients');
    if (OUTSOURCING.test(page.text)) agency.add('outsourcing');
    if (DEV_COMPANY.test(page.text)) agency.add('devCompany');
  }

  /** The labels of the signs found, in the order the config lists them. */
  const labels = <K extends string>(signs: Readonly<Record<K, string>>, found: ReadonlySet<K>) =>
    (Object.keys(signs) as K[]).filter((key) => found.has(key)).map((key) => signs[key]);
  const siteText = pages.flatMap((page) => [page.title, page.text]).join(' ');
  return {
    product: labels(PRODUCT_SIGNS, product),
    agency: labels(AGENCY_SIGNS, agency),
    namesCompany: siteNamesCompany(`${site} ${siteText}`, normalizeCompanyName(companyName)),
  };
}
