import { BETWEEN, CLOSED, DECIDED, ENDS, JOURNEY_ENDED, ONLY_FOR_NOW, ONLY_SUPPOSED, OWN_NOUNS, THE_END_OF, THE_NOUNS, TO_END, UNTIL } from '../config/closed.js';
import { BUSINESS_WORDS_REGEX } from '../config/keywords.js';
import { prisma, type Company, type Prisma } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { shortCompanyName } from '../utils/normalize.js';

// A company whose own website says that it has shut down gets no email at all, in every field: no first email, also not to
// a company you added or an address you typed in, and no follow-up. You can say that it's still open.

/** Its website says that it has shut down, and you didn't say otherwise. */
export const hasShutDown = (company: Partial<Pick<Company, 'closedNotice' | 'openByYouAt'>> | null): boolean => Boolean(company?.closedNotice && !company.openByYouAt);

/** hasShutDown for companies in the database. */
export const SHUT_DOWN = { closedNotice: { not: null }, openByYouAt: null } satisfies Prisma.CompanyWhereInput;
/** The contacts at all other companies, and those without one. */
export const NOT_SHUT_DOWN = { NOT: { company: SHUT_DOWN } } satisfies Prisma.LeadWhereInput;

/** Your word that it's still open, which counts more than its website. False takes it back. */
export async function sayStillOpen(companyId: number, open: boolean): Promise<void> {
  const { count } = await prisma.company.updateMany({ where: { id: companyId }, data: { openByYouAt: open ? new Date() : null } });
  if (count === 0) throw new UserError(`Company #${companyId} not found`);
}

/** What changes when its website was read again. Your answer was about what it said before. */
export const closedColumns = (company: Pick<Company, 'closedNotice'>, notice: string | null): { closedNotice?: string | null; openByYouAt?: null } =>
  notice === company.closedNotice ? {} : { closedNotice: notice, openByYouAt: null };

const VERBS = [ENDS, CLOSED, TO_END, JOURNEY_ENDED, THE_END_OF];
/** The same for Postgres, which finds the few websites worth a closer look. */
const VERBS_SQL = VERBS.map((verb) => verb.source.replaceAll('\\b', '\\y')).join('|');

/**
 * Reads what is stored of each homepage with today's rules (not the description: that may be somebody else's words).
 * Returns how many of them say that they have shut down.
 */
export async function recheckClosed(cityId?: number): Promise<number> {
  const sites = await prisma.$queryRaw<Array<Pick<Company, 'id' | 'name' | 'domain' | 'homepageText' | 'closedNotice'>>>`
    SELECT "id", "name", "domain", "homepageText", "closedNotice" FROM "Company"
    WHERE "enrichedAt" IS NOT NULL AND (${cityId ?? null}::int IS NULL OR "cityId" = ${cityId ?? null}::int)
      AND ("closedNotice" IS NOT NULL OR "homepageText" ~* ${VERBS_SQL})`;
  let closed = 0;
  for (const site of sites) {
    // Read in the title, or further down than what is stored: it stays until the website itself is read again.
    const elsewhere = site.closedNotice !== null && !site.homepageText?.replace(/\s+/g, ' ').includes(site.closedNotice.replace(/…$/, ''));
    const notice = elsewhere ? site.closedNotice : closedNotice({ ...site, texts: [site.homepageText] });
    if (notice !== null) closed++;
    if (notice !== site.closedNotice) await prisma.company.update({ where: { id: site.id }, data: closedColumns(site, notice) });
  }
  return closed;
}

// ─── What a website says ────────────────────────────────────────────────────

/** What a site says about its own company, as far as it was read. */
export interface SiteWords {
  name: string;
  domain?: string | null;
  /** The homepage's title, description and text. */
  texts: ReadonlyArray<string | null | undefined>;
}

