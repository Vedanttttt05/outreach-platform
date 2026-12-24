import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { env } from '../config/env.js';
import { notFirstName } from '../config/fields/shared.js';
import { isFirstName } from '../config/firstNames.js';
import { BUSINESS_WORDS_REGEX, GENERIC_MAILBOXES, HIRING_MAILBOXES, PAGE_WORDS, PAGE_WORDS_AND_NAMES, PLACE_MAILBOXES } from '../config/keywords.js';
import type { Company, Lead, Prisma } from '../db/client.js';
import { shortCompanyName, stripHonorifics } from '../utils/normalize.js';
import { isMailboxWithSuffix, isRoleWord } from './emailExtractor.js';
import { activeField, githubUrl, graduation, PITCHES, profile, profileSaved, type Pitch } from './activeProfile.js';
import { fallbackWork, topServiceOrTech } from './personalizer.js';
import { loadProjects, pickProject, projectLine, type Project, type ProjectCompany, type ProjectMatch } from './projects.js';
import { loadTemplate, OMIT, renderTemplate, type RenderedTemplate, type Template, type TemplateName } from './template.js';
import { article, jobNoun, linksLine, plural, upperFirst } from './wording.js';

/** Greeting when it isn't certain what the contact's first name is: "Hi there,". */
export const GREETING_FALLBACK = 'there';

/** .env.example values that would otherwise go out in real emails. */
export const EXAMPLE_SENDER_NAME = 'Your Name';
const EXAMPLE_GITHUB_URL = /github\.com\/your-username/i;
export const EXAMPLE_GMAIL_USER = 'you@gmail.com';

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The first word of a name, without "Dr." and the like. Null when it's only an initial ("R Sharma"). */
function firstWord(name: string | null | undefined): string | null {
  const first = name ? stripHonorifics(name).split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') : undefined;
  return first && first.length > 1 ? capitalized(first) : null;
}

/**
 * The first name in a stored name, or null when it can't be one: initials, mailbox words saved by older versions
 * ("Grow", "Sales Kr"), business names, abbreviations ("ACME Limited"). What's left can still be any word: greetedName
 * decides about the greeting.
 */
export function firstNameFor(name: string | null | undefined): string | null {
  const first = firstWord(name);
  if (!first) return null;
  const isWord = isRoleWord(first) || BUSINESS_WORDS_REGEX.test(first) || isMailboxWithSuffix(first.toLowerCase()) || notFirstName(first);
  const inCapitals = first.length > 2 && first === first.toUpperCase();
  if ((isWord || inCapitals) && !isFirstName(first)) return null;
  return inCapitals ? capitalized(first.toLowerCase()) : first;
}

/** What the greeting depends on. A name that came without an address (LinkedIn) has no `email`. */
export type GreetedContact = Pick<Lead, 'name'> & Partial<Pick<Lead, 'email' | 'emailSource' | 'nameByHand'>>;

/** "Deshmane Asha" for deshmane.asha@: the address again, not a name somebody gave. (A NAME_PATTERN address was made from the name.) */
function readOffAddress({ name, email, emailSource }: GreetedContact): boolean {
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).join(' ');
  return emailSource !== 'NAME_PATTERN' && !!name && !!email && words(name) === words(email.slice(0, email.indexOf('@')));
}

