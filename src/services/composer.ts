import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { env } from '../config/env.js';
import { BUSINESS_WORDS_REGEX } from '../config/keywords.js';
import type { Company, Lead, Prisma } from '../db/client.js';
import { shortCompanyName, stripHonorifics } from '../utils/normalize.js';
import { isMailboxWithSuffix, isRoleWord } from './emailExtractor.js';
import { topServiceOrTech } from './personalizer.js';
import { loadProjects, pickProject, projectLine, PROJECTS_FILE, type Project, type ProjectCompany, type ProjectMatch } from './projects.js';
import { loadTemplate, renderTemplate, type RenderedTemplate, type Template, type TemplateName } from './template.js';

/** Greeting when the contact's first name isn't known: "Hi there,". */
export const GREETING_FALLBACK = 'there';

/** .env.example values that would otherwise go out in real emails. */
const EXAMPLE_SENDER_NAME = 'Your Name';
const EXAMPLE_GITHUB_URL = /github\.com\/your-username/i;
const EXAMPLE_GMAIL_USER = 'you@gmail.com';

/**
 * The first name to greet, or null when the stored name isn't safely a person's first name: initials
 * ("R Sharma"), mailbox words saved by older versions ("Grow", "Sales Kr") or business names.
 */
export function firstNameFor(name: string | null | undefined): string | null {
  const first = name ? stripHonorifics(name).split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') : undefined;
  if (!first || first.length < 2) return null;
  if (isRoleWord(first) || BUSINESS_WORDS_REGEX.test(first) || isMailboxWithSuffix(first.toLowerCase())) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** The company fields an email can use (select these when loading a lead to email). */
export const EMAIL_COMPANY_SELECT = {
  name: true,
  techStack: true,
  matchedKeywords: true,
  description: true,
  homepageText: true,
  pitch: true,
  openRole: true,
} satisfies Prisma.CompanySelect;

export interface EmailParts {
  lead: Pick<Lead, 'name' | 'personalizedLine'>;
  company: (Pick<Company, 'name'> & Partial<ProjectCompany & AskedFor>) | null;
}

// ─── What the email asks for ────────────────────────────────────────────────

/** An internship (templates/initial.md...) or a full-time job (templates/job-*.md). */
export const PITCHES = ['job', 'internship'] as const;
export type Pitch = (typeof PITCHES)[number];

/** What a company is asked for, and the opening it posted. */
type AskedFor = Pick<Company, 'pitch' | 'openRole'>;
type MaybeCompany<K extends keyof AskedFor> = Partial<Pick<AskedFor, K>> | null | undefined;

/** The role a job email names when the company's opening isn't known. */
export const DEFAULT_ROLE = 'Backend engineer';
/** A job email's subject without a posted opening: "Backend engineering roles at Acme", not a role they never posted. */
const DEFAULT_ROLE_WANTED = 'Backend engineering roles';

const JOB_TEMPLATES: Partial<Record<TemplateName, TemplateName>> = {
  initial: 'job-initial',
  followup1: 'job-followup1',
  followup2: 'job-followup2',
};

const asksForJob = (company: MaybeCompany<'pitch'>): boolean => company?.pitch === 'job';

/** The template of this step for this company: templates/job-*.md when you asked it for a job. */
export const templateFor = (type: TemplateName, company: MaybeCompany<'pitch'>): TemplateName =>
  (asksForJob(company) && JOB_TEMPLATES[type]) || type;

const openRole = (company: MaybeCompany<'openRole'>): string | null => company?.openRole?.trim() || null;

/** The sentence of a job email about the role: the opening it posted, or the work you're after. */
export function roleLine(company: MaybeCompany<'openRole'>): string {
  const role = openRole(company);
  return role ? `I'd like to apply for the ${role} role.` : "I'd like to join your team as a backend engineer.";
}

/** What a job email's subject asks about: "Backend Engineer (Node.js) role", or the work you're after. */
export function roleWanted(company: MaybeCompany<'openRole'>): string {
  const role = openRole(company);
  return role ? `${role} role` : DEFAULT_ROLE_WANTED;
}

// ─── Values ─────────────────────────────────────────────────────────────────

const projectFacts = (company: EmailParts['company']): ProjectCompany => ({
  techStack: company?.techStack ?? [],
  matchedKeywords: company?.matchedKeywords ?? [],
  description: company?.description ?? null,
  homepageText: company?.homepageText ?? null,
});

/** The project an email to this company mentions (null without projects). */
export const projectFor = (company: EmailParts['company'], projects: readonly Project[]): ProjectMatch =>
  pickProject(projects, projectFacts(company));

/** The values about you that every template can use. */
const senderValues = () => ({
  senderName: env.SENDER_NAME ?? null,
  senderFirstName: env.SENDER_NAME?.trim().split(/\s+/)[0] ?? null,
  githubUrl: env.GITHUB_PROFILE_URL ?? null,
});

/** Every value a template can use. {{projectLine}} needs your projects (templates/projects.json). */
export function templateValues({ lead, company }: EmailParts, projects: readonly Project[] | null = null): Record<string, string | null> {
  return {
    firstName: firstNameFor(lead.name) ?? GREETING_FALLBACK,
    company: company ? shortCompanyName(company.name) : null,
    personalizedLine: lead.personalizedLine,
    projectLine: projects ? projectLine(projectFor(company, projects)) : null,
    role: openRole(company) ?? DEFAULT_ROLE,
    roleWanted: roleWanted(company),
    roleLine: roleLine(company),
    graduation: env.GRADUATION ?? null,
    ...senderValues(),
  };
}

const HINTS: Record<string, string> = {
  company: 'this contact has no company',
  personalizedLine: 'run `npm run personalize` or write one when reviewing',
  projectLine: `describe your projects in ${PROJECTS_FILE}`,
  senderName: 'set SENDER_NAME in .env',
  senderFirstName: 'set SENDER_NAME in .env',
  githubUrl: 'set GITHUB_PROFILE_URL in .env',
  graduation: 'set GRADUATION in .env, e.g. "May 2027"',
};

export const usesPlaceholder = (template: Template, name: string): boolean =>
  new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(`${template.subject ?? ''}\n${template.body}`);

/** Renders this step's template for a lead (its job version when you asked the company for a job); throws a TemplateError naming what's missing. */
export async function composeEmail(type: TemplateName, parts: EmailParts): Promise<RenderedTemplate> {
  const template = await loadTemplate(templateFor(type, parts.company));
  const projects = usesPlaceholder(template, 'projectLine') ? await loadProjects() : null;
  return renderTemplate(template, templateValues(parts, projects), HINTS);
}

/** The email around a lead's opening line, as the review card shows it. */
export interface LineContext {
  /** From after the greeting up to the line: "I'm Vedant, a final-year ... internship." */
  before: string;
  /** The rest of the line's paragraph and the paragraph after it (the project sentences). */
  after: string;
}

const GREETING_MARK = '\u0001';
const LINE_MARK = '\u0002';

/** null when the template has no {{personalizedLine}} or can't be rendered for this lead yet. */
export function lineContext(template: Template, parts: EmailParts, projects: readonly Project[] | null): LineContext | null {
  if (!usesPlaceholder(template, 'personalizedLine')) return null;
  let text: string;
  try {
    const values = { ...templateValues(parts, projects), firstName: GREETING_MARK, personalizedLine: LINE_MARK };
    text = renderTemplate(template, values, HINTS).text;
  } catch {
    return null;
  }
  const [head = '', tail = ''] = text.split(LINE_MARK);
  // The card edits the greeting ("Hi <name>,") itself: keep only what follows the greeting's line.
  const greeting = head.indexOf(GREETING_MARK);
  const greetingLineEnd = greeting >= 0 ? head.indexOf('\n', greeting) : -1;
  const before = greeting < 0 ? head : greetingLineEnd >= 0 ? head.slice(greetingLineEnd) : '';
  const [rest = '', next = ''] = tail.split(/\n{2,}/);
  return {
    before: before.replaceAll(GREETING_MARK, '').trim(),
    after: [rest.trim(), next.trim()].filter(Boolean).join('\n\n').replaceAll(GREETING_MARK, ''),
  };
}

/** LinkedIn's limit for the note on a connection request from a free account (Premium allows 300). */
export const LINKEDIN_NOTE_LIMIT = 200;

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
    ...senderValues(),
  };
  return renderTemplate(template, values, HINTS).text.replace(/\s*\n\s*/g, ' ');
}

