import type { ScoreRule, TargetingRule } from '../keywords.js';

/** A word or phrase looked for on a company's site. */
export interface Term {
  /** Shown in the UI and stored in Company.matchedKeywords. */
  label: string;
  pattern: RegExp;
}

export const term = (label: string, pattern: RegExp): Term => ({ label, pattern });

export const FIELD_KEYS = ['software', 'design', 'marketing', 'finance', 'engineering', 'custom'] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

/** Which jobs to tell you about, by their title. */
export interface OpeningRules {
  /** The jobs it looks for, in words: "backend, full-stack and intern roles". */
  about: string;
  /** Titles worth telling you about: these roles, and internships... */
  roles: readonly Term[];
  /** Titles that leave the role out ("Software Engineer"): they count when the job board files them under one of the roles. */
  plainTitle: RegExp;
  internship: RegExp;
  /** ...except internships in other departments ("HR Intern")... */
  otherWork: RegExp;
  /** ...and anything at a level above yours. */
  tooSenior: RegExp;
  /** Posts that say they want more years of experience than this are skipped. */
  maxYears: number;
  /** The same jobs in running text: a careers page without a list of posts. */
  inText: RegExp;
  /** The closest role in YC's job lists (ycombinator.com/jobs/role/<this>/<country>). */
  ycRole: string;
}

/** A company too big to answer a cold email: it's never written to, but its openings are shown. */
export interface BigCompany {
  name: string;
  domain: string;
  careers: string;
  /** Its page on Greenhouse, Lever or Ashby, which can be read. Others: you check the careers page yourself. */
  board?: string;
}

/**
 * How a field tells the companies it's after from the rest (services/companyType.ts). They're ranked by type
 * first and score second, and "Who to email" can leave the rest out. A field without this treats every
 * company the same: no types, no points for them, every source searched.
 */
export interface Targeting {
  /** AI-check kinds (fitCheck.kinds) that work for clients. */
  agencyKinds: readonly string[];
  /** AI-check kinds that are another line of business. */
  otherKinds: readonly string[];
  /** This many agency signs on its site (config/product.ts), and more than product signs, make an agency. */
  agencySigns: number;
  points: Readonly<Record<TargetingRule, number>>;
  openings: OpeningRules;
  /** Sources that list whoever has an office: many companies, mostly agencies. Searched when switched on. */
  maps: { sources: readonly string[]; onByDefault: boolean };
  /** Also look for companies outside your cities that hire in your country or remotely. */
  outsideCities: boolean;
  /** On top of EXCLUDED_COMPANY_DOMAINS (keywords.ts), which every field skips. */
  bigCompanies: readonly BigCompany[];
}

