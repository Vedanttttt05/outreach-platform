import { FREE_EMAIL_DOMAINS, hostMatches, MULTI_PART_TLDS } from '../config/domains.js';
import { BUSINESS_WORDS_REGEX, GENERIC_MAILBOXES, HIRING_MAILBOXES, LEADER_MAILBOXES, MAILBOX_PREFIX_REGEX } from '../config/keywords.js';
import type { Confidence, EmailSource } from '../generated/prisma/enums.js';
import { normalizeEmail } from '../utils/normalize.js';

export type PageKind = 'home' | 'careers' | 'services' | 'technologies' | 'about' | 'team' | 'contact';

/** An email found somewhere, before filtering. */
export interface EmailCandidate {
  email: string;
  source: EmailSource;
  /** Site page it was found on (site emails only). */
  page?: PageKind;
  /** Person's name when the source knows it (GitHub profile, Hunter). */
  name?: string | null;
  /** Person's title when the source knows it (Hunter position). */
  role?: string | null;
}

export type EmailKind = 'person' | 'leader' | 'hiring' | 'generic' | 'guess';

export interface ClassifiedEmail extends EmailCandidate {
  confidence: Confidence;
  kind: EmailKind;
  name: string | null;
  role: string | null;
}

// ─── Extraction ─────────────────────────────────────────────────────────────

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

/** Emails in free text, including "name [at] acme [dot] com"-style obfuscation. */
export function extractEmailsFromText(text: string): string[] {
  const deobfuscated = text
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@')
    .replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.');
  const found = (deobfuscated.match(EMAIL_IN_TEXT) ?? []).map(normalizeEmail).filter((e): e is string => e !== null);
  return [...new Set(found)];
}

/** Decodes Cloudflare's email protection (`data-cfemail` / `#<hex>` in /cdn-cgi/l/email-protection links). */
export function decodeCloudflareEmail(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let decoded = '';
  for (let i = 2; i < hex.length; i += 2) decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return normalizeEmail(decoded);
}

// Indian numbers: mobiles (6-9 + 9 digits) and landlines with STD code, optionally +91/0 prefixed.
const PHONE_REGEX = /(?<![\d+])(?:\+91[\s-]?|0091[\s-]?|0)?(?:[6-9]\d{4}[\s-]?\d{5}|\d{2,4}[\s-]?\d{3,4}[\s-]?\d{4})(?!\d)/g;

/** Indian phone numbers in text (deduplicated by digits, at most `limit`). */
export function extractPhones(text: string, limit = 3): string[] {
  const byDigits = new Map<string, string>();
  for (const match of text.match(PHONE_REGEX) ?? []) {
    const digits = match.replace(/\D/g, '').replace(/^(?:0091|91|0)(?=\d{10}$)/, '');
    if (digits.length !== 10 || /^(\d)\1+$/.test(digits) || /^1800/.test(digits)) continue;
    if (!byDigits.has(digits)) byDigits.set(digits, match.trim());
    if (byDigits.size >= limit) break;
  }
  return [...byDigits.values()];
}

// ─── Filtering ──────────────────────────────────────────────────────────────

const BLOCKED_LOCAL = /^(?:no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|unsubscribe)$/;
const PLACEHOLDER_LOCALS = new Set([
  'your', 'yourname', 'youremail', 'name', 'user', 'username', 'email', 'you', 'someone', 'test', 'example', 'abc',
  'xyz', 'john', 'jane', 'johndoe', 'john.doe', 'firstname', 'firstname.lastname', 'first.last', 'yourmail',
]);
const PLACEHOLDER_DOMAINS = [
  'example.com', 'example.org', 'example.net', 'example.in', 'domain.com', 'yourdomain.com', 'yourcompany.com',
  'company.com', 'email.com', 'test.com', 'mysite.com', 'yoursite.com', 'website.com', 'sentry.io', 'wixpress.com',
  'mailinator.com', 'sentry-next.wixpress.com', 'godaddy.com', 'domainname.com',
];

const ROLE_MAILBOXES = new Set([...GENERIC_MAILBOXES, ...HIRING_MAILBOXES, ...Object.keys(LEADER_MAILBOXES)]);
const GENERIC_WORDS = new Set(GENERIC_MAILBOXES);

/** Mailbox words, also in plural ("trainings", "supports"). */
const isWordIn = (words: ReadonlySet<string>, token: string) => words.has(token) || (token.endsWith('s') && words.has(token.slice(0, -1)));
export const isRoleWord = (token: string) => isWordIn(ROLE_MAILBOXES, token.toLowerCase());