/**
 * Absolute path of the resume to attach, or null when RESUME_PATH isn't set or the file isn't there. A job
 * email attaches JOB_RESUME_PATH when it's set.
 */
export function resumeFile(company?: MaybeCompany<'pitch'>): string | null {
  const setting = (asksForJob(company) ? env.JOB_RESUME_PATH : undefined) ?? env.RESUME_PATH;
  const file = setting ? resolve(setting) : null;
  return file && existsSync(file) ? file : null;
}

/**
 * The name recipients see on the resume: "Vedant_Patil_Resume.pdf" instead of yet another "resume.pdf"
 * in their downloads. The file on disk keeps its name.
 */
export function resumeFileName(senderName: string | null | undefined, resumePath: string): string {
  const name = senderName?.trim() && senderName.trim() !== EXAMPLE_SENDER_NAME ? senderName.trim() : null;
  if (!name) return basename(resumePath);
  return `${name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '')}_Resume${extname(resumePath) || '.pdf'}`;
}

/** The resume to attach to first emails: where it is and the name it's sent under (null without one). */
export function resumeAttachment(company?: MaybeCompany<'pitch'>): { path: string; filename: string } | null {
  const path = resumeFile(company);
  return path ? { path, filename: resumeFileName(env.SENDER_NAME, path) } : null;
}

