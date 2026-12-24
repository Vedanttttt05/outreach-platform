import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Lead } from '../../src/db/client.js';
import { startConversation } from '../../src/services/conversations.js';
import { checkInbox } from '../../src/services/inbox.js';
import { openOutbox, type SavedEmail } from '../../src/services/outbox.js';
import { withWorker } from '../../src/services/outboxWorker.js';
import { dueFollowups, markReplied } from '../../src/services/outreach.js';
import { setLeadStatus } from '../../src/services/review.js';
import { sleep } from '../../src/utils/delay.js';
import { contact, emptyDatabase } from './factories.js';
import { startMailServer, useMailServer } from './mailServer.js';
import { approved, emailedBefore, goLive, leftBehind, load, run } from './sending.js';

// An email waits to go out when they answer, opt out or bounce, or when you start talking another way. It reads the
// answers from the fake mail server over IMAP, as the app does.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

const server = await startMailServer();
useMailServer(server.ports);
afterAll(() => server.close());
beforeEach(async () => {
  await emptyDatabase();
  server.reset();
  await goLive();
});

/** It's gone from both lists, and the worker has nothing to send any more. */
async function expectTakenBack({ id, outboxId }: SavedEmail): Promise<void> {
  expect(await prisma.emailLog.findUnique({ where: { id } })).toBeNull();
  expect(await (await openOutbox()).get(outboxId)).toMatchObject({ state: 'cancelled' });
  await withWorker(() => sleep(200));
  expect(server.accepted).toEqual([]);
}
const statusOf = async ({ id }: Lead) => (await load(id)).status;

describe('a follow-up that waits is taken back when', () => {
  let lead: Lead;
  let waiting: SavedEmail;
  beforeEach(async () => {
    lead = await emailedBefore('Acme');
    waiting = await leftBehind(lead, 'FOLLOWUP_1');
  });

  it('they reply', async () => {
    server.receive({ from: `Asha Rao <${lead.email}>`, subject: 'Re: Backend internship', text: 'Sure, can you call me tomorrow?', inReplyTo: lead.messageId! });
    expect(await checkInbox()).toMatchObject({ replies: 1 });
    expect(await statusOf(lead)).toBe('REPLIED');
    expect(await prisma.conversation.count({ where: { companyId: lead.companyId! } })).toBe(1);
    await expectTakenBack(waiting);
  });

  it('they opt out', async () => {
    server.receive({ from: lead.email, subject: 'Re: Backend internship', text: 'Please remove me from your list.', inReplyTo: lead.messageId! });
    expect(await checkInbox()).toMatchObject({ optOuts: 1 });
    expect(await statusOf(lead)).toBe('UNSUBSCRIBED');
    await expectTakenBack(waiting);
  });

  it('the last email bounces', async () => {
    server.receive({
      from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)',
      text: `Address not found. Your message wasn't delivered to ${lead.email}.\n550 5.1.1 The email account that you tried to reach does not exist.`, headers: { 'X-Failed-Recipients': lead.email },
    });
    expect(await checkInbox()).toMatchObject({ bounces: 1 });
    expect(await statusOf(lead)).toBe('BOUNCED');
    await expectTakenBack(waiting);
  });

  it('a colleague of theirs replies', async () => {
    const at = { id: lead.companyId!, domain: 'acme.example' };
    const colleague = await contact(at, { status: 'SENT', messageId: '<colleague@mail.example>', lastContactedAt: new Date() });
    await prisma.emailLog.create({ data: { leadId: colleague.id, type: 'INITIAL', subject: 'Hi', body: 'Hi', messageId: '<colleague@mail.example>', sentAt: new Date() } });
    server.receive({ from: colleague.email, subject: 'Re: Hi', text: 'Happy to talk.', inReplyTo: '<colleague@mail.example>' });
    await checkInbox();
    expect(await statusOf(colleague)).toBe('REPLIED');
    await expectTakenBack(waiting);
    // And it isn't planned again.
    expect(await dueFollowups()).toEqual([]);
  });

  it('you say they answered', async () => {
    expect(await markReplied(lead.id)).toBe(1);
    await expectTakenBack(waiting);
  });

  it('not for an out-of-office reply', async () => {
    server.receive({ from: lead.email, subject: 'Automatic reply: Backend internship', text: 'I am away until Monday.', inReplyTo: lead.messageId!, headers: { 'Auto-Submitted': 'auto-replied' } });
    expect(await checkInbox()).toMatchObject({ autoReplies: 1, replies: 0 });
    expect(await prisma.emailLog.count({ where: { id: waiting.id } })).toBe(1);
  });
});

describe('a first email that waits is taken back when', () => {
  it('a conversation starts with the company', async () => {
    const lead = await approved('Acme');
    const waiting = await leftBehind(lead);
    await startConversation(lead.companyId!, 'linkedin');
    await expectTakenBack(waiting);
    // And the next run leaves the company alone.
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('you reject the contact, or change your mind and approve it again', async () => {
    const lead = await approved('Acme');
    const waiting = await leftBehind(lead);
    await setLeadStatus(lead.id, 'REJECTED');
    await expectTakenBack(waiting);
    await setLeadStatus(lead.id, 'READY');
    await run();
    expect(server.accepted.map((email) => email.to)).toEqual([lead.email]);
  });
});

it('a run reads the inbox first: who answered since gets no follow-up', async () => {
  const [answered, silent] = [await emailedBefore('Answered'), await emailedBefore('Silent')];
  server.receive({ from: answered.email, subject: 'Re: Backend internship', text: 'Not right now, but thanks.', inReplyTo: answered.messageId! });
  expect(await run()).toMatchObject({ followupsSent: 1, inbox: { replies: 1, mailbox: '[Gmail]/All Mail' } });
  const [followup] = server.accepted;
  expect(followup!.to).toBe(silent.email);
  // It's in the thread of the first email.
  expect(followup!.headers.get('subject')).toBe('Re: Backend internship');
  expect(followup!.headers.get('in-reply-to')).toBe(silent.messageId);
  expect(followup!.headers.get('references')).toBe(silent.messageId);
  expect(await load(silent.id)).toMatchObject({ status: 'FOLLOWUP_1', messageId: silent.messageId, lastMessageId: followup!.headers.get('message-id') });
  // An answer to that one is matched too.
  server.receive({ from: 'someone.else@silent.example', subject: 'Re: Backend internship', text: 'Forwarding this to our CTO.', inReplyTo: followup!.headers.get('message-id')! });
  expect(await checkInbox()).toMatchObject({ replies: 1 });
  expect(await statusOf(silent)).toBe('REPLIED');
});

it('without an inbox check no follow-up goes out, but first emails do', async () => {
  await emailedBefore('Followed up');
  const fresh = await approved('New');
  server.imapWorks = false;
  const { events, sent } = await run();
  expect(events.map((event) => event.type)).toContain('inbox-failed');
  expect(sent).toBe(1);
  expect(server.accepted.map((email) => email.to)).toEqual([fresh.email]);
  expect(await dueFollowups()).toHaveLength(1);
});
