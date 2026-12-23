import type { CheerioAPI } from 'cheerio';
import { stripHonorifics } from '../utils/normalize.js';
import { looksLikePersonName, MAX_CARD_TEXT, NAME_ELEMENTS, rolePriority, rolesIn, type LinkedinPerson } from './linkedin.js';
import type { AddressFinder, MailboxCheck } from './mailboxCheck.js';

// The people a company names (founders, tech leads, HR), and the address each of them most likely has.
//
// Most company sites publish only a shared inbox (info@, support@) but do say who runs the place: on a
// team page, in a LinkedIn link, in the page's structured data, or on its Y Combinator page. A small
// company's addresses follow one of a handful of shapes (rahul@, rahul.sharma@, rsharma@...), so each shape
// is tried against the company's mail server (services/mailboxCheck.ts) and only an address the server
// confirms is kept. Nothing is guessed blind.

/** Where a name comes from: the site's text, a LinkedIn link on it, its YC page, its structured data. */
const PERSON_SOURCES = ['site', 'linkedin', 'yc', 'data'] as const;

export interface Person {
  name: string;
  /** "Co-founder, CTO", "HR"... when known. */
  role: string | null;
  source: (typeof PERSON_SOURCES)[number];
  url: string | null;
}

const MAX_PEOPLE = 12;
/** People per company whose address is looked for: one conversation is had with one company at a time. */
const MAX_PEOPLE_TO_FIND = 2;

export function parseStoredCompanyPeople(value: unknown): Person[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Partial<Record<keyof Person, unknown>> | null) => {
    if (typeof item !== 'object' || item === null || typeof item.name !== 'string' || !item.name.trim()) return [];
    return [
      {
        name: item.name.trim(),
        role: typeof item.role === 'string' ? item.role : null,
        source: PERSON_SOURCES.find((source) => source === item.source) ?? 'site',
        url: typeof item.url === 'string' ? item.url : null,
      },
    ];
  });
}

export const fromLinkedin = (people: readonly LinkedinPerson[]): Person[] =>
  people.flatMap((p) => (p.name ? [{ name: p.name, role: p.role, source: 'linkedin' as const, url: p.url }] : []));

// ─── Names on a page ────────────────────────────────────────────────────────

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Team cards: a name in a heading or bold, with a role right next to it ("Rahul Sharma · Co-founder & CTO").
 * A name without a role is left out: headings that merely look like names are common.
 */
export function peopleInCards($: CheerioAPI, companyName = ''): Person[] {
  const found = new Map<string, Person>();
  for (const element of $(NAME_ELEMENTS).toArray()) {
    if (found.size >= MAX_PEOPLE) break;
    const name = clean($(element).text());
    if (found.has(name) || !looksLikePersonName(name, companyName)) continue;
    let role: string | null = null;
    let node = $(element).parent();
    for (let depth = 0; depth < 4 && !role && node.length > 0 && !node.is('body, html'); depth++, node = node.parent()) {
      const text = clean(node.text());
      if (text.length > MAX_CARD_TEXT) break;
      // Somebody else's name in it: past the card, and their role isn't this person's.
      const names = node.find(NAME_ELEMENTS).toArray().map((el) => clean($(el).text()));
      if (new Set(names.filter((n) => looksLikePersonName(n, companyName))).size > 1) break;
      role = rolesIn(text.replace(name, ' '));
    }
    if (role) found.set(name, { name: stripHonorifics(name), role, source: 'site', url: null });
  }
  return [...found.values()];
}

/** schema.org keys whose value is a person of the organisation, and the role that key implies. */
const LD_PERSON_KEYS: Readonly<Record<string, string | null>> = {
  founder: 'Founder',
  founders: 'Founder',
  employee: null,
  employees: null,
  member: null,
};

/** Founders and employees a page lists in its structured data (schema.org Organization). */
export function peopleInJsonLd(scripts: readonly string[], companyName = ''): Person[] {
  const found = new Map<string, Person>();

  const addPerson = (value: unknown, implied: string | null): void => {
    if (Array.isArray(value)) {
      for (const item of value) addPerson(item, implied);
      return;
    }
    const { name, jobTitle } = (typeof value === 'string' ? { name: value } : (value ?? {})) as { name?: unknown; jobTitle?: unknown };
    if (typeof name !== 'string' || !looksLikePersonName(clean(name), companyName) || found.has(clean(name))) return;
    const role = (typeof jobTitle === 'string' ? rolesIn(jobTitle) : null) ?? implied;
    found.set(clean(name), { name: stripHonorifics(clean(name)), role, source: 'data', url: null });
  };

  const walk = (node: unknown, depth = 0): void => {
    if (depth > 6 || typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (Object.hasOwn(LD_PERSON_KEYS, key)) addPerson(value, LD_PERSON_KEYS[key]!);
      else walk(value, depth + 1);
    }
  };

  for (const script of scripts) {
    try {
      walk(JSON.parse(script));
    } catch {
      // Malformed structured data: skip.
    }
  }
  return [...found.values()].slice(0, MAX_PEOPLE);
}

