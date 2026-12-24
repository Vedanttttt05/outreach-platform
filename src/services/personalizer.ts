import {
  BANNED_PATTERNS,
  GENERIC_LINE_WORDS,
  MAX_LINE_WORDS,
  MAX_WORK_WORDS,
  MIN_LINE_WORDS,
  MIN_WORK_WORDS,
  OPENING_LINE,
  PROMPT_HOMEPAGE_CHARS,
  WORK_BANNED_PATTERNS,
} from '../config/personalization.js';
import type { Company } from '../db/client.js';
import { errorMessage } from '../utils/errors.js';
import { shortCompanyName } from '../utils/normalize.js';
import { activeField } from './activeProfile.js';
import { generate } from './ollama.js';
import { sentenceCase } from './sentenceCase.js';

/** What the model (and the fallback) may use about a company. */
export type CompanyFacts = Pick<Company, 'name' | 'domain' | 'description' | 'matchedKeywords' | 'techStack' | 'homepageText'>;

export interface OpeningLine {
  line: string;
  source: 'OLLAMA' | 'FALLBACK';
  /** Model answers that failed validation, with the reason (for logs). */
  rejected: string[];
  /** Why Ollama couldn't be used for this company, if it failed outright. */
  error?: string;
}

export type Validation = { ok: true } | { ok: false; reason: string };

const GENERIC_WORDS = new Set(GENERIC_LINE_WORDS);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "Internships" is a scoring signal, not something to open an email with. */
const factKeywords = (facts: CompanyFacts) => facts.matchedKeywords.filter((k) => k !== 'Internships');