/** Everything the app needs to know about a line of work. One file per field in this folder. */
export interface FieldSpec {
  key: FieldKey;
  /** "Marketing", as the Setup page lists it. */
  label: string;
  /** Who it writes to, in the plural: "marketing agencies". */
  companies: string;
  /** What the AI check looks for on a site: "marketing work". */
  work: string;
  /** Its emails haven't been read through on real companies yet (said on the Setup page). */
  experimental: boolean;
  /** Suggestions on the Setup page. */
  defaults: { role: string; jobTitle: string; intro: string };
  /** Discovery sources that list this field's companies, in the order they're saved. */
  sources: readonly string[];
  /** Null: every company counts the same. */
  targeting: Targeting | null;
  /** Name fragments of these companies, matched case-insensitively anywhere in the name. */
  nameKeywords: readonly string[];
  /** Names that aren't employers here (patterns matched as whole words). */
  notCompanyNames: readonly string[];
  /** OpenStreetMap: office=... and craft=... values, and other Overpass filters ('["man_made"="works"]'). */
  osm: { offices: readonly string[]; crafts: readonly string[]; filters?: readonly string[] };
  overture: {
    /** Places in these categories are kept whatever their name. */
    categories: readonly string[];
    /** A place with a matching name must be in one of these basic categories (an office, not a shop). */
    officeCategories: readonly string[];
    /** Also keep categories matching this ("architect" keeps architectural_designer). */
    categoryPattern?: string;
  };
  geoapify: { categories: readonly string[]; companyCategories: readonly string[] };
  foursquare: { queries: readonly string[]; categoryIds: Readonly<Record<string, string>>; relevant: RegExp };
  scoring: {
    /** SCORE_POINTS.backendTech when any is found: the work you want to do. */
    strong: readonly Term[];
    /** SCORE_POINTS.appDevelopment when any is found. */
    related: readonly Term[];
    /** SCORE_POINTS.cmsOnly when these are found and nothing strong is. */
    weak: readonly Term[];
    /** SCORE_POINTS.marketingOnly when these are found, nothing strong is, and nothing in `redeeming`. */
    offTarget: readonly Term[];
    redeeming: readonly Term[];
    /** Companies selling their own product are the best fit (software). */
    productBonus: boolean;
    /** How a rule reads in this field, where SCORE_RULE_LABELS doesn't fit. */
    labels: Readonly<Partial<Record<ScoreRule, string>>>;
  };
  fitCheck: {
    /** What a company can be, and how that reads. Must include "unclear", which changes nothing. */
    kinds: Readonly<Record<string, string>>;
    /** The kinds worth writing to. */
    good: readonly string[];
    /** The kind that sells its own named product, and what it becomes when the name doesn't check out. */
    products: { kind: string; otherwise: string } | null;
    /** The prompt's name for "does the work you're after". */
    workKey: 'backendWork' | 'relevantWork';
    prompt: string;
  };
  line: {
    /** How the model's phrase may start. */
    verbs: readonly string[];
    verbHint: string;
    /** Example answers in the prompt; words copied from them are rejected unless the site uses them. */
    examples: readonly string[];
    /** Everyday words of the field that the examples use too ("campaigns"): not a sign of a copied example. */
    commonWords?: readonly string[];
    /** An ending that says nothing ("for businesses"), cut from the model's phrase. */
    vagueEnding?: RegExp;
    prompt: string;
    /** The phrase without a model: {{topServiceOrTech}} is the most specific thing found on the site. */
    fallbackWork: string;
    fallbackTopic: string;
    /** Labels, most specific first. */
    topicPriority: readonly string[];
    /** How a label reads inside the fallback, where not as it is. */
    topicWording: Readonly<Record<string, string>>;
    serviceWording: Readonly<Record<string, string>>;
    /** Labels too general to say "like your team, I work with ..." about. */
    unspecific: readonly string[];
  };
  people: {
    /** Whether a first name taken from a mailbox ("invest@", "kpca@") is really a word or an abbreviation. */
    notFirstName?: (name: string) => boolean;
    /** People search on LinkedIn, besides founders and CEOs. */
    leaders: readonly string[];
    /** Job titles worth showing next to a person, besides the shared ones. */
    roles: ReadonlyArray<readonly [label: string, pattern: RegExp]>;
  };
}

/** A field with its name patterns compiled. */
export interface Field extends FieldSpec {
  namePattern: RegExp;
  notCompanyPattern: RegExp;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function defineField(spec: FieldSpec): Field {
  return {
    ...spec,
    namePattern: new RegExp(spec.nameKeywords.map(escapeRegExp).join('|') || '(?!)', 'i'),
    notCompanyPattern: new RegExp(`\\b(?:${spec.notCompanyNames.join('|')})\\b`, 'i'),
  };
}

/**
 * True when the name contains one of the field's keywords. Registry-style names ("ACME TECHNOLOGIES
 * PRIVATE LIMITED") are also checked in their short form ("... technologies pvt ltd") so "... pvt"
 * keywords work for MCA data too.
 */
export function matchesName(field: Field, name: string): boolean {
  const shortForm = name.replace(/\bprivate\s+(?=limited\b|ltd\b)/gi, 'pvt ');
  return field.namePattern.test(name) || field.namePattern.test(shortForm);
}
