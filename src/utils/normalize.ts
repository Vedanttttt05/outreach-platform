import { hostMatches, NON_WEBSITE_HOSTS, SHARED_WEBSITE_HOSTS } from '../config/domains.js';

// ─── Company names ──────────────────────────────────────────────────────────

/**
 * Canonical form used for de-duplication: lowercase, accents/punctuation stripped,
 * legal suffixes (pvt, ltd, private limited, llp, opc) removed, whitespace collapsed.
 *   "Acme Infotech Pvt. Ltd." -> "acme infotech"
 *   "ACME INFOTECH PRIVATE LIMITED" -> "acme infotech"
 */
export function normalizeCompanyName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:private\s+limited|private\s+ltd|pvt|ltd|limited|llp|opc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tokens kept upper-case when title-casing registry names. */
const ACRONYMS = new Set([
  'IT', 'ITES', 'AI', 'ML', 'IOT', 'ERP', 'CRM', 'HR', 'BPO', 'KPO', 'UI', 'UX', 'SEO', 'AR', 'VR',
  'LLP', 'OPC', 'SAP', 'QA', 'B2B', 'B2C', 'ICT', 'GIS', 'CAD', 'RPA', '2D', '3D',
]);

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{L}\p{N}]+/gu, (word) =>
      ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1),
    );
}

/**
 * Display name: listing taglines dropped ("Acme | AI-first software studio"), whitespace
 * collapsed, stray separators trimmed, and ALL-CAPS registry names
 * ("ACME IT SOLUTIONS PRIVATE LIMITED") turned into "Acme IT Solutions Private Limited".
 */
export function cleanCompanyName(raw: string): string {
  const name = (raw.split(/\s+\|\s+/)[0] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s,;:|-]+|[\s,;:|-]+$/g, '');
  const letters = name.replace(/[^\p{L}]/gu, '');
  const isAllCaps = letters.length > 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
  return isAllCaps ? titleCase(name) : name;
}

const LEGAL_SUFFIX = /[\s,.]*\b(?:(?:pvt|private)\.?\s*(?:ltd|limited)|ltd|limited|llp|opc|inc|incorporated|llc|corp|(?<!(?:&|\band)\s*)co)\.?\s*$/i;
/** What a firm is, added to its name: "Rao & Shah LLP Chartered Accountants". */
const PROFESSION_SUFFIX = /(?<=\S)[\s,]+(?:chartered|cost) accountants?$/i;

/**
 * The name people use in conversation, for emails: listing taglines and legal suffixes removed.
 * "Mauli Infotech - A software Company" and "Noetic Systems- Custom Software" -> the name before the dash,
 * "Grras Solutions Pvt. Ltd." -> "Grras Solutions", "Acme Technologies (OPC) Private Limited" -> "Acme Technologies".
 */
export function shortCompanyName(raw: string): string {
  const full = cleanCompanyName(raw);
  let name = full.split(/\s*[-–—|:]\s+/)[0] ?? full;
  name = name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  name = name.replace(PROFESSION_SUFFIX, '');
  // Twice: "Acme Software Pvt Ltd." then a stray "Co." / "Ltd" left over.
  for (let i = 0; i < 2; i++) name = name.replace(LEGAL_SUFFIX, '').trim();
  name = name.replace(/[\s,;:.&-]+$/, '');
  return name.length >= 2 ? name : full;
}

// ─── Websites ───────────────────────────────────────────────────────────────

export interface WebsiteInfo {
  /** Origin (https://acme.com) for normal sites; full URL for shared hosts (sites.google.com/view/acme). */
  url: string;
  /** Hostname without "www.", or null for shared hosts. */
  domain: string | null;
}

const HOSTNAME_REGEX = /^(?=.{4,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]{1,62}$/;

/**
 * Turns a raw website value (OSM tag, API field, CSV cell) into a crawlable URL + domain.
 * Handles missing schemes ("redhat.com"), scheme typos ("htttps://"), multiple URLs
 * ("a.com; b.com"), and discards social profiles / directory listings.
 */
export function normalizeWebsite(raw: string | null | undefined): WebsiteInfo | null {
  const candidate = raw?.split(/[\s;,|]+/).find((part) => part.length > 0);
  if (!candidate) return null;

  // "htttps://x", "https//x", "http:/x" -> "https://x" / "http://x"
  let value = candidate.replace(/^h?t+p(s?)(?::\/*|\/+)/i, (_m, s: string) => `http${s.toLowerCase()}://`);
  if (!/^https?:\/\//i.test(value)) value = `https://${value.replace(/^\/+/, '')}`;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME_REGEX.test(host)) return null;

  if (hostMatches(host, SHARED_WEBSITE_HOSTS)) {
    const path = url.pathname.replace(/\/+$/, '');
    return path ? { url: `${url.protocol}//${host}${path}`, domain: null } : null;
  }
  if (hostMatches(host, NON_WEBSITE_HOSTS)) return null;

  return { url: `${url.protocol}//${host}`, domain: host.replace(/^www\d*\./, '') };
}

/** "https://github.com/acme-labs/repo" -> "acme-labs". */
export function githubOrgFromUrl(url: string | null | undefined): string | null {
  const match = url?.match(/^https?:\/\/(?:www\.)?github\.com\/([a-z0-9](?:[a-z0-9-]{0,38}))(?:[/?#]|$)/i);
  return match?.[1] ?? null;
}

// ─── Emails & phones ────────────────────────────────────────────────────────

const EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
/** Asset names like "logo@2x.png" look like emails; no real TLD uses these extensions. */
const FILE_EXTENSION_TLD = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|css|js|json|pdf|mp4|webm|woff2?|ttf)$/;

/** Lowercased, validated email or null. Strips "mailto:" and surrounding punctuation. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const email = raw
    ?.trim()
    .replace(/^mailto:/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^[<("']+|[>)"'.,;:]+$/g, '')
    .toLowerCase();
  return email && EMAIL_REGEX.test(email) && !FILE_EXTENSION_TLD.test(email) ? email : null;
}

/** Splits a field that may hold several addresses ("a@x.com; b@x.com") into valid, unique emails. */
export function parseEmailList(...values: Array<string | null | undefined>): string[] {
  const emails = values
    .flatMap((value) => value?.split(/[\s;,|]+/) ?? [])
    .map(normalizeEmail)
    .filter((email): email is string => email !== null);
  return [...new Set(emails)];
}

/** Joins phone fields into "num1; num2", dropping fragments with fewer than 8 digits. */
export function cleanPhones(...values: Array<string | null | undefined>): string | null {
  const phones = values
    .flatMap((value) => value?.split(/[;,/|]+/) ?? [])
    .map((phone) => phone.replace(/\s+/g, ' ').trim())
    .filter((phone) => phone.replace(/\D/g, '').length >= 8);
  const byDigits = new Map<string, string>();
  for (const phone of phones) {
    const digits = phone.replace(/\D/g, '');
    if (!byDigits.has(digits)) byDigits.set(digits, phone); // keep the first spelling
  }
  return byDigits.size > 0 ? [...byDigits.values()].join('; ') : null;
}

const HONORIFICS = /^(?:(?:mr|mrs|ms|miss|mx|dr|er|prof|shri|sri|smt|kum|adv|capt)\.?\s+)+/i;

/** "Mr. Tanveer Patel" -> "Tanveer Patel", "Dr. A. K. Mehta" -> "A. K. Mehta". */
export function stripHonorifics(name: string): string {
  return name.trim().replace(HONORIFICS, '');
}

/** Trims, collapses whitespace, and returns null for empty strings. */
export function cleanText(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text : null;
}
