import { describe, expect, it } from 'vitest';
import { buildMergePatch, prepareCompany } from '../src/services/companies.js';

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

  it('returns an empty patch when nothing is new', () => {
    const same = prepareCompany({ name: 'Acme', source: 'OVERPASS', website: 'https://acme.in' })!;
    expect(buildMergePatch(existing, same, 3)).toEqual({});
  });
});
