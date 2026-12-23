import { describe, expect, it } from 'vitest';
import { isExcludedCompanyName } from '../src/config/keywords.js';
import { isNonCompanyName, matchesCompanyName } from '../src/services/activeProfile.js';

describe('matchesCompanyName', () => {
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
    expect(matchesCompanyName(name)).toBe(true);
  });

  it.each(['Acme Technologies', 'Tata Motors', 'Sunrise Bakery', 'Acme Digital Marketing'])(
    'does not match %s',
    (name) => {
      expect(matchesCompanyName(name)).toBe(false);
    },
  );
});

describe('isNonCompanyName', () => {
  it.each([
    'Rajiv Gandhi Infotech Park',
    'Symbiosis Infotech campus swimming pool',
    'IT Park Gate No. 2',
    'airtel store',
    'A Wing, Technocity',
    'B-Wing Cyber City',
    'Technocity',
    'Twin Towers',
    'Turbhe MTNL Telephone Exchange',
    'Rank Business Institute',
    'Codekul.com-Java|Android Classes & Jobs Pune',
  ])('flags %s', (name) => {
    expect(isNonCompanyName(name)).toBe(true);
  });

  it.each([
    'Pesh Infotech',
    'Datastore Technologies',
    'Parkside Software Solutions',
    'Swing Infotech',
    'Remiges Technologies Private Limited',
    'Commtel Networks',
  ])('keeps %s', (name) => {
    expect(isNonCompanyName(name)).toBe(false);
  });
});

describe('isExcludedCompanyName', () => {
  it.each(['ibm', 'ibm india', 'cognizant', 'lti mindtree', 'l and t finance mahape', 'tata consultancy servives'])(
    'excludes %s',
    (name) => {
      expect(isExcludedCompanyName(name)).toBe(true);
    },
  );

  it.each(['ibmx solutions', 'shree amazon infotech', 'grexa ai', 'atoss infotech'])('keeps %s', (name) => {
    expect(isExcludedCompanyName(name)).toBe(false);
  });
});
