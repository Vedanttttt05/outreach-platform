import type { Profile } from './activeProfile.js';

// Small grammar for sentences built around your role and job title.

export const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Words said with "an" although they start with a consonant letter ("an HR internship"), and the reverse. */
const SAYS_AN = /^(?:[aeio]|u(?![xkis]\b|ni|se|ti)|(?:hr|fmcg|seo|sem|smm|mba|mep|m&a|r&d|nbfc|nlp|ml|llm|sre|sde|sdet|sap|sql)\b)/i;

/** "a backend intern", "an accounting internship", "an HR executive", "a UX designer". */
export const article = (words: string): string => `${SAYS_AN.test(words) ? 'an' : 'a'} ${words}`;

/** Titles whose last word alone says too little: "I'd love to join as an executive". */
const BARE_RANK = /\b(?:executive|associate|assistant|trainee|officer|manager|head|lead|specialist|coordinator|consultant|partner)$/i;

/** What people in this job are called: "backend engineer" -> "engineer", but "marketing executive" and "head of design" stay whole. */
export function jobNoun(title: string): string {
  const words = title.trim().split(/\s+/);
  return BARE_RANK.test(title.trim()) || /\b(?:of|for|and|to)\b|[&/,(]/i.test(title) ? words.join(' ') : words.at(-1)!.toLowerCase();
}

export function plural(noun: string): string {
  const of = noun.match(/^(\S+)( (?:of|for) .+)$/i);
  if (of) return `${plural(of[1]!)}${of[2]}`;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  return `${noun}s`;
}

const LINK_NAMES = [['portfolio', 'portfolio'], ['github', 'GitHub'], ['linkedin', 'LinkedIn']] as const;

/** "My GitHub is https://... and my resume is attached." */
export function linksLine(links: Partial<Profile['links']>): string {
  const parts = LINK_NAMES.flatMap(([key, name]) => (links[key] ? [`my ${name} is ${links[key]}`] : []));
  parts.push('my resume is attached');
  const [first, ...rest] = parts;
  const last = rest.pop();
  return `${upperFirst([first, ...rest].join(', '))}${last ? `${rest.length > 0 ? ',' : ''} and ${last}` : ''}.`;
}
