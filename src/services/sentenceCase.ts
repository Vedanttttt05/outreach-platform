import { ORDINARY_WORDS } from '../config/ordinaryWords.js';
import { LAST_WORDS_OF_NAMES, NAMES_WITH_ORDINARY_WORDS } from '../config/personalization.js';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TITLE = /^[A-Z][a-z]+$/;
/** Shouting. Shorter ones are short forms, also when they spell a word: "REST API", "MEAN stack". */
const SHOUTED = /^[A-Z]{6,}$/;

/** An ordinary word that only got its capital from the website: "Retailers", "HEALTHCARE". */
const isOrdinary = (word: string): boolean => (TITLE.test(word) || SHOUTED.test(word)) && ORDINARY_WORDS.has(word.toLowerCase());

/**
 * Words copied from a website in normal sentence case: "Digital Shelf Analytics for Brands" -> "digital shelf analytics for
 * brands". Names and short forms keep their capitals (React Native, AI, SaaS, B2B), and so does every word that may be a name:
 * only ordinary words are changed. `companyName` stays as it's written.
 */
export function sentenceCase(text: string, companyName = ''): string {
  const names = [...NAMES_WITH_ORDINARY_WORDS, ...(companyName ? [new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(companyName)}(?![\\p{L}\\p{N}])`)] : [])]
    .flatMap((name) => [...text.matchAll(new RegExp(name, 'gu'))])
    .map((match) => [match.index, match.index + match[0].length] as const);
  return text.replace(/[A-Za-z]+/g, (word, at: number) => {
    const before = text.slice(0, at);
    const after = text.slice(at + word.length);
    // Part of "iPhone", "Node.js", "B2B" or "café", not a word of its own.
    if (/[\p{L}\p{N}_'’@#.]$/u.test(before) || /^(?:[\p{L}\p{N}_@#]|\.[A-Za-z])/u.test(after)) return word;
    if (names.some(([start, end]) => at >= start && at < end)) return word;
    // "E-commerce", "E-Learning"
    if (word === 'E' && /^-[A-Za-z]/.test(after)) return 'e';
    if (!isOrdinary(word)) return word;
    const previous = before.match(/(\p{Lu}[\p{L}\p{N}&]*) $/u)?.[1];
    return LAST_WORDS_OF_NAMES.has(word) && previous && !isOrdinary(previous) ? word : word.toLowerCase();
  });
}