export function buildPrompt(facts: CompanyFacts): string {
  const keywords = factKeywords(facts);
  return [
    `Company: ${shortCompanyName(facts.name)}`,
    facts.domain ? `Website: ${facts.domain}` : null,
    facts.description ? `Description: ${facts.description.replace(/\s+/g, ' ').trim()}` : null,
    keywords.length > 0 ? `Technologies and topics found on their site: ${keywords.join(', ')}` : null,
    facts.homepageText ? `Homepage text (truncated):\n${facts.homepageText.slice(0, PROMPT_HOMEPAGE_CHARS)}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join('\n');
}

/** Strips what models wrap around the answer: reasoning blocks, "Here's a line:", quotes, markdown. */
export function cleanLine(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  text = text.replace(/^(?:sure[,.!]?\s*)?(?:here(?:'s| is)\s+(?:an?|the|my)?\s*)?(?:opening\s+)?(?:line|sentence|answer)\s*:\s*/i, '');
  // A closing single quote is only a wrapper if the answer opened with one ("clients'" is a word).
  const quoted = /^["'“‘`]/.test(text);
  text = text.replace(/^[\s"'“”‘’`*_]+/, '').replace(quoted ? /[\s"'“”‘’`*_]+$/ : /[\s"“”`*_]+$/, '');
  text = text.replace(/\s+/g, ' ').trim();
  if (text && !/[.?!]$/.test(text)) text += '.';
  return text;
}

/** Lowercased text of everything we know about the company, for grounding checks. */
function factsHaystack(facts: CompanyFacts): string {
  return [facts.name, facts.domain, facts.description, facts.homepageText, ...facts.matchedKeywords, ...facts.techStack]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
}

/** Whether a word from the line appears in the facts ("schools" matches "school", "NodeJS" matches "Node.js"). */
function appearsIn(haystack: string, compactHaystack: string, word: string): boolean {
  const lower = word.toLowerCase();
  const bounded = (w: string, end = '(?![a-z0-9])') => new RegExp(`(?<![a-z0-9])${escapeRegex(w)}${end}`).test(haystack);
  if (bounded(lower)) return true;
  if (lower.length > 4 && lower.endsWith('s') && bounded(lower.replace(/e?s$/, ''), '')) return true;
  const compact = lower.replace(/[^a-z0-9]/g, '');
  return compact.length >= 5 && compactHaystack.includes(compact);
}

/** Words of the line without surrounding punctuation or possessives. */
const lineWords = (line: string) =>
  line
    .split(/\s+/)
    .map((w) => w.replace(/^[("'“‘]+|[)"'”’,;:.?!]+$/g, '').replace(/['’]s$/i, ''))
    .filter(Boolean);

/** The whole word a banned pattern matched ("innovative", not just the pattern's stem "innovati"), or null. */
function bannedWord(text: string, patterns: readonly RegExp[]): string | null {
  const banned = patterns.map((p) => text.match(p)).find((m) => m !== null);
  if (!banned) return null;
  const start = banned.index! - (text.slice(0, banned.index).match(/[\w'-]*$/)?.[0].length ?? 0);
  const end = banned.index! + banned[0].length + (text.slice(banned.index! + banned[0].length).match(/^[\w'-]*/)?.[0].length ?? 0);
  return text.slice(start, end);
}

/** Rejects lines that break the rules, invent facts, or say nothing specific about the company. */
export function validateLine(line: string, facts: CompanyFacts): Validation {
  const fail = (reason: string): Validation => ({ ok: false, reason });
  if (!line) return fail('empty answer');
  const wordCount = line.split(/\s+/).length;
  if (wordCount > MAX_LINE_WORDS) return fail(`too long (${wordCount} words, max ${MAX_LINE_WORDS})`);
  if (wordCount < MIN_LINE_WORDS) return fail(`too short (${wordCount} words)`);
  if (line.includes('!')) return fail('has an exclamation mark');
  if (/["“”]/.test(line)) return fail('has quotation marks');
  if (/[[\]{}<>]/.test(line) || /\b(?:company name|your name|insert|placeholder|lorem|xyz)\b/i.test(line)) {
    return fail('has a placeholder or brackets');
  }
  if (/\p{Extended_Pictographic}/u.test(line)) return fail('has an emoji');
  if (/[.?]\s+[A-Z]/.test(line.slice(0, -1))) return fail('more than one sentence');
  const banned = bannedWord(line, BANNED_PATTERNS);
  if (banned) return fail(`uses "${banned}"`);

  const haystack = factsHaystack(facts);
  const compactHaystack = haystack.replace(/[^a-z0-9]/g, '');
  const words = lineWords(line);

  // Names, products and technologies (capitalised, or with digits/symbols) must come from the facts.
  const named = words.slice(1).filter((w) => /[A-Z0-9#+]/.test(w) && w !== 'I');
  const invented = [...new Set(named.filter((w) => !appearsIn(haystack, compactHaystack, w)))];
  if (invented.length > 0) return fail(`mentions ${invented.join(', ')}, which isn't in what we know about them`);

  // At least one meaningful word about what they do, taken from their site (their name alone doesn't count).
  const nameWords = new Set(shortCompanyName(facts.name).toLowerCase().split(/[^a-z0-9]+/));
  const specific = words.some((w) => {
    const lower = w.toLowerCase();
    const meaningful = (lower.length >= 4 || /[A-Z]{2,}|[#+.]/.test(w)) && !GENERIC_WORDS.has(lower) && !nameWords.has(lower);
    return meaningful && appearsIn(haystack, compactHaystack, w);
  });
  if (!specific) return fail('nothing specific to this company');
  return { ok: true };
}

/** The one or two most specific technologies (or a development service) found on the company's site. */
export function topServiceOrTech(facts: CompanyFacts): string {
  const found = new Set([...facts.techStack, ...facts.matchedKeywords]);
  const { line, scoring } = activeField();
  const topics = line.topicPriority.filter((label) => found.has(label))
    .slice(0, 2)
    .map((label) => line.topicWording[label] ?? label);
  if (topics.length > 0) return topics.join(' and ');
  const text = `${facts.description ?? ''}\n${facts.homepageText ?? ''}`;
  const service = scoring.redeeming.find((t) => t.pattern.test(text));
  if (!service) return line.fallbackTopic;
  return line.serviceWording[service.label] ?? service.label.toLowerCase();
}

/** OPENING_LINE for a company: "I saw that Acme builds ERP software for manufacturers." */
export function openingLine(facts: Pick<CompanyFacts, 'name'>, work: string): string {
  return OPENING_LINE.replace('{{company}}', () => shortCompanyName(facts.name)).replace('{{work}}', () => work);
}

/**
 * A line written before, without the capitals it copied from the company's website. Only what follows the company's name is
 * looked at: a line that starts in another way stays as it is.
 */
export function lineInSentenceCase(line: string, facts: Pick<CompanyFacts, 'name'>): string {
  const start = openingLine(facts, '').replace(/\.$/, '');
  return line.startsWith(start) ? start + sentenceCase(line.slice(start.length), shortCompanyName(facts.name)) : line;
}

/** What a company does, without a model: "works on Django and Flutter projects". */
export const fallbackWork = (facts: CompanyFacts): string =>
  activeField().line.fallbackWork.replace('{{topServiceOrTech}}', () => topServiceOrTech(facts));

/** The rule-based line: "I saw that Acme works on Django and Flutter projects." */
export function fallbackLine(facts: CompanyFacts): string {
  return openingLine(facts, fallbackWork(facts));
}

const startsWithVerb = (work: string) => activeField().line.verbs.some((verb) => work === verb || work.startsWith(`${verb} `));
/** "helps build X" says nothing "builds X" doesn't. */
const HELPS_BUILD = /^helps\s+(?:to\s+)?(build|develop|create|make|design)\b/i;
/** The phrase is about the company: no "you", "we", "they" or "I". */
const PRONOUN = /\b(?:[Yy]ou|[Yy]our|[Ww]e|[Oo]ur|us|[Tt]hey|[Tt]heir|them|I|my|me)\b/;

/**
 * The model's answer as the end of OPENING_LINE: wrappers removed (see cleanLine), and an echoed
 * "I saw that Acme ..." or "The company ..." dropped, since the line adds those itself.
 */
export function cleanWork(raw: string, companyName: string): string {
  let work = cleanLine(raw).replace(/[.?!]+$/, '');
  work = work.replace(/^(?:i\s+)?(?:saw|noticed)\s+(?:that\s+)?/i, '');
  for (const name of [companyName, shortCompanyName(companyName)]) {
    // "Bharat Software" matches "Bharat-Software": any punctuation or spacing between the name's words.
    const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (words.length === 0) continue;
    const prefix = new RegExp(`^${words.map(escapeRegex).join('[^\\p{L}\\p{N}]*')}(?![\\p{L}\\p{N}])`, 'iu');
    work = work.replace(prefix, '').trim();
  }
  work = work.replace(/^(?:the company|this company|it|they)\s+/i, '');
  work = work.charAt(0).toLowerCase() + work.slice(1);
  work = work.replace(HELPS_BUILD, (_match, verb: string) => `${verb.toLowerCase()}s`);
  const { vagueEnding } = activeField().line;
  const shorter = vagueEnding ? work.replace(vagueEnding, '') : work;
  return shorter.split(/\s+/).length >= MIN_WORK_WORDS ? shorter : work;
}

/** Rejects a {{work}} phrase that doesn't read like plain speech: brochure words, lists, "we" or "you". */
export function validateWork(work: string): Validation {
  const fail = (reason: string): Validation => ({ ok: false, reason });
  if (!work) return fail('empty answer');
  if (!startsWithVerb(work)) return fail(`doesn't start with ${activeField().line.verbHint}`);
  const wordCount = work.split(/\s+/).length;
  if (wordCount > MAX_WORK_WORDS) return fail(`too long (${wordCount} words, max ${MAX_WORK_WORDS})`);
  if (wordCount < MIN_WORK_WORDS) return fail(`too short (${wordCount} words)`);
  const banned = bannedWord(work, WORK_BANNED_PATTERNS);
  if (banned) return fail(`uses "${banned}"`);
  const pronoun = work.match(PRONOUN);
  if (pronoun) return fail(`uses "${pronoun[0]}"`);
  if ((work.match(/,/g) ?? []).length > 1) return fail('lists too many things');
  return { ok: true };
}

/** Distinctive words of the prompt's examples ("clinics", "portfolio"), lowercased. */
const exampleWords = () => {
  const { examples, verbs, commonWords = [] } = activeField().line;
  return new Set(
    examples.flatMap(lineWords)
      .map((word) => word.toLowerCase())
      .filter((word) => word.length >= 4 && !GENERIC_WORDS.has(word) && !verbs.includes(word) && !commonWords.includes(word)),
  );
};

/** Rejects a phrase that borrows an example's words the company's site never uses (a copied example). */
export function checkNotCopied(work: string, facts: CompanyFacts): Validation {
  const haystack = factsHaystack(facts);
  const compactHaystack = haystack.replace(/[^a-z0-9]/g, '');
  const borrowed = exampleWords();
  const copied = lineWords(work).filter((word) => borrowed.has(word.toLowerCase()) && !appearsIn(haystack, compactHaystack, word));
  if (copied.length > 0) return { ok: false, reason: `mentions ${copied.join(', ')}, which isn't in what we know about them` };
  return { ok: true };
}

/**
 * Writes the opening line for one company: asks the local model what the company builds, checks the
 * phrase and the whole line, retries once with the reason it was rejected, then falls back to the
 * rule-based line.
 */
export async function writeOpeningLine(facts: CompanyFacts, useOllama: boolean): Promise<OpeningLine> {
  const rejected: string[] = [];
  if (useOllama) {
    const basePrompt = buildPrompt(facts);
    let prompt = basePrompt;
    for (let attempt = 1; attempt <= 2; attempt++) {
      let work: string;
      try {
        work = cleanWork(await generate({ system: activeField().line.prompt, prompt, temperature: 0.2, maxTokens: 60 }), facts.name);
      } catch (error) {
        return { line: fallbackLine(facts), source: 'FALLBACK', rejected, error: errorMessage(error) };
      }
      const line = openingLine(facts, work);
      let check = validateWork(work);
      if (check.ok) check = checkNotCopied(work, facts);
      if (check.ok) check = validateLine(line, facts);
      // The capitals go last: until then, they tell which words have to be names from the site.
      if (check.ok) return { line: lineInSentenceCase(line, facts), source: 'OLLAMA', rejected };
      rejected.push(`${check.reason}: ${work}`);
      prompt = `${basePrompt}\n\nYour previous answer was rejected (${check.reason}):\n${work}\nWrite a different phrase that follows every rule.`;
    }
  }
  return { line: fallbackLine(facts), source: 'FALLBACK', rejected };
}
