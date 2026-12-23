import { Resolver } from 'node:dns/promises';
import { createLogger } from '../utils/logger.js';
import { fetchHtml, parsePage } from './crawler.js';

const log = createLogger('website-resolver');

const TLDS = ['com', 'in', 'co.in', 'tech', 'io'] as const;

/** First words too common to identify a company on their own ("shree.com", "digital.in"). */
const GENERIC_FIRST_WORDS = new Set([
  'the', 'new', 'tech', 'digital', 'global', 'smart', 'web', 'soft', 'info', 'it', 'india', 'indian', 'shree',
  'shri', 'sri', 'om', 'sai', 'net', 'data', 'cloud', 'code', 'apex', 'alpha', 'prime', 'star', 'best', 'top',
  'first', 'next', 'bright', 'blue', 'green', 'red', 'royal', 'golden', 'super', 'mega', 'pro', 'max', 'one',
  'quick', 'fast', 'true', 'pure', 'bharat', 'national', 'universal', 'creative', 'innovative', 'techno',
]);

/** Words that don't help confirm a company's identity on its page. */
export const WEAK_WORDS: ReadonlySet<string> = new Set([
  'technologies', 'technology', 'solutions', 'solution', 'services', 'service', 'systems', 'software', 'infotech',
  'india', 'private', 'limited', 'pvt', 'ltd', 'llp', 'and', 'the', 'company', 'consultancy', 'consulting',
  'digital', 'web', 'labs', 'it', 'global',
]);

/**
 * Domains to try for a company without a website: the squashed name ("acmeinfotech.com") and, for
 * distinctive brands, the first word alone ("remiges.tech").
 */
export function candidateDomains(normalizedName: string): string[] {
  const words = normalizedName.split(' ').filter((w) => /^[a-z0-9]+$/.test(w));
  if (words.length === 0) return [];
  const stems = [words.join('')];
  const [first] = words;
  if (words.length > 1 && first && first.length >= 5 && !GENERIC_FIRST_WORDS.has(first)) stems.push(first);
  return [...new Set(stems)].filter((s) => s.length >= 4 && s.length <= 40).flatMap((stem) => TLDS.map((tld) => `${stem}.${tld}`));
}

/** A guessed site only counts if it names the company: every distinctive word must appear. */
export function pageMentionsCompany(pageText: string, normalizedName: string): boolean {
  const text = pageText.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
  const squashed = text.replace(/\s+/g, '');
  const words = normalizedName.split(' ').filter((w) => w.length >= 3 && !WEAK_WORDS.has(w));
  const significant = words.length > 0 ? words : normalizedName.split(' ').filter((w) => w.length >= 3);
  if (significant.length === 0) return false;
  return significant.every((w) => text.includes(` ${w} `) || text.startsWith(`${w} `) || squashed.includes(w));
}

const GUESS_TIMEOUT_MS = 6_000;
const resolver = new Resolver({ timeout: 2_000, tries: 1 });

/** Whether a guessed domain exists at all (most aren't registered): a quick DNS lookup. */
async function exists(domain: string): Promise<boolean> {
  try {
    return (await resolver.resolve4(domain)).length > 0;
  } catch {
    return false;
  }
}

/**
 * Finds a company's website by trying likely domains. Only HTTP 200 pages that name the company count.
 * The guesses are looked up and read at the same time (one by one took up to 100 s a company); the
 * first in candidate order that names the company wins.
 */
export async function resolveWebsite(normalizedName: string): Promise<string | null> {
  const candidates = candidateDomains(normalizedName);
  const registered = await Promise.all(candidates.map(exists));
  const found = await Promise.all(
    candidates
      .filter((_, index) => registered[index])
      .map(async (domain) => {
        try {
          const page = await fetchHtml(`https://${domain}`, GUESS_TIMEOUT_MS);
          return page && pageMentionsCompany(parsePage(page.html, page.url).text, normalizedName) ? new URL(page.url).origin : null;
        } catch {
          return null; // no server, TLS failure, timeout
        }
      }),
  );
  const website = found.find((origin) => origin !== null) ?? null;
  if (website) log.debug({ website, name: normalizedName }, 'Resolved website');
  return website;
}
