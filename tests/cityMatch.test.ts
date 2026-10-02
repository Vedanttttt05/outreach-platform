import { describe, expect, it } from 'vitest';
import { cityTerms, findCityInText, textMentionsCity } from '../src/utils/cityMatch.js';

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
});

describe('textMentionsCity', () => {
  it('handles multi-word names and extra whitespace', () => {
    expect(textMentionsCity('Navi   Mumbai, India', 'Navi Mumbai')).toBe(true);
    expect(textMentionsCity('Mumbai, India', 'Navi Mumbai')).toBe(false);
  });

  it('lists aliases longest first', () => {
    expect(cityTerms('Pune')).toEqual(['poona', 'pune']);
  });
});
