import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleParser, type AddressObject } from 'mailparser';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Lead } from '../../src/db/client.js';
import { setSendingPaused } from '../../src/services/appSettings.js';
import { MailboxChecker } from '../../src/services/mailboxCheck.js';
import { openOutbox, outboxPause, recordSent, resumeOutbox, saveEmail } from '../../src/services/outbox.js';
import { outreachStatus, runOutreach, sendTestEmail, type OutreachEvent } from '../../src/services/outreach.js';
import { unsettledEmails } from '../../src/services/unsettled.js';
import { change } from './canSend.js';
import { company, contact, emptyDatabase } from './factories.js';
import { startMailServer, useMailServer } from './mailServer.js';
import { approved, emailedBefore, goLive, killRuns, leftBehind, load, resultOf, run, runElsewhere, tendUntil } from './sending.js';

// Whole runs through the outbox: what the recipient gets, what stops a run, and two at the same time.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true, mailHosts: async () => null }));

const server = await startMailServer();
useMailServer(server.ports);
afterAll(() => server.close());
afterEach(killRuns);
beforeEach(async () => {
  await emptyDatabase();
  server.reset();
  await goLive();
});

const statusOf = async ({ id }: Lead) => (await load(id)).status;
const openCount = () => prisma.emailLog.count({ where: { sentAt: null } });

it('sends the email that was planned: names, subject, both texts, the resume and the Message-ID in the books', async () => {
  const lead = await approved('Zoë’s Shop', { name: 'Zoë "Zo" O’Neil, PhD' });
  expect(await run()).toMatchObject({ sent: 1, failed: 0, unknown: 0, stoppedBecause: null, sentToday: 1 });
  const email = await simpleParser(server.accepted[0]!.raw);
  const [log] = await prisma.emailLog.findMany();
  expect(email.from!.value).toEqual([{ name: 'Asha Rao', address: 'asha@mail.example' }]);
  expect((email.to as AddressObject).value).toEqual([{ name: 'Zoë Zo O’Neil, PhD', address: lead.email }]);
  expect(email.subject).toBe(log!.subject);
  expect(email.text!.trim()).toBe(log!.body.trim());
  expect(email.html).toContain('Would you have room for a backend intern');
  expect(email.attachments).toMatchObject([{ filename: 'Asha_Rao_Resume.pdf', contentType: 'application/pdf' }]);
  expect(email.attachments[0]!.content.toString()).toBe('%PDF-1.4 a resume');
  expect(email.messageId).toBe(log!.messageId);
  expect(await load(lead.id)).toMatchObject({ status: 'SENT', messageId: email.messageId, lastMessageId: email.messageId, subject: email.subject, lastContactedAt: log!.sentAt });
});

it('greets enq@, link@, a team and a page with "Hi there," in the first email and both follow-ups, and a person by name', async () => {
  const enq = await approved('Shop', { email: 'enq@shop.example', name: 'Enq' });
  const link = await emailedBefore('Links', { email: 'link@links.example', name: 'Link' });
  const priya = await emailedBefore('Person', { email: 'priya@person.example', name: 'Priya' });
  const page = { emailSource: 'NAME_PATTERN' } as const;
  const team = await approved('RideInStep', { ...page, email: 'bikes@rideinstep.example', name: 'Rideinstep Bikes' });
  const story = await emailedBefore('Stories', { ...page, email: 'our.story@stories.example', name: 'Our Story' });
  /** Runs, as if the emails before it went out long enough ago for the next follow-up. Whom it wrote to, and how each email starts. */
  const nextRun = async () => {
    server.reset();
    await prisma.lead.updateMany({ where: { lastContactedAt: { not: null } }, data: { lastContactedAt: new Date(Date.now() - 30 * 86_400_000) } });
    expect(await run()).toMatchObject({ failed: 0, unknown: 0 });
    const emails = await Promise.all(server.accepted.map((email) => simpleParser(email.raw)));
    return Object.fromEntries(emails.map((email) => [(email.to as AddressObject).text, email.text!.split('\n')[0]]));
  };
  // None of these names is on the "To" line.
  const firstEmails = { 'enq@shop.example': 'Hi there,', 'bikes@rideinstep.example': 'Hi there,' };
  const greetings = { ...firstEmails, 'link@links.example': 'Hi there,', 'our.story@stories.example': 'Hi there,', '"Priya" <priya@person.example>': 'Hi Priya,' };
  expect(await nextRun()).toEqual(greetings); // the first follow-up to the others
  expect(await nextRun()).toEqual(greetings);
  expect(await nextRun()).toEqual(firstEmails); // their second follow-up
  expect(await Promise.all([enq, link, priya, team, story].map(statusOf))).toEqual(Array(5).fill('FOLLOWUP_2'));
});

