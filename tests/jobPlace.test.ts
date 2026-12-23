import { describe, expect, it } from 'vitest';
import { countryCode, homeCountry, jobPlace, mentionsCountry, type Home } from '../src/utils/jobPlace.js';

const india: Home = { country: 'India', cities: [{ name: 'Navi Mumbai' }, { name: 'Bengaluru' }] };
const germany: Home = { country: 'Germany', cities: [{ name: 'Berlin' }] };

describe('jobPlace', () => {
  it('knows your country by name, by code and by city, as job boards write them', () => {
    for (const place of [
      'India', 'Bengaluru, KA, IN / Bengaluru, Karnataka, IN / IN', 'US / IN / SG / Remote', 'India / Remote (US)', 'IN / Remote (IN)',
      'SG / HK / IN / US / Remote (SG; HK; IN; US)', 'South East Asia & India', 'Remote (India)', 'Remote - India', 'Bangalore', 'Pune (Hybrid)', 'Navi-Mumbai',
    ]) expect(jobPlace(place, india), place).toBe('here');
  });

  it('takes jobs open to anyone', () => {
    for (const place of ['Remote (Worldwide)', 'Anywhere', 'Remote, Global', 'Work from anywhere', 'Remote / Worldwide']) expect(jobPlace(place, india), place).toBe('here');
  });

  it('leaves out other countries, even when they say "anywhere"', () => {
    for (const place of ['Remote (US)', 'San Francisco, CA, US / Remote', 'Anywhere in the US', 'London, England, GB', 'Indianapolis, Indiana, US', 'United States']) {
      expect(jobPlace(place, india), place).toBe('elsewhere');
    }
  });

  it('says so when the place isn’t given', () => {
    for (const place of [null, '', 'Remote', 'Hybrid', 'On-site', 'Multiple locations', 'Remote / Remote']) expect(jobPlace(place, india), String(place)).toBe('unknown');
  });

  it('uses the country of your own cities, not a fixed one', () => {
    expect(jobPlace('Berlin, BE, DE', germany)).toBe('here');
    expect(jobPlace('Remote (DE)', germany)).toBe('here');
    expect(jobPlace('Bengaluru, KA, IN', germany)).toBe('elsewhere');
    expect(jobPlace('Pune', germany)).toBe('elsewhere');
    expect(jobPlace('Remote (US)', { country: 'United States', cities: [] })).toBe('here');
    expect(jobPlace('London, UK', { country: 'United Kingdom', cities: [] })).toBe('here');
    expect(jobPlace('Bangalore', { country: null, cities: [] })).toBe('elsewhere');
  });
});

it('finds a country’s code from its name', () => {
  expect(['India', 'Germany', 'United States', 'USA', 'United Kingdom', 'Atlantis'].map(countryCode)).toEqual(['IN', 'DE', 'US', 'US', 'GB', null]);
  expect(mentionsCountry('We hire in india too', 'India')).toBe(true);
  // Words that happen to be a code aren't one.
  expect(mentionsCountry('Work IN a team', 'India')).toBe(false);
});

it('takes the country most of your cities are in', () => {
  expect(homeCountry([{ country: 'India' }, { country: 'Singapore' }, { country: 'India' }, { country: null }])).toBe('India');
  expect(homeCountry([{ country: null }])).toBeNull();
  expect(homeCountry([])).toBeNull();
});
