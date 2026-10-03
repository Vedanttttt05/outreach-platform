import { CITY_ALIASES } from '../config/keywords.js';

export interface NamedCity {
  name: string;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The city name plus known aliases, lowercase, longest first. */
export function cityTerms(cityName: string): string[] {
  const name = cityName.trim().toLowerCase().replace(/[\s-]+/g, ' ');
  return [...new Set([name, ...(CITY_ALIASES[name] ?? [])])].sort((a, b) => b.length - a.length);
}

function termRegex(term: string, flags = 'iu'): RegExp {
  // Whole-word match that also works next to digits/punctuation ("Pune-411001", "PUNE,") and
  // tolerates hyphens between words ("Pimpri-Chinchwad", "Navi - Mumbai").
  const body = term.split(/[\s-]+/).map(escapeRegExp).join('[\\s-]+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags);
}

/** Length of the longest city term found in `text`, or 0 if the city isn't mentioned. */
function longestMatch(text: string, cityName: string): number {
  return cityTerms(cityName).find((term) => termRegex(term).test(text))?.length ?? 0;
}

/** Whether `text` mentions the city (or one of its aliases) as a whole word. */
export function textMentionsCity(text: string, cityName: string): boolean {
  return longestMatch(text, cityName) > 0;
}

/**
 * The city mentioned in `text`, preferring the most specific (longest) match so an address in
 * "Navi Mumbai" goes to Navi Mumbai even when Mumbai is also a saved city.
 */
export function findCityInText<T extends NamedCity>(text: string, cities: readonly T[]): T | null {
  let best: T | null = null;
  let bestLength = 0;
  for (const city of cities) {
    const length = longestMatch(text, city.name);
    if (length > bestLength) {
      best = city;
      bestLength = length;
    }
  }
  return best;
}

/** Removes mentions of other cities whose names contain this city's name ("Navi Mumbai" for Mumbai). */
function maskContainingNames(text: string, cityName: string, otherCityNames: readonly string[]): string {
  const own = new Set(cityTerms(cityName));
  const containing = otherCityNames
    .flatMap(cityTerms)
    .filter((name) => !own.has(name) && [...own].some((term) => termRegex(term).test(name)));
  return containing.reduce((masked, name) => masked.replace(termRegex(name, 'giu'), ' '), text);
}

/** Whether a locality/address names this city, not counting longer names that contain it. */
export function localityMentionsCity(locality: string, cityName: string, otherCityNames: readonly string[]): boolean {
  return textMentionsCity(maskContainingNames(locality, cityName, otherCityNames), cityName);
}

/** Whether a locality/address names one of `otherCityNames` (and not this city). */
export function localityMentionsOtherCity(locality: string, cityName: string, otherCityNames: readonly string[]): boolean {
  const own = new Set(cityTerms(cityName));
  return otherCityNames.some((other) => !own.has(cityTerms(other)[0]!) && textMentionsCity(locality, other));
}
