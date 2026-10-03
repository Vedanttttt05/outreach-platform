import { DEV_SERVICE_TERMS } from '../config/keywords.js';
import {
  BANNED_PATTERNS,
  FALLBACK_LINE,
  FALLBACK_TOPIC_PRIORITY,
  FALLBACK_TOPIC_WORDING,
  GENERIC_LINE_WORDS,
  MAX_LINE_WORDS,
  MIN_LINE_WORDS,
  PROMPT_HOMEPAGE_CHARS,
  SYSTEM_PROMPT,
} from '../config/personalization.js';
import type { Company } from '../db/client.js';
import { errorMessage } from '../utils/errors.js';
import { shortCompanyName } from '../utils/normalize.js';
import { generate } from './ollama.js';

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
  const banned = BANNED_PATTERNS.map((p) => line.match(p)).find((m) => m !== null);
  if (banned) {
    // Report the whole word ("innovative"), not just the pattern's stem ("innovati").
    const start = banned.index! - (line.slice(0, banned.index).match(/[\w'-]*$/)?.[0].length ?? 0);
    const end = banned.index! + banned[0].length + (line.slice(banned.index! + banned[0].length).match(/^[\w'-]*/)?.[0].length ?? 0);
    return fail(`uses "${line.slice(start, end)}"`);
  }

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
  const topics = FALLBACK_TOPIC_PRIORITY.filter((label) => found.has(label))
    .slice(0, 2)
    .map((label) => FALLBACK_TOPIC_WORDING[label] ?? label);
  if (topics.length > 0) return topics.join(' and ');
  const text = `${facts.description ?? ''}\n${facts.homepageText ?? ''}`;
  const service = DEV_SERVICE_TERMS.find((t) => t.pattern.test(text));
  if (!service) return 'software';
  return service.label === 'ERP/CRM development' ? 'ERP and CRM' : service.label.toLowerCase();
}

/** The spec's rule-based line: "Noticed {{company}} works on {{topServiceOrTech}} projects." */
export function fallbackLine(facts: CompanyFacts): string {
  return FALLBACK_LINE.replace('{{company}}', shortCompanyName(facts.name)).replace('{{topServiceOrTech}}', topServiceOrTech(facts));
}

/**
 * Writes the opening line for one company: asks the local model, validates the answer, retries once
 * with the reason it was rejected, then falls back to the rule-based line.
 */
export async function writeOpeningLine(facts: CompanyFacts, useOllama: boolean): Promise<OpeningLine> {
  const rejected: string[] = [];
  if (useOllama) {
    const basePrompt = buildPrompt(facts);
    let prompt = basePrompt;
    for (let attempt = 1; attempt <= 2; attempt++) {
      let line: string;
      try {
        line = cleanLine(await generate({ system: SYSTEM_PROMPT, prompt }));
      } catch (error) {
        return { line: fallbackLine(facts), source: 'FALLBACK', rejected, error: errorMessage(error) };
      }
      const check = validateLine(line, facts);
      if (check.ok) return { line, source: 'OLLAMA', rejected };
      rejected.push(`${check.reason}: ${line}`);
      prompt = `${basePrompt}\n\nYour previous answer was rejected (${check.reason}):\n${line}\nWrite a different sentence that follows every rule.`;
    }
  }
  return { line: fallbackLine(facts), source: 'FALLBACK', rejected };
}
