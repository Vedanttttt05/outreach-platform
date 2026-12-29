import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { OUTBOX } from '../../src/config/sending.js';
import { prisma, type EmailType, type Lead, type Prisma } from '../../src/db/client.js';
import { profileSchema } from '../../src/services/activeProfile.js';
import { saveEmail, type SavedEmail } from '../../src/services/outbox.js';
import { tendOutbox } from '../../src/services/outboxWorker.js';
import { OUTREACH_LEAD_INCLUDE, runOutreach, type OutreachEvent, type OutreachOptions, type OutreachSummary } from '../../src/services/outreach.js';
import { saveProfile } from '../../src/services/profile.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact } from './factories.js';
import type { MailServerForTests, Step } from './mailServer.js';

// Real sending runs against the fake mail server (mailServer.ts), here or in a process of their own that a test
// can kill halfway. Nobody can be emailed by accident: every address ends in .example, which doesn't exist.

const resume = join(mkdtempSync(join(tmpdir(), 'cold-email-tests-')), 'resume.pdf');
writeFileSync(resume, '%PDF-1.4 a resume');

/** Settings for real sending at any hour, without a pause between emails. */
export const LIVE = {
  DRY_RUN: 'false', GMAIL_USER: 'asha@mail.example', GMAIL_APP_PASSWORD: 'not-a-password', SENDER_NAME: 'Asha Rao', RESUME_PATH: resume,
  SEND_HOURS: '0-24', SEND_WEEKENDS: 'true', SEND_WARMUP: 'false', MIN_DELAY_SEC: '0', MAX_DELAY_SEC: '0', MAILBOX_CHECKS: 'false',
};

/** Waits of minutes become milliseconds. Only the ones for a try that never ends stay long: see runIsOver. */
export const FAST: Partial<typeof OUTBOX> = {
  pollMs: 20, sendTimeoutMs: 10_000, leaseMs: 60_000, sentChecks: [50, 150, 400], retry: { baseDelayMs: 100 }, patienceMs: 3000, tendMs: 30, lookMs: 300, resendAgainMs: 100,
};
Object.assign(OUTBOX, FAST);

const defaults = { ...env };
/** Real sending as in LIVE, with this in the app's settings, and a profile without anything left to fill in. */
export async function goLive(changes: Partial<typeof env> = {}): Promise<void> {
  Object.assign(env, defaults, {
    ...LIVE, DRY_RUN: false, SEND_HOURS: { start: 0, end: 24 }, SEND_WEEKENDS: true, SEND_WARMUP: false, MIN_DELAY_SEC: 0, MAX_DELAY_SEC: 0, MAILBOX_CHECKS: false,
    DAILY_LIMIT: 25, FOLLOWUP_DAILY_LIMIT: 20, PICKS_DAILY_LIMIT: 10, ...changes,
  });
  await saveProfile(profileSchema.parse({ ...STUDENT, links: { github: 'https://github.com/asha-rao' } }));
}

/** A contact who got their first email six days ago, at a company of their own: a follow-up is due. */
export async function emailedBefore(name: string, lead: Partial<Prisma.LeadUncheckedCreateInput> = {}, at: Partial<Prisma.CompanyUncheckedCreateInput> = {}) {
  const sentAt = new Date(Date.now() - 6 * 86_400_000);
  const messageId = `<first-${name.toLowerCase().replace(/\W+/g, '-')}@mail.example>`;
  const it = await contact(await company(name, at), { status: 'SENT', lastContactedAt: sentAt, messageId, lastMessageId: messageId, subject: 'Backend internship', ...lead });
  await prisma.emailLog.create({ data: { leadId: it.id, type: 'INITIAL', subject: 'Backend internship', body: 'Hi', messageId, sentAt } });
  return it;
}

/** An approved contact at a company of their own. */
export async function approved(name: string, lead: Partial<Prisma.LeadUncheckedCreateInput> = {}, at: Partial<Prisma.CompanyUncheckedCreateInput> = {}) {
  return contact(await company(name, at), { status: 'READY', ...lead });
}

