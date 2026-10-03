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
const WEAK_WORDS = new Set([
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

/** Finds a company's website by trying likely domains. Only HTTP 200 pages that name the company count. */
export async function resolveWebsite(normalizedName: string): Promise<string | null> {
  for (const domain of candidateDomains(normalizedName)) {
    try {
      const page = await fetchHtml(`https://${domain}`);
      if (page && pageMentionsCompany(parsePage(page.html, page.url).text, normalizedName)) {
        log.debug({ domain, name: normalizedName }, 'Resolved website');
        return new URL(page.url).origin;
      }
    } catch {
      // Unregistered domain, no server, TLS failure: try the next candidate.
    }
  }
  return null;
}
