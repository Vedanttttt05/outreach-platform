import { prisma, Prisma } from '../db/client.js';
import { UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { activeField, EMPTY_PROFILE, profile, profileSaved, profileSchema, setActiveProfile, type Profile } from './activeProfile.js';
import { setSendingPaused } from './appSettings.js';
import { parseTemplate, TEMPLATE_NAMES, type TemplateName } from './template.js';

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
      data: { enrichedAt: null, score: 0, fitScore: 0, scoreBreakdown: Prisma.DbNull, productName: null, matchedKeywords: [] },
    }),
  ]);
  setActiveProfile(next);
  log.info(`Field changed from ${before} to ${activeField().label}; sending is paused`);
}

export { profileSaved };