/** An email that a run saved before it died: it waits in the outbox, and nobody looks after it. */
export async function leftBehind(lead: Lead, type: EmailType = 'INITIAL'): Promise<SavedEmail> {
  const saved = await saveEmail(lead.id, type, { to: { email: lead.email, name: lead.name }, subject: 'Backend internship', text: 'Hi', html: '<p>Hi</p>' });
  if (!saved) throw new Error(`${lead.email} got this email already`);
  return saved;
}

export const load = (id: number) => prisma.lead.findUniqueOrThrow({ where: { id }, include: OUTREACH_LEAD_INCLUDE });

/** A sending run in this process, and what it said. */
export async function run(options: OutreachOptions = {}): Promise<OutreachSummary & { events: OutreachEvent[] }> {
  const events: OutreachEvent[] = [];
  const summary = await runOutreach({ ...options, onProgress: (event) => events.push(event) });
  return { ...summary, events };
}

/** Looks after the open emails as the app does, until this is so (and says so if it never is). */
export async function tendUntil(isSo: () => unknown): Promise<void> {
  const stop = new AbortController();
  const tending = tendOutbox(stop.signal);
  try {
    await vi.waitFor(isSo, { timeout: 15_000, interval: 30 });
  } finally {
    stop.abort();
    await tending;
  }
}

/** Looks after them for a moment: long enough for all it would do now (it looks every 30 ms). */
export async function tendAWhile(): Promise<void> {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 700);
  await tendOutbox(stop.signal);
}

/** What a run elsewhere did, once it ended. */
export async function resultOf(child: ChildProcess): Promise<OutreachSummary> {
  const [summary] = (await Promise.race([once(child, 'message'), once(child, 'exit').then(([code]) => Promise.reject(new Error(`The run elsewhere ended with code ${code}`)))])) as [OutreachSummary];
  return summary;
}

const children = new Set<ChildProcess>();
const loaded: ChildProcess[] = [];

/** The same run in a process of its own, with real settings from its environment. */
export function runElsewhere(server: MailServerForTests, settings?: Record<string, string>): ChildProcess {
  const child = (settings ? undefined : loaded.shift()) ?? startProcess(server, settings);
  child.send('go');
  return child;
}

/** Loading takes seconds. This many of the next runs elsewhere do it now, side by side. */
export function loadRuns(count: number, server: MailServerForTests): void {
  for (let i = 0; i < count; i++) loaded.push(startProcess(server));
}

function startProcess(server: MailServerForTests, settings: Record<string, string> = {}): ChildProcess {
  const child = fork('tests/db/outreachProcess.ts', {
    execArgv: ['--import', 'tsx'],
    env: { ...process.env, ...LIVE, ...settings, MAIL_PORTS: JSON.stringify(server.ports), OUTBOX: JSON.stringify(FAST) },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  children.add(child.on('exit', () => children.delete(child)));
  return child;
}

/** Runs elsewhere and kills that process the moment the delivery gets to this step. */
export async function runAndKillAt(step: Step, server: MailServerForTests, settings?: Record<string, string>): Promise<void> {
  const child = runElsewhere(server, settings);
  server.onStep = (now) => {
    if (now !== step) return undefined;
    child.kill('SIGKILL');
    return 'hang up';
  };
  const [code, signal] = (await once(child, 'exit')) as [number | null, string | null];
  server.onStep = () => undefined;
  if (signal !== 'SIGKILL') throw new Error(`The run ended by itself (code ${code}) before it got to "${step}"`);
}

/** As if the minutes had passed (OUTBOX.leaseMs) after which a run that died won't be heard of any more. */
export async function runIsOver(): Promise<void> {
  await prisma.$executeRaw`UPDATE nodemailer_outbox.emails SET lease_until = now() - interval '1 hour' WHERE state = 'sending'`;
}

/** Ends what a failed test left running. */
export function killRuns(): void {
  loaded.length = 0;
  for (const child of children) child.kill('SIGKILL');
}
