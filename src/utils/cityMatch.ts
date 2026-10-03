import { CITY_ALIASES, METRO_AREAS } from '../config/keywords.js';

export interface NamedCity {
  name: string;
}

/** How a term relates to the city: its own name/alias, or a satellite in its metro area. */
export type TermKind = 'name' | 'member';

export interface CityTerm {
  term: string;
  kind: TermKind;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Thāne, Mahārāshtra" -> "Thane, Maharashtra" (some listings romanize with diacritics). */
const foldDiacritics = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '');

/** Lowercase, hyphens and repeated spaces collapsed: "Pimpri-Chinchwad" -> "pimpri chinchwad". */
export const normalizeCityName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, ' ');

const withAliases = (name: string): string[] => [name, ...(CITY_ALIASES[name] ?? [])];

/**
 * Every name a city goes by: its own name and aliases, plus its metro-area members (and their
 * aliases). Members that are themselves saved cities (`excludeMembers`) are left out, since those
 * cities claim their own companies. Longest first.
 */
export function cityTermList(cityName: string, excludeMembers: readonly string[] = []): CityTerm[] {
  const name = normalizeCityName(cityName);
  const own = new Set(withAliases(name));
  const excluded = new Set(excludeMembers.map(normalizeCityName).flatMap(withAliases));
  const members = (METRO_AREAS[name] ?? [])
    .flatMap(withAliases)
    .filter((term) => !own.has(term) && !excluded.has(term));

  const terms: CityTerm[] = [
    ...[...own].map((term) => ({ term, kind: 'name' as const })),
    ...[...new Set(members)].map((term) => ({ term, kind: 'member' as const })),
  ];
  return terms.sort((a, b) => b.term.length - a.term.length);
}

/** All names (own, aliases, metro members), longest first. */
export function cityTerms(cityName: string): string[] {
  return cityTermList(cityName).map((t) => t.term);
}