const domainOf = (email: string) => email.slice(email.indexOf('@') + 1);
export const isFreeEmail = (email: string) => hostMatches(domainOf(email), FREE_EMAIL_DOMAINS);

/** The organisation part of a host: "mail.acme.co.in" -> "acme", "www.acme.com" -> "acme". */
export function domainLabel(host: string): string {
  const lower = host.toLowerCase().replace(/^www\d*\./, '');
  const suffix = MULTI_PART_TLDS.find((tld) => lower.endsWith(`.${tld}`));
  const withoutTld = suffix ? lower.slice(0, -(suffix.length + 1)) : lower.slice(0, lower.lastIndexOf('.'));
  return withoutTld.slice(withoutTld.lastIndexOf('.') + 1);
}

/** Same organisation as the company website: acme.in and acme.co.in both belong to acme.com. */
export function isCompanyEmail(email: string, companyDomain: string): boolean {
  return domainLabel(domainOf(email)) === domainLabel(companyDomain);
}

/**
 * Drops invalid, no-reply and placeholder addresses, and addresses of other organisations
 * (agency credits, plugin vendors). Personal mailboxes (Gmail...) are kept only when the company
 * itself published them: on its contact page or in its directory listing/profile.
 */
export function filterEmailCandidates(candidates: readonly EmailCandidate[], companyDomain: string | null): EmailCandidate[] {
  const kept = new Map<string, EmailCandidate>();
  for (const candidate of candidates) {
    const email = normalizeEmail(candidate.email);
    if (!email || kept.has(email)) continue;
    const local = email.slice(0, email.indexOf('@'));
    if (BLOCKED_LOCAL.test(local) || PLACEHOLDER_LOCALS.has(local)) continue;
    if (hostMatches(domainOf(email), PLACEHOLDER_DOMAINS)) continue;

    const fromSite = candidate.source === 'SCRAPED_SITE';
    if (isFreeEmail(email)) {
      // "info@gmail.com", "careers@gmail.com": placeholders, nobody's real inbox.
      if (ROLE_MAILBOXES.has(local.replace(/[._-]/g, ''))) continue;
      if (fromSite && candidate.page !== 'contact') continue;
    } else if (companyDomain && !isCompanyEmail(email, companyDomain)) {
      // Listings sometimes carry the company's other domain; a site page never vouches for another org.
      if (fromSite || candidate.source === 'PATTERN_GUESS') continue;
    }
    kept.set(email, { ...candidate, email });
  }
  return [...kept.values()];
}

// ─── Classification ─────────────────────────────────────────────────────────

const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Two mailbox words run together: "itsupport", "salesteam". */
function isRoleCompound(token: string): boolean {
  for (let i = 2; i <= token.length - 2; i++) {
    if (isRoleWord(token.slice(0, i)) && isRoleWord(token.slice(i))) return true;
  }
  return false;
}

/** "acme.infotech", "itsupport", "rajendrait": a business or department rather than a person. */
/** "salesva", "infoin", "careersx": a mailbox word with a few letters stuck on (a branch or person code). */
export const isMailboxWithSuffix = (token: string): boolean => MAILBOX_PREFIX_REGEX.test(token);

function looksLikeBusiness(local: string, tokens: readonly string[]): boolean {
  if (BUSINESS_WORDS_REGEX.test(local) || tokens.some((t) => isRoleWord(t) || isRoleCompound(t) || isMailboxWithSuffix(t))) return true;
  // Plenty of names end in "it" (Amit, Abhijit, Harshit) but they're short; "rajendrait" is "<name> IT".
  return tokens.some((t) => t.length >= 9 && t.endsWith('it'));
}

/** "rahul.sharma" -> "Rahul Sharma" when the local part looks like a person's name. */
export function personNameFromLocal(local: string, companyName = ''): string | null {
  const tokens = local.split(/[._+-]+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3 || local.length > 25) return null;
  if (!tokens.every((t) => /^[a-z]{1,15}$/.test(t)) || !tokens.some((t) => t.length >= 3)) return null;
  if (!/[aeiou]/.test(local) || looksLikeBusiness(local, tokens)) return null;
  const companyTokens = companyName.toLowerCase().split(/\s+/).filter((t) => t.length >= 4);
  if (companyTokens.some((t) => local.includes(t))) return null;
  return tokens.map(titleCase).join(' ');
}

/**
 * Confidence that an email reaches someone who can say yes to an intern:
 * named person or a leader's mailbox (HIGH) > HR/careers mailbox (MEDIUM) > generic or guessed (LOW).
 */