/** A notice is at the top of the homepage. Further down it's about others: customers, news, questions. */
const READ_CHARS = 5_000;
const MAX_NOTICE_CHARS = 160;
/** How far before the verb its sentence is looked at. */
const BEFORE_CHARS = 130;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How a site may write its company's name: "Acme Labs", "Acme" (what every company calls itself left out), and its domain ("acme.com"). */
function namePattern({ name, domain }: SiteWords): string | null {
  const words = shortCompanyName(name).match(/[\p{L}\p{N}]+/gu) ?? [];
  const trade = words.findIndex((word, i) => i > 0 && (BUSINESS_WORDS_REGEX.test(word) || /^(?:apps?|labs?|ai|india|inc)$/i.test(word)));
  const host = domain?.replace(/^www\./, '') ?? '';
  const names = [words, trade > 0 ? words.slice(0, trade) : [], [host.split('.')[0]!], host.split('.')];
  const patterns = names.filter((parts) => parts.join('').length >= 3).map((parts) => parts.map(escapeRegex).join('[\\s.\\-]*'));
  return patterns.length > 0 ? [...new Set(patterns)].sort((a, b) => b.length - a.length).join('|') : null;
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december';
const DATE = `(?:the )?(?:end of|early|late|mid|spring|summer|autumn|winter|\\d{1,2}(?:st|nd|rd|th)?\\b|(?:19|20)\\d\\d|(?:${MONTHS})\\b)`;
const YEARS = 'after (?:[\\w-]+ ){0,4}(?:years?|months?|decades?|run|journey)\\b';
/** What may come after the verb: nothing, when, why, or "and". Not what it does to something else ("shut down idle servers"). */
const AFTER = `(?=\\s*(?:$|[.!;:,()|–—-])|\\s+(?:(?:on|in|from|since|by|as of|as from|with effect from|effective)\\s+${DATE}|as of\\b|effective\\b|at the end of\\b|${YEARS}|due to\\b|because\\b|owing to\\b|permanently\\b|for good\\b|forever\\b|and (?!re-?(?:start|open|boot))))`;
const AFTER_CLOSED = new RegExp(`^(?=\\s*(?:[.!]|$)|\\s+${YEARS}|\\s+in\\s+${DATE})`, 'i');
const NEXT_HEADING = /(?<=\s)(?:Read|Thanks?|We|Our|It|The|This|For|After|If|Dear|Contact|Home|Since|Effective|As|Please|You|Your|All|Learn|Visit|Click|To|What|Why|How|Goodbye|Farewell)\b/g;
/**
 * Whether what follows the verb fits `ends`. Pages are read without their line breaks, so the next heading can follow
 * straight on, known by its capital letter: "Acme has shut down Read our story".
 */
const fits = (ends: RegExp, rest: string): boolean => ends.test(rest) || [...rest.matchAll(NEXT_HEADING)].some(({ index }) => ends.test(rest.slice(0, index)));

/** The words with which a company's own website says that it has shut down or is about to, or null. */
export function closedNotice(site: SiteWords): string | null {
  const name = namePattern(site);
  const own = `(?:(?:our|this) (?:${OWN_NOUNS})|the (?:${THE_NOUNS})${name ? `|(?:${name})(?: (?:${OWN_NOUNS}|team))?` : ''})`;
  const start = "(?<![\\p{L}\\p{N}@./'’-])";
  const says = "(?:['’](?:ve|re|s|ll))?";
  const between = `(?: (?:${BETWEEN}))* $`;
  const byItself = new RegExp(`${start}(?:we|${own})${says}${between}`, 'iu');
  const byName = name ? new RegExp(`${start}(?:${name}) (?:has |have )?(?:now |sadly |officially )?$`, 'iu') : null;
  const itsJourney = new RegExp(`${start}(?:our${name ? `|(?:${name})(?:['’]s)?` : ''}) (?:incredible |amazing |wonderful )?$`, 'iu');
  const whoDecided = new RegExp(`${start}(?:we|${own})\\b`, 'iu');
  const itself = ` (?:${own}|(?:our|its|the|all) (?:operations|services|doors))`;
  const ends = new RegExp(`^(?:${itself})?${AFTER}`, 'iu');
  const endsItself = new RegExp(`^${itself}${AFTER}`, 'iu');
  const endsByName = new RegExp(`^ (?:our (?:${OWN_NOUNS})${name ? `|${name}` : ''})${AFTER}`, 'iu');

  /** Where the sentence about the company starts, when `verb` ends the company itself: what's before it, and what follows. */
  const RULES: Array<[verb: RegExp, starts: (before: string, verb: string) => number, follows: (after: string, verb: string) => boolean]> = [
    // "Acme has shut down", "We are shutting down Acme on 31 March".
    [ENDS, (before) => before.search(byItself), (rest) => fits(ends, rest)],
    // "Acme has closed." But not "Acme has closed its Series A" or "Acme is closed on Sundays".
    [CLOSED, (before) => (byName ? before.search(byName) : -1), (rest) => AFTER_CLOSED.test(rest)],
    // "We've made the difficult decision to close Acme."
    [TO_END, (before) => (DECIDED.test(before) ? before.search(whoDecided) : -1), (rest, verb) => fits(/\b(?:close|discontinue|sunset)$/i.test(verb) ? endsItself : ends, rest)],
    [JOURNEY_ENDED, (before) => before.search(itsJourney), (rest) => fits(ends, rest)],
    // "It is with a heavy heart that we announce the closure of Acme."
    [THE_END_OF, (before) => before.search(/(?:\bthe )?$/i), (rest) => fits(endsByName, rest)],
  ];

  for (const raw of site.texts) {
    const text = raw?.slice(0, READ_CHARS).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    for (const [verb, starts, follows] of RULES) {
      for (const match of text.matchAll(new RegExp(verb, 'gi'))) {
        const end = match.index + match[0].length;
        const from = Math.max(0, match.index - BEFORE_CHARS);
        const sentence = text.slice(from, match.index).split(/(?<=[.!?])\s/).at(-1)!;
        const at = starts(sentence, match[0]);
        if (at < 0 || !follows(text.slice(end), match[0])) continue;
        const rest = text.slice(end, end + 80).split(/[.!?](?:\s|$)/)[0]!;
        if (text[end + rest.length] === '?') continue;
        if (ONLY_SUPPOSED.test(sentence.slice(0, at)) || ONLY_FOR_NOW.test(`${sentence.slice(Math.max(0, at - 30))}${match[0]}${rest}`) || UNTIL.test(rest)) continue;
        return quote(text.slice(match.index - sentence.length + at), sentence.length - at + match[0].length);
      }
    }
  }
  return null;
}

/** The sentence `text` starts with, which is at least `atLeast` long, cut where it gets too long. */
function quote(text: string, atLeast: number): string {
  const end = text.slice(atLeast, MAX_NOTICE_CHARS).search(/[.!?](?:\s|$)/);
  if (end >= 0) return text.slice(0, atLeast + end + 1);
  return text.length <= MAX_NOTICE_CHARS ? text.trim() : `${text.slice(0, MAX_NOTICE_CHARS).replace(/\s+\S*$/, '')}…`;
}