function termRegex(term: string, flags = 'iu'): RegExp {
  // Whole-word match that also works next to digits/punctuation ("Pune-411001", "PUNE,") and
  // tolerates hyphens between words ("Pimpri-Chinchwad", "Navi - Mumbai").
  const body = term.split(/[\s-]+/).map(escapeRegExp).join('[\\s-]+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags);
}

/** Whether `text` mentions the city (own name, alias or metro member) as a whole word. */
export function textMentionsCity(text: string, cityName: string): boolean {
  const folded = foldDiacritics(text);
  return cityTerms(cityName).some((term) => termRegex(term).test(folded));
}

/**
 * The city mentioned in `text` (registry addresses, GitHub locations). A city's own name beats a
 * metro-member match ("Gandhinagar" goes to Gandhinagar if saved, else to Ahmedabad), then the
 * longest match wins ("Navi Mumbai" over "Mumbai").
 */
export function findCityInText<T extends NamedCity>(rawText: string, cities: readonly T[]): T | null {
  const text = foldDiacritics(rawText);
  const names = cities.map((c) => c.name);
  let best: T | null = null;
  let bestScore = 0;
  for (const city of cities) {
    const others = names.filter((n) => n !== city.name);
    const match = cityTermList(city.name, others).find(({ term }) => termRegex(term).test(text));
    if (!match) continue;
    const score = match.term.length + (match.kind === 'name' ? 1000 : 0);
    if (score > bestScore) {
      best = city;
      bestScore = score;
    }
  }
  return best;
}

// ─── Localities (the city field of a listing's address) ─────────────────────

const LOCALITY_NOISE = [
  'andhra pradesh', 'himachal pradesh', 'madhya pradesh', 'uttar pradesh', 'west bengal', 'tamil nadu',
  'maharashtra', 'karnataka', 'telangana', 'kerala', 'gujarat', 'rajasthan', 'haryana', 'punjab', 'odisha',
  'orissa', 'bihar', 'jharkhand', 'chhattisgarh', 'goa', 'assam', 'uttarakhand', 'sub district', 'subdistrict',
  'district', 'taluka', 'taluk', 'tahsil', 'tehsil', 'mandal', 'division', 'urban', 'rural', 'india', 'east',
  'west', 'north', 'south', 'city',
];
const LOCALITY_NOISE_REGEX = new RegExp(`\\b(?:${LOCALITY_NOISE.map(escapeRegExp).join('|')})\\b`, 'g');

/** "Thane West, Maharashtra 400601" -> ["thane"]; "Mumbai (Bombay)" -> ["mumbai", "bombay"]. */
export function localitySegments(locality: string): string[] {
  return foldDiacritics(locality)
    .toLowerCase()
    .split(/[,;()/|]+/)
    .map((segment) =>
      segment
        .replace(/\d+/g, ' ')
        .replace(/[-–_.]+/g, ' ')
        .replace(LOCALITY_NOISE_REGEX, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

/**
 * Confident "this locality is that city" check: a whole segment equals one of the names, or a
 * multi-word name appears anywhere. Single words must match a full segment, so Bengaluru's
 * "Kalyan Nagar" isn't mistaken for Kalyan.
 */
function localityIs(locality: string, terms: readonly string[]): boolean {
  const segments = new Set(localitySegments(locality));
  const folded = foldDiacritics(locality);
  return terms.some((term) => segments.has(term) || (term.includes(' ') && termRegex(term).test(folded)));
}

/**
 * The saved city a locality confidently names ("Sector 2, Noida" -> Noida), if any. Own names
 * beat metro-area members, then longer names win ("Navi Mumbai" over "Mumbai"). Uses whole
 * segments for single words, so "Kalyan Nagar" names no city.
 */
export function cityNamedByLocality<T extends NamedCity>(locality: string, cities: readonly T[]): T | null {
  const names = cities.map((c) => c.name);
  let best: T | null = null;
  let bestScore = 0;
  for (const city of cities) {
    const others = names.filter((n) => n !== city.name);
    for (const { term, kind } of cityTermList(city.name, others)) {
      if (!localityIs(locality, [term])) continue;
      const score = term.length + (kind === 'name' ? 1000 : 0);
      if (score > bestScore) {
        best = city;
        bestScore = score;
      }
    }
  }
  return best;
}

/** Removes mentions of other cities whose names contain one of this city's ("Navi Mumbai" for Mumbai). */
function maskContainingNames(text: string, ownTerms: readonly string[], otherCityNames: readonly string[]): string {
  const own = new Set(ownTerms);
  const containing = otherCityNames
    .flatMap((name) => withAliases(normalizeCityName(name)))
    .filter((name) => !own.has(name) && ownTerms.some((term) => termRegex(term).test(name)));
  return containing.reduce((masked, name) => masked.replace(termRegex(name, 'giu'), ' '), text);
}

/**
 * Whether a locality names this city: own name, alias or metro member, anywhere in the text,
 * not counting longer names that contain it ("Navi Mumbai" isn't Mumbai).
 * `savedCityNames` are the user's other saved cities, which keep their own satellites.
 */
export function localityMentionsCity(
  locality: string,
  cityName: string,
  otherCityNames: readonly string[],
  savedCityNames: readonly string[] = [],
): boolean {
  const terms = cityTermList(cityName, savedCityNames).map((t) => t.term);
  const masked = maskContainingNames(foldDiacritics(locality), terms, otherCityNames);
  return terms.some((term) => termRegex(term).test(masked));
}

/**
 * Whether a locality is one of `otherCityNames` or a satellite of one ("Ulwe" is Navi Mumbai's),
 * on a confident match, and not this city or its own metro area.
 */
export function localityMentionsOtherCity(
  locality: string,
  cityName: string,
  otherCityNames: readonly string[],
  savedCityNames: readonly string[] = [],
): boolean {
  const own = new Set(cityTermList(cityName, savedCityNames).map((t) => t.term));
  return otherCityNames.some((other) => {
    const terms = cityTerms(other).filter((term) => !own.has(term));
    return terms.length > 0 && localityIs(locality, terms);
  });
}
