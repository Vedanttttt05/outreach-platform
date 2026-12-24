import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ImapFlow } from 'imapflow';
import { checkSettings, env, isGivenOutside, type SetupSetting } from '../config/env.js';
import { GMAIL_IMAP } from '../config/sending.js';
import { prisma } from '../db/client.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { profileSaved } from './activeProfile.js';
import { EXAMPLE_GMAIL_USER, EXAMPLE_SENDER_NAME, resumeAttachment, resumeFile } from './composer.js';
import { verifySmtp } from './mailer.js';
import { ollamaStatus } from './ollama.js';
import { wakeOutbox } from './outbox.js';

// The settings only this computer has (Gmail login, your name, the resume file), filled in on the Setup page
// and kept in .env. They never go to the database, and the password never goes back to the browser.

const ENV_FILE = '.env';
export const MAX_RESUME_MB = 10;
/** Where uploaded resumes go: data/ stays out of git. */
const RESUME_FILES = { internship: './data/resume.pdf', job: './data/job-resume.pdf' } as const;
export type ResumeKind = keyof typeof RESUME_FILES;

/** .env with these settings changed: every other line, comment and line ending stays as it was. */
export function withSettings(source: string, values: Partial<Record<SetupSetting, string>>): string {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  let lines = source === '' ? [] : source.replace(/\r?\n$/, '').split(/\r?\n/);
  for (const [key, value] of Object.entries(values)) {
    if (/["\r\n]/.test(value)) throw new UserError(`${key} can't contain a double quote or a line break.`);
    const line = `${key}=${/^[\w@./:+-]*$/.test(value) ? value : `"${value}"`}`;
    const isKey = (l: string) => new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`).test(l);
    const at = lines.findIndex(isKey);
    if (at === -1) lines.push(line);
    else lines = lines.map((l, i) => (i === at ? line : l)).filter((l, i) => i === at || !isKey(l));
  }
  return lines.join(eol) + eol;
}

/** Saves settings to .env and uses them at once. */
export async function saveSettings(values: Partial<Record<SetupSetting, string>>): Promise<void> {
  if (process.env.COLD_EMAIL_NO_DOTENV) throw new UserError('This copy runs without a .env file, so settings can’t be saved.');
  const outside = (Object.keys(values) as SetupSetting[]).filter(isGivenOutside);
  if (outside.length > 0) throw new UserError(`${outside.join(', ')} is set as an environment variable on this computer, which wins over .env: change it there.`);
  const next = withSettings(existsSync(ENV_FILE) ? await readFile(ENV_FILE, 'utf8') : '', values);
  const apply = checkSettings(values); // throws on a value that isn't valid, before anything is written
  // Written whole, then swapped in: a crash halfway can't leave half a file.
  await writeFile(`${ENV_FILE}.new`, next, { mode: 0o600 });
  await rename(`${ENV_FILE}.new`, ENV_FILE);
  apply();
  wakeOutbox(); // it may send again now, or in another way
}

/** Logs in to Gmail for sending and for reading replies. Sends nothing. Throws with what to do about it. */
export async function testGmail(user: string, appPassword: string): Promise<void> {
  const client = new ImapFlow({ ...GMAIL_IMAP, auth: { user, pass: appPassword }, logger: false });
  const readable = client.connect().then(() => client.logout());
  const results = await Promise.allSettled([verifySmtp({ user, appPassword }), readable]);
  const failed = results.find((result) => result.status === 'rejected');
  if (!failed) return;
  const { reason } = failed as PromiseRejectedResult;
  const details = `${errorMessage(reason)} ${(reason as { responseText?: string }).responseText ?? ''} ${(reason as { code?: string }).code ?? ''}`;
  if ((reason as { authenticationFailed?: boolean }).authenticationFailed || /EAUTH|auth|credential|password|535|534/i.test(details)) {
    throw new UserError('Gmail refused this login. Use a 16-letter app password, not your normal one: turn on 2-Step Verification, then make one at myaccount.google.com/apppasswords.');
  }
  throw new UserError(`Couldn't reach Gmail (${errorMessage(reason)}). Check the internet connection, then try again; some networks block mail.`);
}

/** Saves the Gmail account once a login with it works. An empty password keeps the saved one. */
export async function connectGmail(user: string, password: string): Promise<void> {
  const appPassword = password.replace(/\s+/g, '') || (user === env.GMAIL_USER ? env.GMAIL_APP_PASSWORD : undefined);
  if (!appPassword) throw new UserError('Enter the app password for this Gmail account.');
  await testGmail(user, appPassword);
  await saveSettings({ GMAIL_USER: user, GMAIL_APP_PASSWORD: appPassword });
}

/** Saves an uploaded resume and attaches it from the next email on. */
export async function saveResume(kind: ResumeKind, data: Buffer): Promise<void> {
  if (data.length === 0) throw new UserError('The file is empty.');
  if (!data.subarray(0, 1024).includes('%PDF-')) throw new UserError('That isn’t a PDF. Export your resume as a PDF and upload that.');
  const file = RESUME_FILES[kind];
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.new`, data);
  await rename(`${file}.new`, file);
  await saveSettings(kind === 'job' ? { JOB_RESUME_PATH: file } : { RESUME_PATH: file });
}

const realName = () => (env.SENDER_NAME && env.SENDER_NAME !== EXAMPLE_SENDER_NAME ? env.SENDER_NAME : null);
const realGmail = () => (env.GMAIL_USER && env.GMAIL_USER !== EXAMPLE_GMAIL_USER ? env.GMAIL_USER : null);

/** What the Setup page shows of these settings, and what's still to do before the first email. */
export async function settingsView() {
  const [cities, scored, ollama] = await Promise.all([
    prisma.city.count({ where: { active: true } }),
    prisma.company.count({ where: { enrichedAt: { not: null } } }),
    ollamaStatus(),
  ]);
  const gmail = realGmail();
  const connected = gmail !== null && Boolean(env.GMAIL_APP_PASSWORD);
  const job = env.JOB_RESUME_PATH ? resumeAttachment({ pitch: 'job' }) : null;
  const steps = [
    { key: 'profile', label: 'Say who you are and what you want', done: profileSaved() },
    { key: 'name', label: 'Add your name', done: realName() !== null },
    { key: 'resume', label: 'Add your resume', done: resumeFile({ pitch: 'internship' }) !== null },
    { key: 'gmail', label: 'Connect Gmail', done: connected },
    { key: 'city', label: 'Add a city to search in', done: cities > 0 },
    { key: 'companies', label: 'Find and score companies', done: scored > 0 },
    { key: 'ollama', label: 'Run Ollama for better opening lines', done: ollama.problem === null, optional: true, note: ollama.problem },
    { key: 'live', label: 'Switch on real sending', done: !env.DRY_RUN },
  ];
  return {
    name: realName(),
    gmail: { user: gmail, passwordSaved: Boolean(env.GMAIL_APP_PASSWORD), connected },
    resume: { internship: resumeAttachment({ pitch: 'internship' })?.filename ?? null, job: job?.filename ?? null },
    dryRun: env.DRY_RUN,
    steps,
  };
}
