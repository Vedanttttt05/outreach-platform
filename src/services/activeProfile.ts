import { z } from 'zod';
import { env } from '../config/env.js';
import { hostMatches } from '../config/domains.js';
import { FIELD_KEYS, fieldFor, matchesName, type Field } from '../config/fields/index.js';
import { EXCLUDED_COMPANY_DOMAINS } from '../config/keywords.js';

// Who you are and what you're looking for (the Setup page), as every part of the app reads it. It is
// saved in the database by services/profile.ts, which keeps this copy fresh; nothing here waits for it.

const text = (max: number) => z.string().trim().max(max);
const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const link = z.preprocess(blankToUndefined, z.url({ protocol: /^https?$/, error: 'must be a full link (https://...)' }).max(300).optional());
/** Words for a custom field: trimmed, without empty ones and repeats. */
const words = z.array(text(60)).max(40).default([]).transform((list) => [...new Set(list.filter((word) => word.length >= 2))]);

export const projectSchema = z.object({
  name: text(120).min(1),
  /** What you did, as a sentence in the email (no full stop): "During an internship I built ...". */
  pitch: text(400).min(10).transform((s) => s.replace(/[\s.]+$/, '')),
  /** Tools used; matched against the company's site ("Node.js", "Figma"). */
  tech: z.array(z.string().trim().min(1)).default([]),
  /** Businesses it relates to ("fintech", "logistics"): it's the one to mention to a company whose main business that is. */
  topics: z.array(z.string().trim().min(1)).default([]),
  url: z.preprocess(blankToUndefined, z.url({ protocol: /^https?$/ }).optional()),
  /** The one to mention when no sample clearly matches a company. */
  fallback: z.boolean().optional(),
});

/** An internship (templates/initial.md...) or a full-time job (templates/job-*.md). */
export const PITCHES = ['job', 'internship'] as const;
export type Pitch = (typeof PITCHES)[number];

export const profileSchema = z.object({
  field: z.enum(FIELD_KEYS).default('software'),
  custom: z.object({ name: text(60).default(''), siteWords: words, nameWords: words }).default({ name: '', siteWords: [], nameWords: [] }),
  /** The work, as in "a ___ internship": "backend", "graphic design". */
  role: text(60).default(''),
  /** What you'd be hired as: "backend engineer", "graphic designer". */
  jobTitle: text(60).default(''),
  /** "a final-year design student", after "I'm Asha, ". */
  intro: text(160).default(''),
  /** What emails ask for unless you choose otherwise for a company. */
  ask: z.enum(PITCHES).default('internship'),
  /** "May 2027"; empty when you aren't studying. */
  graduation: text(40).default(''),
  links: z.object({ github: link, portfolio: link, linkedin: link }).default({}),
  /** Work you can point to: each email mentions the closest one, or your default when none is close. */
  samples: z.array(projectSchema).max(20).default([]),
  /** Templates you rewrote, by name ("initial"); the others are the files in templates/. */
  templates: z.record(z.string(), z.string().max(5000)).default({}),
});

export type Profile = z.infer<typeof profileSchema>;

/** Before Setup: software, with nothing known about you (emails can't go out until it's filled in). */
export const EMPTY_PROFILE: Profile = profileSchema.parse({});

interface Active {
  profile: Profile;
  field: Field;
  saved: boolean;
}

const activate = (profile: Profile, saved: boolean): Active => ({ profile, field: fieldFor(profile.field, profile.custom), saved });
let active = activate(EMPTY_PROFILE, false);

export function setActiveProfile(profile: Profile, saved = true): void {
  active = activate(profile, saved);
}

/** Runs `work` as if `other` were saved, for a preview. Synchronous only: nothing else may run meanwhile. */
export function asProfile<T>(other: Profile, work: () => T): T {
  const before = active;
  active = activate(other, true);
  try {
    return work();
  } finally {
    active = before;
  }
}

export const profile = (): Profile => active.profile;
/** The Setup page has been filled in. */
export const profileSaved = (): boolean => active.saved;
/** What the app knows about your line of work: which companies, how to score and describe them. */
export const activeField = (): Field => active.field;
/** Tells one field's AI verdicts from another's; custom fields differ by their words too. */
export const fieldId = (): string => (active.field.key === 'custom' ? `custom:${active.profile.custom.name}:${active.profile.custom.siteWords.join(',')}`.toLowerCase() : active.field.key);

/** The name reads like one of the companies you're after. */
export const matchesCompanyName = (name: string): boolean => matchesName(active.field, name);
/** The name is a place, shop or school rather than an employer. */
export const isNonCompanyName = (name: string): boolean => active.field.notCompanyPattern.test(name);

/** Too big to answer a cold email: on the list every field skips, or on the field's own. */
export const isBigCompany = (domain: string | null): boolean =>
  domain !== null && (hostMatches(domain, EXCLUDED_COMPANY_DOMAINS) || hostMatches(domain, (active.field.targeting?.bigCompanies ?? []).map((company) => company.domain)));

export const githubUrl = (): string | null => active.profile.links.github ?? env.GITHUB_PROFILE_URL ?? null;
export const graduation = (): string | null => active.profile.graduation || env.GRADUATION || null;
