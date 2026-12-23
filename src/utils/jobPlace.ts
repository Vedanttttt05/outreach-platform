import { KNOWN_CITY_NAMES } from '../config/keywords.js';
import { textMentionsCity, type NamedCity } from './cityMatch.js';

// Whether a job is somewhere you'd apply: in your country (your cities' country, whichever that is) or open
// to anyone. Job posts write places in many ways: "Bengaluru, KA, IN", "Remote (India)", "US / IN / Remote".

export interface Home {
  /** Your country, as your cities have it ("India"); null when they have none. */
  country: string | null;
  cities: readonly NamedCity[];
}

export type JobPlace = 'here' | 'elsewhere' | 'unknown';

/** Other names job posts use. */
const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  US: ['usa', 'u.s.', 'united states of america'],
  GB: ['uk', 'u.k.', 'great britain', 'england', 'scotland', 'wales'],
  AE: ['uae', 'dubai', 'abu dhabi'],
  NL: ['holland', 'the netherlands'],
};

const codes = new Map<string, string | null>();

/** "India" -> "IN": the two-letter code whose English name is this country's. */
export function countryCode(name: string): string | null {
  const key = name.trim().toLowerCase();
  if (!codes.has(key)) {
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    // Retired codes have a country's name too (DD was East Germany): only the current one counts.
    const current = (code: string) => Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`;
    const code = letters
      .flatMap((a) => letters.map((b) => a + b))
      .find((c) => (names.of(c)?.toLowerCase() === key || OTHER_NAMES[c]?.includes(key)) && current(c));
    codes.set(key, code ?? null);
  }
  return codes.get(key)!;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether the text names the country: by name, or by its code where a list of places has one ("Pune, IN / Remote"). */
export function mentionsCountry(text: string, country: string): boolean {
  const code = countryCode(country);
  const names = [country, ...(code ? (OTHER_NAMES[code] ?? []) : [])];
  if (names.some((name) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'iu').test(text))) return true;
  return code !== null && placesIn(text).some((place) => place.split(',').at(-1)!.trim() === code);
}

/** "US / IN / Remote (SG; HK)" -> ["US", "IN", "Remote", "SG", "HK"]. */
const placesIn = (text: string) => text.split(/[/;|()]|\s[-–—]\s/).map((place) => place.trim()).filter(Boolean);

const WORLDWIDE = /\b(?:world[\s-]?wide|anywhere|global(?:ly)?|any (?:location|country|time ?zone))\b/gi;
/** How a job is done and small words, not a place. */
const NOT_A_PLACE = /\b(?:remote(?:ly)?|fully|first|only|friendly|ok|distributed|async|hybrid|on-?site|in[\s-]office|work from home|wfh|flexible|multiple|various|locations?|office|full[\s-]?time|part[\s-]?time|in|the|or|and|from|work|world)\b/gi;

/** Says it's open to anyone, wherever they are ("Remote (Worldwide)"), and not "Anywhere in the US". */
export function isWorldwide(place: string): boolean {
  const without = place.replace(WORLDWIDE, ' ');
  return without !== place && without.replace(NOT_A_PLACE, ' ').replace(/[^\p{L}]+/gu, '') === '';
}

/** Where a job's location is, seen from your home. */
export function jobPlace(location: string | null | undefined, { country, cities }: Home): JobPlace {
  const text = location?.trim() ?? '';
  if (country && mentionsCountry(text, country)) return 'here';
  // Listings often leave the country out: "Bangalore", "Pune (Hybrid)". The known cities are India's.
  const known = country && countryCode(country) === 'IN' ? KNOWN_CITY_NAMES : [];
  if ([...cities.map((city) => city.name), ...known].some((name) => textMentionsCity(text, name))) return 'here';
  if (placesIn(text).some(isWorldwide) || isWorldwide(text)) return 'here';
  return text.replace(NOT_A_PLACE, ' ').replace(/[^\p{L}]+/gu, '') === '' ? 'unknown' : 'elsewhere';
}

/** What companies outside your cities have for a city: "Remote (India)". */
export const remoteIn = (country: string | null) => (country ? `Remote (${country})` : 'Remote');

/** The country most of these cities are in. */
export function homeCountry(cities: ReadonlyArray<{ country: string | null }>): string | null {
  const counts = new Map<string, number>();
  for (const { country } of cities) if (country) counts.set(country, (counts.get(country) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