/** Settings that must be fixed before real emails go out (shown in the review screen, checked before sending). */
export async function sendingSetupIssues(): Promise<string[]> {
  const issues: string[] = [];
  if (!env.SENDER_NAME || env.SENDER_NAME === EXAMPLE_SENDER_NAME) issues.push('SENDER_NAME in .env is still "Your Name"; emails are signed with it.');
  if (!env.GITHUB_PROFILE_URL || EXAMPLE_GITHUB_URL.test(env.GITHUB_PROFILE_URL)) {
    issues.push('GITHUB_PROFILE_URL in .env still points to the example profile.');
  }
  if (!resumeFile()) issues.push(`No resume at ${env.RESUME_PATH ?? '(RESUME_PATH not set)'}; add your PDF there or change RESUME_PATH.`);
  const initial = await loadTemplate('initial').catch(() => null);
  if (initial && usesPlaceholder(initial, 'projectLine')) {
    try {
      const projects = await loadProjects();
      if (projects.some((p) => EXAMPLE_GITHUB_URL.test(p.url ?? ''))) issues.push(`${PROJECTS_FILE} still links an example repository.`);
    } catch (error) {
      issues.push((error as Error).message);
    }
  }
  if (env.JOB_RESUME_PATH && !resumeFile({ pitch: 'job' })) issues.push(`No resume at JOB_RESUME_PATH (${env.JOB_RESUME_PATH}): add it there, or remove the setting to attach RESUME_PATH's.`);
  if (!env.GRADUATION) issues.push('GRADUATION is not set in .env (e.g. "May 2027"); job emails to companies you add need it.');
  const missingMail = (['GMAIL_USER', 'GMAIL_APP_PASSWORD'] as const).filter((key) => !env[key]);
  if (env.GMAIL_USER === EXAMPLE_GMAIL_USER) issues.push('GMAIL_USER in .env is still the example address.');
  if (missingMail.length > 0) issues.push(`${missingMail.join(' and ')} not set in .env (only needed to send).`);
  return issues;
}
