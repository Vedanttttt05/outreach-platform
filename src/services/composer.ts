import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { env } from '../config/env.js';
import { BUSINESS_WORDS_REGEX } from '../config/keywords.js';
import type { Company, Lead } from '../db/client.js';
import { shortCompanyName } from '../utils/normalize.js';
import { isRoleWord } from './emailExtractor.js';
import { topServiceOrTech } from './personalizer.js';
import { loadTemplate, renderTemplate, type RenderedTemplate, type Template, type TemplateName } from './template.js';

/** Greeting when the contact's first name isn't known: "Hi there,". */
export const GREETING_FALLBACK = 'there';

/** .env.example values that would otherwise go out in real emails. */
const EXAMPLE_SENDER_NAME = 'Your Name';
const EXAMPLE_GITHUB_URL = /github\.com\/your-username/i;

/**
 * The first name to greet, or null when the stored name isn't safely a person's first name: initials
 * ("R Sharma"), mailbox words saved by older versions ("Grow", "Sales Kr") or business names.
 */
export function firstNameFor(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '');
  if (!first || first.length < 2) return null;
  if (isRoleWord(first) || BUSINESS_WORDS_REGEX.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export interface EmailParts {
  lead: Pick<Lead, 'name' | 'personalizedLine'>;
  company: Pick<Company, 'name'> | null;
}

/** Every value a template can use. */
export function templateValues({ lead, company }: EmailParts): Record<string, string | null> {
  return {
    firstName: firstNameFor(lead.name) ?? GREETING_FALLBACK,
    company: company ? shortCompanyName(company.name) : null,
    personalizedLine: lead.personalizedLine,
    senderName: env.SENDER_NAME ?? null,
    githubUrl: env.GITHUB_PROFILE_URL ?? null,
  };
}

const HINTS: Record<string, string> = {
  company: 'this contact has no company',
  personalizedLine: 'run `npm run personalize` or write one when reviewing',
  senderName: 'set SENDER_NAME in .env',
  githubUrl: 'set GITHUB_PROFILE_URL in .env',
};

/** Renders one of the templates for a lead; throws a TemplateError naming what's missing. */
export async function composeEmail(type: TemplateName, parts: EmailParts): Promise<RenderedTemplate> {
  return renderTemplate(await loadTemplate(type), templateValues(parts), HINTS);
}

/** LinkedIn's limit for the note on a connection request. */
export const LINKEDIN_NOTE_LIMIT = 300;

export type LinkedinNoteCompany = Pick<Company, 'name' | 'domain' | 'description' | 'matchedKeywords' | 'techStack' | 'homepageText'>;

/**
 * templates/linkedin.md for a company: {{topic}} is the most specific tech or service on its site,
 * {{firstName}} the person's first name when known ("there" otherwise; edit it before sending).
 */
export function linkedinNote(template: Template, company: LinkedinNoteCompany, personName: string | null = null): string {
  const values = {
    firstName: firstNameFor(personName) ?? GREETING_FALLBACK,
    company: shortCompanyName(company.name),
    topic: topServiceOrTech(company),
    senderName: env.SENDER_NAME ?? null,
    githubUrl: env.GITHUB_PROFILE_URL ?? null,
  };
  return renderTemplate(template, values, HINTS).text.replace(/\s*\n\s*/g, ' ');
}

/** Absolute path of the resume to attach, or null when RESUME_PATH isn't set or the file isn't there. */
export function resumeFile(): string | null {
  const file = env.RESUME_PATH ? resolve(env.RESUME_PATH) : null;
  return file && existsSync(file) ? file : null;
}

export const resumeName = (): string | null => (env.RESUME_PATH ? basename(env.RESUME_PATH) : null);

/** Settings that must be fixed before real emails go out (shown in the review screen). */
export function sendingSetupIssues(): string[] {
  const issues: string[] = [];
  if (!env.SENDER_NAME || env.SENDER_NAME === EXAMPLE_SENDER_NAME) issues.push('SENDER_NAME in .env is still "Your Name"; emails are signed with it.');
  if (!env.GITHUB_PROFILE_URL || EXAMPLE_GITHUB_URL.test(env.GITHUB_PROFILE_URL)) {
    issues.push('GITHUB_PROFILE_URL in .env still points to the example profile.');
  }
  if (!resumeFile()) issues.push(`No resume at ${env.RESUME_PATH ?? '(RESUME_PATH not set)'}; add your PDF there or change RESUME_PATH.`);
  const missingMail = (['GMAIL_USER', 'GMAIL_APP_PASSWORD'] as const).filter((key) => !env[key]);
  if (missingMail.length > 0) issues.push(`${missingMail.join(' and ')} not set in .env (only needed to send).`);
  return issues;
}
