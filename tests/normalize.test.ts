import { describe, expect, it } from 'vitest';
import {
  cleanCompanyName,
  cleanPhones,
  githubOrgFromUrl,
  normalizeCompanyName,
  normalizeEmail,
  normalizeWebsite,
  parseEmailList,
  shortCompanyName,
} from '../src/utils/normalize.js';

describe('normalizeCompanyName', () => {
  it.each([
    ['Acme Infotech Pvt. Ltd.', 'acme infotech'],
    ['ACME INFOTECH PRIVATE LIMITED', 'acme infotech'],
    ['Acme Infotech (OPC) Private Limited', 'acme infotech'],
    ['Acme Infotech Pvt.Ltd', 'acme infotech'],
    ['Acme  Web-Solutions LLP', 'acme web solutions'],
    ['A&B Tech Solutions Pvt Ltd', 'a and b tech solutions'],
    ['Café Software Solutions', 'cafe software solutions'],
    ['Acme Infotech India Limited', 'acme infotech india'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeCompanyName(input)).toBe(expected);
  });

  it('maps differently formatted names of one company to the same key', () => {
    const variants = ['Nityaa Technosys Pvt Ltd', 'NITYAA TECHNOSYS PRIVATE LIMITED', 'Nityaa Technosys'];
    expect(new Set(variants.map(normalizeCompanyName)).size).toBe(1);
  });
});

describe('cleanCompanyName', () => {
  it('title-cases all-caps registry names but keeps acronyms', () => {
    expect(cleanCompanyName('ACME IT SOLUTIONS PRIVATE LIMITED')).toBe('Acme IT Solutions Private Limited');
  });

  it('leaves mixed-case names as written', () => {
    expect(cleanCompanyName('  Webonise lab pvt. ltd. ')).toBe('Webonise lab pvt. ltd.');
  });

  it('collapses whitespace and trims stray separators', () => {
    expect(cleanCompanyName('Infinity  company Chinchwad, ')).toBe('Infinity company Chinchwad');
  });

  it('drops listing taglines after " | "', () => {
    expect(cleanCompanyName('Exponentia.ai | Transformative AI-Tech company')).toBe('Exponentia.ai');
    expect(cleanCompanyName('Java|Android Classes')).toBe('Java|Android Classes');
  });
});

describe('shortCompanyName', () => {
  it('keeps the & Co of a firm and drops what kind of firm it is', () => {
    expect(shortCompanyName('SAN & Co.')).toBe('SAN & Co');
    expect(shortCompanyName('DAPNS and Co.')).toBe('DAPNS and Co');
    expect(shortCompanyName('Rao & Shah LLP Chartered Accountants')).toBe('Rao & Shah');
    expect(shortCompanyName('Chartered Accountants')).toBe('Chartered Accountants');
  });

  it.each([
    ['Mauli Infotech - A software Company', 'Mauli Infotech'],
    ['Grras Solutions Pvt. Ltd.', 'Grras Solutions'],
    ['Bluebenz Digitizations Private Limited', 'Bluebenz Digitizations'],
    ['Intermind Digital Solutions LLP - Digital Marketing Agency', 'Intermind Digital Solutions'],
    ['CloudPrism- Salesforce Consultant & Salesforce Implementation Partner', 'CloudPrism'],
    ['Whiz IT Services- IT Consulting', 'Whiz IT Services'],
    ['Bharat-Software', 'Bharat-Software'],
    ['Acme Technologies (OPC) Private Limited', 'Acme Technologies'],
    ['ABC Co. Ltd.', 'ABC'],
    ['COPA-DATA India', 'COPA-DATA India'],
    ['Thob.studio', 'Thob.studio'],
    ['Marco Systems', 'Marco Systems'],
    ['LLP', 'LLP'],
  ])('%s -> %s', (raw, expected) => {
    expect(shortCompanyName(raw)).toBe(expected);
  });
});

describe('normalizeWebsite', () => {
  it.each([
    ['https://www.Acme.com/about-us?utm_source=x', 'https://www.acme.com', 'acme.com'],
    ['acme.co.in', 'https://acme.co.in', 'acme.co.in'],
    ['htttps://apparchetllc.com', 'https://apparchetllc.com', 'apparchetllc.com'],
    ['http//acme.io/', 'http://acme.io', 'acme.io'],
    ['http://acme.com; https://other.com', 'http://acme.com', 'acme.com'],
    ['www2.acme.tech', 'https://www2.acme.tech', 'acme.tech'],
  ])('%s -> %s (%s)', (raw, url, domain) => {
    expect(normalizeWebsite(raw)).toEqual({ url, domain });
  });

  it('keeps shared-host sites by path, without claiming the host as a domain', () => {
    expect(normalizeWebsite('https://sites.google.com/view/acme-tech/')).toEqual({
      url: 'https://sites.google.com/view/acme-tech',
      domain: null,
    });
  });

  it.each([
    'https://www.facebook.com/acmeinfotech',
    'linkedin.com/company/acme',
    'https://m.facebook.com/acme',
    'https://sites.google.com/',
    'https://www.justdial.com/Pune/Acme-Infotech',
    'not a url',
    'http://192.168.0.1',
    '',
    null,
  ])('rejects %s', (raw) => {
    expect(normalizeWebsite(raw)).toBeNull();
  });
});

describe('githubOrgFromUrl', () => {
  it('extracts the org from GitHub URLs only', () => {
    expect(githubOrgFromUrl('https://github.com/acme-labs')).toBe('acme-labs');
    expect(githubOrgFromUrl('https://github.com/acme-labs/website')).toBe('acme-labs');
    expect(githubOrgFromUrl('https://acme.com/github.com/x')).toBeNull();
  });
});

describe('emails and phones', () => {
  it('normalizes emails and rejects junk', () => {
    expect(normalizeEmail(' mailto:Info@Acme.COM?subject=Hi ')).toBe('info@acme.com');
    expect(normalizeEmail('<careers@acme.co.in>.')).toBe('careers@acme.co.in');
    expect(normalizeEmail('logo@2x.png')).toBeNull();
    expect(normalizeEmail('not-an-email')).toBeNull();
  });

  it('splits multi-value fields and de-duplicates', () => {
    expect(parseEmailList('info@acme.com; HR@acme.com', 'info@acme.com', undefined)).toEqual([
      'info@acme.com',
      'hr@acme.com',
    ]);
  });

  it('joins phone numbers and drops fragments and duplicates', () => {
    expect(cleanPhones('+91 20 6626 0100;+91 20 66260100', ' 123 ', '8087569759')).toBe('+91 20 6626 0100; 8087569759');
    expect(cleanPhones(undefined, '')).toBeNull();
  });
});