/** The words of a name, to compare them: "What’s Next" -> whats, next. "Zoë-Marie" -> zoe, marie. */
const plainWords = (text: string) => text.normalize('NFKD').toLowerCase().replace(/['’\p{M}]/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const NAMES_TOO = new Set(PAGE_WORDS_AND_NAMES);
const TEAM_OR_PAGE_WORDS = new Set([
  ...PAGE_WORDS,
  // Up to three letters can be somebody's initials ("Rohan CS"), and a place is where they work ("Asha Kale Pune").
  ...[...GENERIC_MAILBOXES, ...HIRING_MAILBOXES].filter((word) => word.length > 3 && !PLACE_MAILBOXES.includes(word) && !NAMES_TOO.has(word)),
]);
const isTeamOrPageWord = (word: string) => TEAM_OR_PAGE_WORDS.has(word) || (word.endsWith('s') && TEAM_OR_PAGE_WORDS.has(word.slice(0, -1)));

/** "Acme Team", "Our Story", "Read More". */
const isTeamOrPage = (words: readonly string[]) => words.some(isTeamOrPageWord) || words.every((word) => NAMES_TOO.has(word));

/** The name starts with the company's own, however the two are written: "Acme Bikes" at ACME Technologies. */
function startsWithCompany(words: readonly string[], company: Pick<Company, 'name'>): boolean {
  const full = plainWords(shortCompanyName(company.name));
  // People leave out what every company calls itself. But "Asha Kale" at Asha Infotech is a person.
  const trade = full.findIndex((word, i) => i > 0 && (isRoleWord(word) || BUSINESS_WORDS_REGEX.test(word)));
  const short = trade > 1 || (trade === 1 && !isFirstName(full[0]!)) ? full.slice(0, trade) : full;
  const starts = words.map((_, i) => words.slice(0, i + 1).join(''));
  return starts.includes(full.join('')) || starts.includes(short.join(''));
}

/**
 * The first name this contact at `company` is greeted with, in every email, or null for "Hi there,". A wrong name is worse
 * than none ("Hi Enq," for enq@), so it has to be surely a person's:
 * - you typed it, or
 * - it isn't a team, a page or the company itself ("Acme Team", "Our Story"), and
 *   - it's a common first name (config/firstNames.ts), or
 *   - it came with a surname from somewhere else than the address: "Tejomayee Rao" on the team page.
 */
export function greetedName(contact: GreetedContact, company: Pick<Company, 'name'> | null): string | null {
  if (contact.nameByHand) return firstWord(contact.name);
  const first = firstNameFor(contact.name);
  if (!first) return null;
  const name = stripHonorifics(contact.name!);
  const words = plainWords(name);
  if (isTeamOrPage(words) || (company && startsWithCompany(words, company))) return null;
  if (isFirstName(first)) return first;
  const hasSurname = name.split(/\s+/).slice(1).some((word) => !isRoleWord(word));
  return hasSurname && !readOffAddress(contact) ? first : null;
}

/** The name on the email's "To" line, left out under the same rule: "Enq <enq@acme.in>" looks just as odd. */
export const recipientName = (contact: GreetedContact, company: Pick<Company, 'name'> | null): string | null => (greetedName(contact, company) ? contact.name : null);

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
  lead: GreetedContact & Pick<Lead, 'personalizedLine'>;
  company: (Pick<Company, 'name'> & Partial<ProjectCompany & AskedFor>) | null;
}

// ─── What the email asks for ────────────────────────────────────────────────

export { PITCHES, type Pitch };

/** What a company is asked for, and the opening it posted. */
type AskedFor = Pick<Company, 'pitch' | 'openRole'>;
type MaybeCompany<K extends keyof AskedFor> = Partial<Pick<AskedFor, K>> | null | undefined;

/** What a job email's subject asks about without a posted opening: "Backend engineering roles at Acme", not a role they never posted. */
const rolesWanted = () => `${upperFirst(profile().jobTitle.replace(/\bengineer$/i, 'engineering'))} roles`;

const JOB_TEMPLATES: Partial<Record<TemplateName, TemplateName>> = {
  initial: 'job-initial',
  followup1: 'job-followup1',
  followup2: 'job-followup2',
};

const asksForJob = (company: MaybeCompany<'pitch'>): boolean => (company?.pitch ?? profile().ask) === 'job';

/** The template of this step for this company: templates/job-*.md when you ask it for a job (by default, or this one). */
export const templateFor = (type: TemplateName, company: MaybeCompany<'pitch'>): TemplateName =>
  (asksForJob(company) && JOB_TEMPLATES[type]) || type;

const openRole = (company: MaybeCompany<'openRole'>): string | null => company?.openRole?.trim() || null;

/** The sentence of a job email about the role: the opening it posted, or the work you're after. */
export function roleLine(company: MaybeCompany<'openRole'>): string {
  const role = openRole(company);
  return role ? `I'd like to apply for the ${role} role.` : `I'd like to join your team as ${article(profile().jobTitle)}.`;
}

/** What a job email's subject asks about: "Backend Engineer (Node.js) role", or the work you're after. */
export function roleWanted(company: MaybeCompany<'openRole'>): string {
  const role = openRole(company);
  return role ? `${role} role` : rolesWanted();
}

// ─── Values ─────────────────────────────────────────────────────────────────

const projectFacts = (company: EmailParts['company']): ProjectCompany => ({
  name: company?.name ?? null,
  techStack: company?.techStack ?? [],
  matchedKeywords: company?.matchedKeywords ?? [],
  description: company?.description ?? null,
  homepageText: company?.homepageText ?? null,
});

/** The project an email to this company mentions (null without projects). */
export const projectFor = (company: EmailParts['company'], projects: readonly Project[]): ProjectMatch | null =>
  pickProject(projects, projectFacts(company));

/** The values about you that every template can use. */
const senderValues = () => ({
  senderName: env.SENDER_NAME ?? null,
  intro: profile().intro,
  senderFirstName: env.SENDER_NAME?.trim().split(/\s+/)[0] ?? null,
  githubUrl: githubUrl(),
  linksLine: linksLine({ ...profile().links, github: githubUrl() ?? undefined }),
});

/** How your profile's role and job title read in each sentence. Empty until Setup is filled in, which stops emails from going out. */
function askValues() {
  const { role, jobTitle, intro } = profile();
  const when = graduation();
  const noun = jobTitle ? jobNoun(jobTitle) : '';
  return {
    roleName: role,
    roleTitle: upperFirst(role),
    internship: role && article(`${role} internship`),
    intern: role && article(`${role} intern`),
    jobNoun: noun && article(noun),
    jobNounPlural: noun && plural(noun),
    jobIntro: intro && when ? `${intro} graduating in ${when}` : intro,
    availability: when
      ? "I can start full-time once I graduate, and I could join earlier as an intern if that helps. I'm also happy to do a take-home task first."
      : "I'm happy to do a short call or a take-home task first.",
  };
}

type Values = Record<string, string | null | typeof OMIT>;

/** Every value a template can use. {{projectLine}} is left out when you listed no work. */
export function templateValues({ lead, company }: EmailParts, projects: readonly Project[] | null = null): Values {
  const match = projects ? projectFor(company, projects) : null;
  return {
    firstName: greetedName(lead, company) ?? GREETING_FALLBACK,
    company: company ? shortCompanyName(company.name) : null,
    personalizedLine: lead.personalizedLine,
    projectLine: projects ? (match ? projectLine(match) : OMIT) : null,
    role: openRole(company) ?? upperFirst(profile().jobTitle),
    roleWanted: roleWanted(company),
    roleLine: roleLine(company),
    graduation: graduation(),
    ...askValues(),
    ...senderValues(),
  };
}

export const HINTS: Record<string, string> = {
  company: 'this contact has no company',
  personalizedLine: 'run `npm run personalize` or write one when reviewing',
  senderName: 'add your name on the Setup page',
  senderFirstName: 'add your name on the Setup page',
  githubUrl: 'add your GitHub link on the Setup page',
  graduation: 'say when you graduate on the Setup page, e.g. "May 2027"',
  ...Object.fromEntries(
    ['intro', 'jobIntro', 'roleName', 'roleTitle', 'internship', 'intern', 'jobNoun', 'jobNounPlural', 'role'].map((key) => [key, 'fill in the Setup page']),
  ),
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
 * templates/linkedin.md for a company: {{work}} is what it does ("works on Node.js projects"), {{topic}} the most specific tech or service on its site,
 * {{firstName}} the person's first name when known ("there" otherwise; edit it before sending).
 */
export function linkedinNote(template: Template, company: LinkedinNoteCompany, personName: string | null = null): string {
  const values = {
    firstName: greetedName({ name: personName }, company) ?? GREETING_FALLBACK,
    company: shortCompanyName(company.name),
    topic: topServiceOrTech(company),
    work: fallbackWork(company),
    ...senderValues(),
    ...askValues(),
    linkedinAsk: asksForJob(null) ? `Are you hiring ${plural(jobNoun(profile().jobTitle))}?` : `Are you open to ${article(`${profile().role} intern`)}?`,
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
  if (!profileSaved()) issues.push('Say who you are and the work you want on the Setup page.');
  if (!env.SENDER_NAME || env.SENDER_NAME === EXAMPLE_SENDER_NAME) issues.push('Add your name on the Setup page: emails are signed with it.');
  if (EXAMPLE_GITHUB_URL.test(githubUrl() ?? '')) issues.push('Your GitHub link is still the example one: change it on the Setup page.');
  if (!resumeFile()) issues.push(`No resume${env.RESUME_PATH ? ` at ${env.RESUME_PATH}` : ' yet'}: upload your PDF on the Setup page.`);
  const initial = await loadTemplate('initial').catch(() => null);
  if (initial && usesPlaceholder(initial, 'projectLine')) {
    try {
      const projects = await loadProjects();
      if (projects.some((p) => EXAMPLE_GITHUB_URL.test(p.url ?? ''))) issues.push('One of your work samples still links an example repository.');
    } catch (error) {
      issues.push((error as Error).message);
    }
  }
  if (env.JOB_RESUME_PATH && !resumeFile({ pitch: 'job' })) issues.push(`No resume at JOB_RESUME_PATH (${env.JOB_RESUME_PATH}): add it there, or remove the setting to attach RESUME_PATH's.`);
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD || env.GMAIL_USER === EXAMPLE_GMAIL_USER) issues.push('Connect Gmail on the Setup page (only needed to send).');
  return issues;
}
