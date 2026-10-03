import { describe, expect, it } from 'vitest';
import {
  cityTerms,
  findCityInText,
  localityMentionsCity,
  localityMentionsOtherCity,
  localitySegments,
  textMentionsCity,
} from '../src/utils/cityMatch.js';

const cities = [
  { id: 1, name: 'Mumbai' },
  { id: 2, name: 'Navi Mumbai' },
  { id: 3, name: 'Pune' },
  { id: 4, name: 'Bengaluru' },
];

describe('findCityInText', () => {
  it('prefers the most specific city', () => {
    expect(findCityInText('Plot 12, Sector 30A, Vashi, NAVI MUMBAI, Maharashtra 400703', cities)?.id).toBe(2);
    expect(findCityInText('Andheri East, Mumbai 400069', cities)?.id).toBe(1);
  });

  it('matches whole words next to punctuation and digits', () => {
    expect(findCityInText('Hinjewadi Phase 1,PUNE-411057', cities)?.id).toBe(3);
    expect(findCityInText('Punekar Lane, Nashik', cities)).toBeNull();
  });

  it('understands old city names', () => {
    expect(findCityInText('Koramangala, BANGALORE 560034', cities)?.id).toBe(4);
  });

  it('assigns satellites to their metro city, unless the satellite is saved itself', () => {
    expect(findCityInText('Plot 12, MIDC, Pimpri-Chinchwad 411018', cities)?.id).toBe(3);
    const withPcmc = [...cities, { id: 5, name: 'Pimpri-Chinchwad' }];
    expect(findCityInText('Plot 12, MIDC, Pimpri-Chinchwad 411018', withPcmc)?.id).toBe(5);
  });
});

describe('locality matching', () => {
  const known = ['mumbai', 'navi mumbai', 'thane', 'kalyan dombivli', 'pune', 'pimpri chinchwad', 'delhi', 'hyderabad', 'secunderabad'];

  it('does not count "Navi Mumbai" as Mumbai', () => {
    expect(localityMentionsCity('Vashi, Navi Mumbai', 'Mumbai', known)).toBe(false);
    expect(localityMentionsCity('Mumbai (Bombay)', 'Mumbai', known)).toBe(true);
  });

  it('understands spacing, hyphen, alias and misspelling variants', () => {
    expect(localityMentionsCity('Navi - Mumbai', 'Navi Mumbai', known)).toBe(true);
    expect(localityMentionsCity('Turbhe, New Mumbai', 'Navi Mumbai', known)).toBe(true);
    expect(localityMentionsCity('New Delhi', 'Delhi', known)).toBe(true);
    expect(localityMentionsCity('Banglore', 'Bengaluru', known)).toBe(true);
  });

  it('counts metro-area satellites as part of the city', () => {
    expect(localityMentionsCity('Pimpri-Chinchwad', 'Pune', known)).toBe(true);
    expect(localityMentionsCity('Secunderabad', 'Hyderabad', known)).toBe(true);
    expect(localityMentionsOtherCity('Pimpri-Chinchwad', 'Pune', known)).toBe(false);
  });

  it('lets a saved satellite city keep its own companies', () => {
    const saved = ['Pimpri-Chinchwad'];
    expect(localityMentionsCity('Pimpri-Chinchwad', 'Pune', known, saved)).toBe(false);
    expect(localityMentionsOtherCity('Pimpri-Chinchwad', 'Pune', known, saved)).toBe(true);
  });

  it('only treats a locality as another city on a confident match', () => {
    expect(localityMentionsOtherCity('Thane West, Maharashtra 400601', 'Navi Mumbai', known)).toBe(true);
    expect(localityMentionsOtherCity('Kalyan', 'Mumbai', known)).toBe(true);
    expect(localityMentionsOtherCity('Kalyan Nagar', 'Bengaluru', known)).toBe(false);
    expect(localityMentionsOtherCity('Hinjawadi', 'Pune', known)).toBe(false);
  });

  it('ignores diacritics in romanized names', () => {
    expect(localityMentionsOtherCity('Thāne', 'Mumbai', known)).toBe(true);
    expect(localityMentionsCity('Puṇe, Mahārāshtra', 'Pune', known)).toBe(true);
    expect(localitySegments('Thāne 400706, Mahārāshtra')).toEqual(['thane']);
  });

  it('splits localities into clean segments', () => {
    expect(localitySegments('Thane West, Maharashtra 400601')).toEqual(['thane']);
    expect(localitySegments('Mumbai (Bombay)')).toEqual(['mumbai', 'bombay']);
    expect(localitySegments('Anekal Sub-District')).toEqual(['anekal']);
  });
});

describe('textMentionsCity', () => {
  it('handles multi-word names and extra whitespace', () => {
    expect(textMentionsCity('Navi   Mumbai, India', 'Navi Mumbai')).toBe(true);
    expect(textMentionsCity('Mumbai, India', 'Navi Mumbai')).toBe(false);
  });

  it('includes metro-area members', () => {
    expect(textMentionsCity('Wakad, Pimpri-Chinchwad 411057', 'Pune')).toBe(true);
    expect(cityTerms('Pune')).toEqual(expect.arrayContaining(['pune', 'poona', 'pimpri chinchwad', 'hinjawadi']));
  });
});