describe('a run stops, and takes its email back,', () => {
  let leads: Lead[];
  beforeEach(async () => {
    leads = [await approved('First', {}, { score: 12 }), await approved('Second', {}, { score: 11 }), await approved('Third', {}, { score: 10 })];
  });
  const statuses = async () => Promise.all(leads.map(statusOf));

  it('when Gmail refuses the login, until you resume', async () => {
    server.onStep = (step) =>
      step === 'login' ? '535-5.7.8 Username and Password not accepted. For more information, go to\r\n535 5.7.8  https://support.google.com/mail/?p=BadCredentials d9443c01a7336-2a0 - gsmtp' : undefined;
    const { sent, failed, stoppedBecause } = await run();
    expect({ sent, failed }).toEqual({ sent: 0, failed: 0 });
    expect(stoppedBecause).toMatch(/^Gmail refused the login \(535 5\.7\.8 Username and Password not accepted\. For more information, go to https:\/\/support\.google\.com\/mail\/\?p=BadCredentials\)\. Connect Gmail again on the Setup page/);
    expect(await outreachStatus()).toMatchObject({ outboxPaused: stoppedBecause, unsettled: [] });
    expect(await openCount()).toBe(0);

    // Nothing goes out, however often it's tried, until you say so.
    server.onStep = () => undefined;
    expect((await run()).stoppedBecause).toBe(`Nothing sent: ${stoppedBecause}`);
    await leftBehind(leads[0]!);
    expect(server.accepted).toEqual([]);
    await resumeOutbox();
    await tendUntil(async () => expect(await statusOf(leads[0]!)).toBe('SENT'));
    expect(await run()).toMatchObject({ sent: 2, stoppedBecause: null });
    expect(await statuses()).toEqual(['SENT', 'SENT', 'SENT']);
  });

  it('when Gmail’s own daily limit is reached', async () => {
    let count = 0;
    server.onStep = (step) => (step === 'data' && ++count === 2 ? '550 5.4.5 Daily user sending limit exceeded' : undefined);
    expect(await run()).toMatchObject({ sent: 1, failed: 0, stoppedBecause: expect.stringMatching(/^Gmail's daily sending limit is reached .* Resume sending tomorrow\.$/) });
    expect(await statuses()).toEqual(['SENT', 'READY', 'READY']);
    expect(await outboxPause()).toMatchObject({ reason: 'limit' });
  });

  it('when you pause sending', async () => {
    server.onStep = async (step) => void (step === 'told' && (await setSendingPaused(true)));
    expect(await run()).toMatchObject({ sent: 1, stoppedBecause: 'Sending is paused on the Outreach page; the rest goes out after you resume.' });
    expect(await statuses()).toEqual(['SENT', 'READY', 'READY']);
    expect(await openCount()).toBe(0);
  });

  it('when you stop it, while it waits for the next email', async () => {
    change({ MIN_DELAY_SEC: 60, MAX_DELAY_SEC: 60 });
    const stop = new AbortController();
    const events: OutreachEvent[] = [];
    const summary = await runOutreach({ signal: stop.signal, onProgress: (event) => (events.push(event), event.type === 'waiting' && stop.abort()) });
    expect(summary).toMatchObject({ sent: 1, skipped: 0 });
    const waiting = events.find((event) => event.type === 'waiting');
    expect(waiting?.type === 'waiting' && waiting.ms).toBeGreaterThan(55_000);
    expect(await statuses()).toEqual(['SENT', 'READY', 'READY']);
    expect(await openCount()).toBe(0);
  });

  it('when you stop it, while an email is being sent: that one is finished', async () => {
    const stop = new AbortController();
    server.onStep = (step) => void (step === 'data' && stop.abort());
    expect(await runOutreach({ signal: stop.signal })).toMatchObject({ sent: 1 });
    expect(await statuses()).toEqual(['SENT', 'READY', 'READY']);
    expect(await openCount()).toBe(0);
  });

  it('after three failures in a row', async () => {
    leads.push(await approved('Fourth', {}, { score: 9 }));
    server.onStep = (step) => (step === 'body' ? '554 5.7.1 Message rejected' : undefined);
    expect(await run()).toMatchObject({ failed: 3, stoppedBecause: expect.stringContaining('3 emails in a row failed') });
    expect((await unsettledEmails()).map((email) => email.state)).toEqual(['failed', 'failed', 'failed']);
  });
});

it('waits for a slow Sent folder, which tells that the email arrived although the connection was lost', async () => {
  const lead = await approved('Slow');
  server.searchMs = 600;
  server.onStep = (step) => (step === 'accepted' ? 'hang up' : undefined);
  expect(await run()).toMatchObject({ sent: 1, failed: 0, unknown: 0 });
  expect(await statusOf(lead)).toBe('SENT');
  expect(server.accepted).toHaveLength(1);
});

it('an address the server refuses is a bounce, and the company’s next contact gets the email', async () => {
  const at = await company('Acme');
  const gone = await contact(at, { status: 'READY', email: 'a.gone@acme.example' });
  const next = await contact(at, { status: 'READY', email: 'b.here@acme.example', name: null, confidence: 'MEDIUM' });
  server.onStep = (step, to) => (step === 'recipient' && to === gone.email ? '550 5.1.1 The email account that you tried to reach does not exist' : undefined);
  expect(await run()).toMatchObject({ bounced: 1, sent: 0, failed: 0 });
  expect(await statusOf(gone)).toBe('BOUNCED');
  expect(await prisma.inboxEvent.findMany({ where: { leadId: gone.id } })).toMatchObject([{ type: 'BOUNCE', snippet: expect.stringContaining('550 5.1.1') }]);
  expect(await prisma.emailLog.count()).toBe(0);
  expect(await run()).toMatchObject({ sent: 1 });
  expect(server.accepted.map((email) => email.to)).toEqual([next.email]);
});

it('asks the mail server about a mailbox it confirmed long ago, and writes to nobody it doesn’t know any more', async () => {
  change({ MAILBOX_CHECKS: true });
  const longAgo = { mailboxCheck: 'valid', mailboxCheckedAt: new Date(Date.now() - 30 * 86_400_000) };
  const [gone, there, silent] = [await approved('Gone', longAgo), await approved('There', longAgo), await approved('Silent', longAgo)];
  const lately = await approved('Lately', { mailboxCheck: 'valid', mailboxCheckedAt: new Date() });
  const asked: string[] = [];
  const check = vi.spyOn(MailboxChecker.prototype, 'check').mockImplementation(async (email) => {
    asked.push(email);
    return email === gone.email ? { status: 'invalid', detail: '550 no such user' } : email === silent.email ? { status: 'unknown', detail: 'no answer' } : { status: 'valid', detail: '250 ok' };
  });
  try {
    expect(await run()).toMatchObject({ sent: 3, bounced: 1 });
  } finally {
    check.mockRestore();
  }
  expect(asked.sort()).toEqual([gone.email, silent.email, there.email].sort());
  expect(server.accepted.map((email) => email.to).sort()).toEqual([lately.email, silent.email, there.email].sort());
  expect(await load(gone.id)).toMatchObject({ status: 'BOUNCED', mailboxCheck: 'invalid', emailLogs: [] });
  expect((await load(there.id)).mailboxCheckedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
});

it('an email whose resume was replaced while it waited is written again, with the new one', async () => {
  const lead = await approved('Acme');
  const path = join(mkdtempSync(join(tmpdir(), 'cold-email-tests-')), 'resume.pdf');
  writeFileSync(path, '%PDF-1.4 the old one');
  await saveEmail(lead.id, 'INITIAL', { to: { email: lead.email, name: null }, subject: 'Hi', text: 'Hi', html: '<p>Hi</p>', attachment: { path, filename: 'resume.pdf' } });
  writeFileSync(path, '%PDF-1.4 the new one');
  change({ RESUME_PATH: path });
  await tendUntil(async () => expect(await prisma.emailLog.count()).toBe(0));
  expect(server.accepted).toEqual([]);
  expect(await run()).toMatchObject({ sent: 1 });
  expect((await simpleParser(server.accepted[0]!.raw)).attachments[0]!.content.toString()).toBe('%PDF-1.4 the new one');
});

describe('recording a sent email twice', () => {
  it('changes nothing the second time', async () => {
    const lead = await approved('Acme');
    await run();
    const [log] = await prisma.emailLog.findMany();
    const email = (await (await openOutbox()).get(log!.outboxId!))!;
    const before = await load(lead.id);
    await recordSent(email);
    await Promise.all([recordSent({ ...email, sentAt: new Date() }), recordSent({ ...email, sentAt: new Date() })]);
    expect(await load(lead.id)).toEqual(before);
    expect(await prisma.emailLog.findMany()).toEqual([log]);
  });

  it('also at the same moment, and never brings back a contact who answered', async () => {
    const [plain, answered] = [await emailedBefore('Plain'), await emailedBefore('Answered')];
    for (const lead of [plain, answered]) await leftBehind(lead, 'FOLLOWUP_1');
    const outbox = await openOutbox();
    const emails = await Promise.all((await prisma.emailLog.findMany({ where: { sentAt: null } })).map(async (log) => ({ ...(await outbox.get(log.outboxId!))!, state: 'sent' as const, sentAt: new Date() })));
    await prisma.lead.update({ where: { id: answered.id }, data: { status: 'REPLIED' } });
    await Promise.all([...emails, ...emails, ...emails].map(recordSent));
    expect([await statusOf(plain), await statusOf(answered)]).toEqual(['FOLLOWUP_1', 'REPLIED']);
    expect(await prisma.emailLog.count({ where: { type: 'FOLLOWUP_1', sentAt: { not: null } } })).toBe(2);
  });
});

it('two runs at the same time, in two processes, send each company one email, one after the other, up to one limit', async () => {
  const leads = await Promise.all(Array.from({ length: 5 }, (_, i) => approved(`Company ${i}`)));
  for (const lead of leads.slice(0, 2)) await contact({ id: lead.companyId!, domain: 'colleague.example' }, { status: 'READY' });
  const settings = { DAILY_LIMIT: '3', MIN_DELAY_SEC: '1', MAX_DELAY_SEC: '1' };
  const results = await Promise.all([resultOf(runElsewhere(server, settings)), resultOf(runElsewhere(server, settings))]);
  change({ DAILY_LIMIT: 3, MIN_DELAY_SEC: 1, MAX_DELAY_SEC: 1 });
  await tendUntil(async () => expect(await openCount()).toBe(0));
  const companies = await prisma.lead.findMany({ where: { email: { in: server.accepted.map((email) => email.to) } }, select: { companyId: true } });
  expect(server.accepted).toHaveLength(3);
  expect(new Set(companies.map((lead) => lead.companyId)).size).toBe(3);
  const times = server.accepted.map((email) => email.at.getTime());
  expect(Math.min(times[1]! - times[0]!, times[2]! - times[1]!)).toBeGreaterThan(900);
  expect(await prisma.lead.count({ where: { status: 'SENT' } })).toBe(3);
  expect(results.map((result) => result.dailyLimit)).toEqual([3, 3]);
}, 60_000);

describe('a computer without the send task', () => {
  beforeEach(() => change({ AUTOPILOT_TASKS: ['inbox', 'upkeep'] }));

  it('refuses a real run', async () => {
    const lead = await approved('Acme');
    await expect(run()).rejects.toThrow("This computer doesn't send");
    expect(await statusOf(lead)).toBe('READY');
    expect(await outreachStatus()).toMatchObject({ sendsHere: false });
  });

  it('still sends you a test, straight away', async () => {
    const lead = await approved('Acme');
    expect(await sendTestEmail(lead.id)).toEqual({ to: 'asha@mail.example' });
    expect(server.accepted.map((email) => [email.to, email.headers.get('subject')?.startsWith('[Test] ')])).toEqual([['asha@mail.example', true]]);
    expect(await statusOf(lead)).toBe('READY');
    expect(await prisma.emailLog.count()).toBe(0);
  });
});