const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}]/gu, '');

/** One entry per person, founders and tech leads first. A later mention fills in a missing role or link. */
export function mergePeople(...groups: ReadonlyArray<readonly Person[]>): Person[] {
  const merged = new Map<string, Person>();
  for (const person of groups.flat()) {
    const key = nameKey(person.name);
    if (!key) continue;
    const known = merged.get(key);
    merged.set(key, known ? { ...known, role: known.role ?? person.role, url: known.url ?? person.url } : person);
  }
  return [...merged.values()].sort((a, b) => rolePriority(a.role) - rolePriority(b.role)).slice(0, MAX_PEOPLE);
}

// ─── A person's likely addresses ────────────────────────────────────────────

/**
 * "Dr. Rahul K. Sharma" -> rahul, sharma; a single name -> rahul, null. Null when the name has no usable
 * first name (initials only, or not in Latin letters).
 */
export function nameParts(name: string): { first: string; last: string | null } | null {
  const plain = stripHonorifics(name).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').toLowerCase();
  const tokens = plain.split(/[^a-z]+/).filter(Boolean);
  const [first] = tokens;
  if (!first || first.length < 3) return null;
  const last = tokens.length > 1 && tokens.at(-1)!.length >= 2 ? tokens.at(-1)! : null;
  return { first, last };
}

/** The shapes small companies use, most common first. */
const PATTERNS = {
  first: (first: string) => first,
  'first.last': (first: string, last: string) => `${first}.${last}`,
  firstlast: (first: string, last: string) => `${first}${last}`,
  flast: (first: string, last: string) => `${first[0]}${last}`,
  firstl: (first: string, last: string) => `${first}${last[0]}`,
  first_last: (first: string, last: string) => `${first}_${last}`,
};
export type AddressShape = keyof typeof PATTERNS;
const SHAPES = Object.keys(PATTERNS) as AddressShape[];
/** Shapes tried per person (each is one question to the company's mail server). */
const MAX_SHAPES = 5;

/** The shapes this name can take, with the local part each gives. */
function shapesOf(name: string): Array<[AddressShape, string]> {
  const parts = nameParts(name);
  if (!parts) return [];
  return SHAPES.filter((shape) => parts.last || shape === 'first').map((shape) => [shape, PATTERNS[shape](parts.first, parts.last ?? '')]);
}

/** The local parts to try for this person, the company's known shape first. */
export function localParts(name: string, preferred: AddressShape | null = null): string[] {
  const shapes = shapesOf(name).sort(([a], [b]) => Number(a !== preferred) - Number(b !== preferred));
  return [...new Set(shapes.map(([, local]) => local))].slice(0, MAX_SHAPES);
}

/** Which shape an existing address of this person has ("first.last" for rahul.sharma@), if any. */
export const shapeOf = (local: string, name: string): AddressShape | null => shapesOf(name).find(([, made]) => made === local)?.[0] ?? null;

/** An address already found, with the name it belongs to when known. */
export interface KnownAddress {
  email: string;
  name: string | null;
}

const localOf = (email: string) => email.slice(0, email.indexOf('@'));

/** The shape the company's own published addresses follow. */
export function learnedShape(known: readonly KnownAddress[]): AddressShape | null {
  const counts = new Map<AddressShape, number>();
  for (const { email, name } of known) {
    const shape = name ? shapeOf(localOf(email), name) : null;
    if (shape) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}

/** The named person an address belongs to: "nidhisingh@" is Nidhi Singh's when the site names her. */
export const personFor = (local: string, people: readonly Person[]): Person | null =>
  people.find((person) => shapeOf(local, person.name) !== null) ?? null;

export interface FoundContact {
  email: string;
  person: Person;
  check: MailboxCheck;
}

/**
 * Addresses of the company's most relevant people, confirmed by its mail server. The people of the `known`
 * addresses are skipped, and their shape is tried first. Only an address the server confirms is kept: a
 * server that accepts every address confirms nothing, and Google Workspace answers "OK" for any address on
 * many domains and then bounces the email (3 of the first 10 such guesses bounced).
 */
export async function findPersonContacts(
  people: readonly Person[],
  domain: string,
  known: readonly KnownAddress[],
  checker: AddressFinder,
): Promise<FoundContact[]> {
  const own = known.filter(({ email }) => email.endsWith(`@${domain}`));
  const knownLocals = new Set(own.map(({ email }) => localOf(email)));
  const shape = learnedShape(own);
  const wanted = people
    .map((person) => ({ person, locals: localParts(person.name, shape) }))
    .filter(({ locals }) => locals.length > 0 && !locals.some((local) => knownLocals.has(local)))
    .slice(0, MAX_PEOPLE_TO_FIND);
  if (wanted.length === 0) return [];
  const answers = await checker.firstAccepted(domain, wanted.map(({ locals }) => locals.map((local) => `${local}@${domain}`)));
  return wanted.flatMap(({ person }, i) => {
    const answer = answers[i];
    return answer?.check.status === 'valid' ? [{ email: answer.email, person, check: answer.check }] : [];
  });
}
