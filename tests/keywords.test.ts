import { describe, expect, it } from 'vitest';
import { matchesCompanyNameKeywords, NON_COMPANY_NAME_REGEX } from '../src/config/keywords.js';

describe('matchesCompanyNameKeywords', () => {
  it.each([
    'Acme Infotech',
    'Shreeinfotech',
    'Beelogical Software Solutions',
    'Acme IT Services LLP',
    'Acme Technologies Pvt. Ltd.',
    // Registry style: "PRIVATE LIMITED" is checked as "pvt ltd" so "technologies pvt" matches.
    'ACME TECHNOLOGIES PRIVATE LIMITED',
    'Nimbus Systems Private Limited',
  ])('matches %s', (name) => {
    expect(matchesCompanyNameKeywords(name)).toBe(true);
  });

  it.each(['Acme Technologies', 'Tata Motors', 'Sunrise Bakery', 'Acme Digital Marketing'])(
    'does not match %s',
    (name) => {
      expect(matchesCompanyNameKeywords(name)).toBe(false);
    },
  );
});

describe('NON_COMPANY_NAME_REGEX', () => {
  it.each(['Rajiv Gandhi Infotech Park', 'Symbiosis Infotech campus swimming pool', 'IT Park Gate No. 2', 'airtel store'])(
    'flags %s',
    (name) => {
      expect(NON_COMPANY_NAME_REGEX.test(name)).toBe(true);
    },
  );

  it.each(['Pesh Infotech', 'Datastore Technologies', 'Parkside Software Solutions'])('keeps %s', (name) => {
    expect(NON_COMPANY_NAME_REGEX.test(name)).toBe(false);
  });
});