export function classifyEmail(candidate: EmailCandidate, companyName = ''): ClassifiedEmail {
  const local = candidate.email.slice(0, candidate.email.indexOf('@'));
  const tokens = local.split(/[._+\-\d]+/).filter(Boolean);
  const result = (confidence: Confidence, kind: EmailKind, name: string | null, role: string | null): ClassifiedEmail => ({
    ...candidate,
    confidence,
    kind,
    name: candidate.name ?? name,
    role: candidate.role ?? role,
  });

  if (candidate.source === 'PATTERN_GUESS') return result('LOW', 'guess', null, null);
  const leader = LEADER_MAILBOXES[local.replace(/[._-]/g, '')];
  if (leader) return result('HIGH', 'leader', null, leader);
  if (tokens.some((t) => HIRING_MAILBOXES.includes(t) || LONG_HIRING_WORDS.some((word) => t.includes(word)))) {
    return result('MEDIUM', 'hiring', null, 'HR');
  }
  // A GitHub profile, a Hunter record or your own import names the mailbox's owner. A name found next
  // to an address on a web page doesn't make a department or branch mailbox personal.
  const named = Boolean(candidate.name?.trim());
  if (named && OWNER_SOURCES.has(candidate.source)) return result('HIGH', 'person', null, null);
  if (isDepartmentMailbox(tokens) || isCompanyMailbox(candidate.email)) return result('LOW', 'generic', null, null);
  if (named) return result('HIGH', 'person', null, null);
  const name = personNameFromLocal(local, companyName);
  return name ? result('HIGH', 'person', name, null) : result('LOW', 'generic', null, null);
}

/** Sources whose name is the mailbox owner's, not text found near the address. */
export const OWNER_SOURCES: ReadonlySet<EmailSource> = new Set(['GITHUB_PROFILE', 'HUNTER', 'CSV', 'NAME_PATTERN']);

/** Mailbox words long enough to spot inside a run-together local part ("uksales", "businessusa"). */
const LONG_GENERIC_WORDS = GENERIC_MAILBOXES.filter((word) => word.length >= 5);
/** Hiring words to spot the same way ("hiringsupportindia", "careersblr"); not "intern" ("international"). */
const LONG_HIRING_WORDS = HIRING_MAILBOXES.filter((word) => word.length >= 6 && !word.startsWith('intern'));

/**
 * "sales.kr@", "support.india@", "reachus@", "mumbai@", "ukpeoplesupport@": a department, branch or
 * invitation rather than a person, whatever follows the mailbox word.
 */
export function isDepartmentMailbox(tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  if (isWordIn(GENERIC_WORDS, tokens[0]!) || tokens.every((t) => isWordIn(GENERIC_WORDS, t))) return true;
  return tokens.some((token) => LONG_GENERIC_WORDS.some((word) => token.length > word.length && token.includes(word)));
}

/** "acme@acmex.in", "acme@acme.in": the company's own name as a mailbox, not somebody's first name. */
function isCompanyMailbox(email: string): boolean {
  const plain = (text: string) => text.replace(/[._-]/g, '');
  const local = plain(email.slice(0, email.indexOf('@')));
  return local.length >= 4 && !isFreeEmail(email) && plain(domainLabel(domainOf(email))).startsWith(local);
}

/** A mailbox that isn't one person's, going by its name: info@, careers@, mumbai@, acme@acme.in. */
export function isSharedInbox(email: string): boolean {
  const tokens = email.slice(0, email.indexOf('@')).split(/[._+\-\d]+/).filter(Boolean);
  return classifyEmail({ email, source: 'SCRAPED_SITE' }).kind === 'hiring' || isDepartmentMailbox(tokens) || isCompanyMailbox(email);
}

const CONFIDENCE_RANK: Record<Confidence, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const KIND_RANK: Record<EmailKind, number> = { person: 0, leader: 1, hiring: 2, generic: 3, guess: 4 };
const SOURCE_RANK: Record<EmailSource, number> = {
  MANUAL: -1,
  SCRAPED_SITE: 0,
  LISTING: 1,
  GITHUB_PROFILE: 2,
  HUNTER: 3,
  CSV: 4,
  NAME_PATTERN: 5,
  PATTERN_GUESS: 6,
};

/** Best contacts first: confidence, then kind, then the company's own domain, then source. */
export function rankEmails(emails: readonly ClassifiedEmail[], companyDomain: string | null): ClassifiedEmail[] {
  const ownDomain = (e: ClassifiedEmail) => (companyDomain && isCompanyEmail(e.email, companyDomain) ? 0 : 1);
  return [...emails].sort(
    (a, b) =>
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      ownDomain(a) - ownDomain(b) ||
      SOURCE_RANK[a.source] - SOURCE_RANK[b.source],
  );
}
