import { prisma, Prisma } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { env } from '../config/env.js';
import { FIELD_KEYS, fieldFor } from '../config/fields/index.js';
import { activeField, asProfile, EMPTY_PROFILE, profile, profileSaved, profileSchema, setActiveProfile, type Profile } from './activeProfile.js';
import { setSendingPaused } from './appSettings.js';
import { HINTS, templateFor, templateValues } from './composer.js';
import { openingLine } from './personalizer.js';
import { parseTemplate, renderTemplate, TEMPLATE_NAMES, templateFile, type TemplateName } from './template.js';

const log = createLogger('profile');

const PROFILE = 'profile';

/** Reads the saved profile, so what another computer changed counts here too. */
export async function loadProfile(): Promise<Profile> {
  const row = await prisma.appSetting.findUnique({ where: { key: PROFILE } });
  if (!row) {
    setActiveProfile(EMPTY_PROFILE, false);
    return EMPTY_PROFILE;
  }
  const parsed = profileSchema.safeParse(row.value);
  if (!parsed.success) {
    throw new UserError(`The saved profile can't be read (${describeIssues(parsed.error.issues)}). Fill in the Setup page again.`);
  }
  setActiveProfile(parsed.data);
  return parsed.data;
}

const describeIssues = (issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) =>
  issues.map((issue) => `${issue.path.map(String).join('.') || 'profile'}: ${issue.message}`).join('; ');

const isTemplateName = (name: string): name is TemplateName => (TEMPLATE_NAMES as readonly string[]).includes(name);

/** Reads what the Setup page (or `npm run profile -- --import`) sends, and says what's missing. */
export function parseProfile(input: unknown): Profile {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) throw new UserError(describeIssues(parsed.error.issues));
  const value = parsed.data;
  const missing = [
    ...(value.role ? [] : ['the kind of work']),
    ...(value.jobTitle ? [] : ['the job title']),
    ...(value.intro ? [] : ['who you are']),
    ...(value.field === 'custom' && !value.custom.name ? ["your field's name"] : []),
    ...(value.field === 'custom' && value.custom.siteWords.length === 0 ? ['words their websites use'] : []),
    ...(value.field === 'custom' && value.custom.nameWords.length === 0 ? ['words in their names'] : []),
  ];
  if (missing.length > 0) throw new UserError(`Still needed: ${missing.join(', ')}.`);
  for (const [name, source] of Object.entries(value.templates)) {
    if (!isTemplateName(name)) throw new UserError(`"${name}" isn't one of the templates (${TEMPLATE_NAMES.join(', ')}).`);
    parseTemplate(name, source); // throws with what to fix
  }
  return value;
}

/** What decides which companies fit: a change here makes every score and verdict stale. */
const targeting = ({ field, custom }: Profile) => JSON.stringify(field === 'custom' ? [field, custom] : [field]);

/** Whether saving this would start over with another kind of company. */
export const changesField = (next: Profile): boolean => targeting(next) !== targeting(profile());

export async function saveProfile(next: Profile): Promise<void> {
  const value = next as unknown as Prisma.InputJsonValue;
  await prisma.appSetting.upsert({ where: { key: PROFILE }, create: { key: PROFILE, value }, update: { value } });
  setActiveProfile(next);
}

/** Companies scored for the current field, and approved emails, that changing it starts over with. */
export async function fieldChangeCost(): Promise<{ scored: number; approved: number }> {
  const [scored, approved] = await Promise.all([
    prisma.company.count({ where: { enrichedAt: { not: null } } }),
    prisma.lead.count({ where: { status: 'READY' } }),
  ]);
  return { scored, approved };
}

/**
 * Saves a profile for another field. Sending is paused (you resume it), approved emails that haven't
 * gone out return to Review, and every company waits to be scored again for the new field. Emails
 * already sent, their follow-up state and replies stay as they are; so do lines you wrote yourself.
 */
export async function switchField(next: Profile): Promise<void> {
  const before = activeField().label;
  await setSendingPaused(true); // first: nothing may go out half-switched
  await prisma.$transaction([
    prisma.appSetting.upsert({
      where: { key: PROFILE },
      create: { key: PROFILE, value: next as unknown as Prisma.InputJsonValue },
      update: { value: next as unknown as Prisma.InputJsonValue },
    }),
    prisma.lead.updateMany({ where: { status: 'READY' }, data: { status: 'NEW', reviewedAt: null } }),
    prisma.lead.updateMany({
      where: { status: 'NEW', OR: [{ lineSource: null }, { lineSource: { not: 'MANUAL' } }] },
      data: { personalizedLine: null, lineSource: null },
    }),
    prisma.company.updateMany({
      where: { enrichedAt: { not: null } },
      data: { enrichedAt: null, score: 0, fitScore: 0, scoreBreakdown: Prisma.DbNull, productName: null, companyType: null, openings: Prisma.DbNull, matchedKeywords: [] },
    }),
  ]);
  setActiveProfile(next);
  log.info(`Field changed from ${before} to ${activeField().label}; sending is paused`);
}

/** The email a company would get with this profile, before it's saved: a made-up company, the field's kind of opening line. */
export async function previewProfile(next: Profile): Promise<{ subject: string | null; text: string }> {
  const name = asProfile(next, () => templateFor('initial', null));
  const source = next.templates[name] ?? (await templateFile(name));
  return asProfile(next, () => {
    const company = { name: 'Acme', openRole: null };
    const lead = { name: 'Priya', personalizedLine: openingLine(company, activeField().line.examples[0]!) };
    const values = { ...templateValues({ lead, company }, next.samples), ...(env.SENDER_NAME ? {} : { senderName: 'Your Name', senderFirstName: 'You' }) };
    const { subject, text } = renderTemplate(parseTemplate(name, source), values, HINTS);
    return { subject, text };
  });
}

/** Everything the Setup page shows. */
export async function setupView() {
  const saved = await loadProfile();
  const shipped = await Promise.all(TEMPLATE_NAMES.map(async (name) => [name, await templateFile(name)] as const));
  return {
    saved: profileSaved(),
    profile: saved,
    senderName: env.SENDER_NAME ?? null,
    /** Templates as shipped, to start an edit from or go back to. */
    templates: Object.fromEntries(shipped),
    fields: FIELD_KEYS.map((key) => {
      const { label, companies, defaults, experimental } = fieldFor(key, { name: '', siteWords: [], nameWords: [] });
      return key === 'custom'
        ? { key, label: 'Something else', companies: '', defaults: { role: '', jobTitle: '', intro: '' }, experimental }
        : { key, label, companies, defaults, experimental };
    }),
  };
}
