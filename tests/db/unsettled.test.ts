import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Lead } from '../../src/db/client.js';
import { checkInbox } from '../../src/services/inbox.js';
import { linkedinToday } from '../../src/services/linkedinToday.js';
import { answerSent, gate, openEmails } from '../../src/services/outbox.js';
import { whyStopped } from '../../src/services/outboxWorker.js';
import { dueFollowups, outreachResults, outreachStatus } from '../../src/services/outreach.js';
import { reviewGroups } from '../../src/services/review.js';
import { sentToday } from '../../src/services/sendRules.js';
import { askToResend, unsettledEmails } from '../../src/services/unsettled.js';
import { change } from './canSend.js';
import { contact, emptyDatabase } from './factories.js';
import { startMailServer, useMailServer } from './mailServer.js';
import { approved, emailedBefore, goLive, leftBehind, load, run, tendAWhile, tendUntil } from './sending.js';

// Emails that nobody knows about or that failed: what the Outreach page says about them, its buttons, and that nobody
// at the company gets another email until it's settled.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

const server = await startMailServer();
useMailServer(server.ports);
afterAll(() => server.close());
beforeEach(async () => {
  await emptyDatabase();
  server.reset();
  await goLive();
});

const DAY = 86_400_000;
const receivedBy = (lead: Lead) => server.accepted.filter((email) => email.to === lead.email).length;
/** The connection breaks at this moment of the next email, once. Without `arrives`, the server doesn't have it. */
const breakAt = (step: 'body' | 'accepted') => {
  server.onStep = (now) => {
    if (now !== step) return undefined;
    server.onStep = () => undefined;
    return 'hang up';
  };
};
/** An approved contact whose email may have gone out: the connection broke, and it isn't in Sent. */
async function unknownEmail(name = 'Acme', make = approved): Promise<{ lead: Lead; id: number }> {
  const lead = await make(name);
  breakAt('body');
  await run();
  const [open] = await openEmails({ id: lead.id });
  expect(open!.email.state).toBe('unknown');
  return { lead, id: open!.id };
}

describe('an email nobody knows about', () => {
  it('is on the Outreach page, and says what the Sent folder says', async () => {
    const { lead, id } = await unknownEmail();
    const [email] = await unsettledEmails();
    expect(email).toMatchObject({ id, state: 'unknown', type: 'INITIAL', to: lead.email, name: 'Asha Rao', company: { name: 'Acme' }, resendAsked: false });
    expect(email!.detail).toMatch(/^The connection to Gmail broke off while it was being sent, so nobody knows whether they got it\. /);
    await tendUntil(async () => expect((await unsettledEmails())[0]!.detail).toContain("It isn't in your Sent folder, so it probably didn't go out."));
    // It isn't counted as sent, but it may have been: it uses up one of today's emails.
    expect(await sentToday('found')).toBe(0);
    expect(await outreachResults()).toMatchObject({ sent: 0 });
    change({ DAILY_LIMIT: 1 });
    await approved('Other');
    expect(await run()).toMatchObject({ sent: 0, stoppedBecause: expect.stringContaining("Today's limit is reached (1)") });
  });

  it('keeps everybody else at the company from getting one', async () => {
    const { lead } = await unknownEmail();
    const at = { id: lead.companyId!, domain: 'acme.example' };
    const colleague = await contact(at, { status: 'READY' });
    // The Review page says why, and the company isn't on the LinkedIn list either.
    await prisma.company.update({ where: { id: at.id }, data: { linkedinPeople: [{ name: 'Asha Rao', url: 'https://linkedin.com/in/asha', title: 'Founder' }] } });
    const { groups } = await reviewGroups({ view: 'ready' });
    expect(groups.map((group) => [group.best.companyId, group.hold])).toEqual([[at.id, 'in_touch']]);
    expect(JSON.stringify(await linkedinToday())).not.toContain('Acme');
    // Neither a first email nor a follow-up.
    const followedUp = await contact(at, { status: 'SENT', lastContactedAt: new Date(Date.now() - 6 * DAY) });
    await prisma.emailLog.create({ data: { leadId: followedUp.id, type: 'INITIAL', subject: 'Hi', body: 'Hi', messageId: '<old@mail.example>', sentAt: new Date(Date.now() - 6 * DAY) } });
    const other = await approved('Other');
    expect(await dueFollowups()).toEqual([]);
    await run();
    expect(server.accepted.map((email) => email.to)).toEqual([other.email]);
    expect((await load(colleague.id)).status).toBe('READY');
  });

  it('“It was sent” records it: the contact gets its follow-ups, and it counts', async () => {
    const { lead, id } = await unknownEmail();
    await answerSent(id);
    expect(await unsettledEmails()).toEqual([]);
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(await sentToday('found')).toBe(1);
    expect((await dueFollowups(new Date(Date.now() + 5 * DAY))).map((due) => due.id)).toEqual([lead.id]);
    expect(server.accepted).toEqual([]);
    // Clicking twice, or on an old page.
    await expect(answerSent(id)).rejects.toThrow('settled already');
    await expect(askToResend(id)).rejects.toThrow('settled already');
  });

  it('“Resend” sends it once more, under the same Message-ID', async () => {
    const { lead, id } = await unknownEmail();
    const [open] = await openEmails();
    await askToResend(id);
    expect(await unsettledEmails()).toMatchObject([{ resendAsked: true, detail: expect.stringContaining('You asked to resend it. It goes out next.') }]);
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(server.accepted.map((email) => email.headers.get('message-id'))).toEqual([open!.email.messageId]);
  });

  it('“Resend” sends nothing when the email is in Sent after all, and waits while that can’t be read', async () => {
    const lead = await approved('Acme');
    breakAt('accepted');
    const working = server.onStep;
    server.onStep = (step, to) => {
      if (step === 'accepted') server.imapWorks = false;
      return working(step, to);
    };
    await run();
    await tendUntil(async () => expect((await unsettledEmails())[0]?.detail).toContain("couldn't read your Sent folder"));
    await askToResend((await unsettledEmails())[0]!.id);
    await tendAWhile();
    expect(receivedBy(lead)).toBe(1);
    expect(await unsettledEmails()).toMatchObject([{ resendAsked: true }]);
    server.imapWorks = true;
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(receivedBy(lead)).toBe(1);
  });

  it('“Resend” waits until sending allows it, and your click counts once', async () => {
    const { lead, id } = await unknownEmail();
    change({ DAILY_LIMIT: 1 });
    const today = await emailedBefore('Got one today', { status: 'FOLLOWUP_2' });
    await prisma.emailLog.updateMany({ where: { leadId: today.id }, data: { sentAt: new Date() } });
    await askToResend(id);
    await tendAWhile();
    expect(await unsettledEmails()).toMatchObject([{ state: 'unknown', detail: expect.stringContaining("You asked to resend it. It has to wait: today's limit of 1 emails is used up.") }]);
    // The limit is free again, and the connection breaks once more: it's up to you again.
    change({ DAILY_LIMIT: 25 });
    breakAt('body');
    await tendUntil(async () => expect(await unsettledEmails()).toMatchObject([{ state: 'unknown', resendAsked: false }]));
    expect((await openEmails())[0]!.email.attempt).toBe(2);
    expect(receivedBy(lead)).toBe(0);
  });

  it('is settled by a reply to it, or by its bounce', async () => {
    const [replied, bounced] = [await unknownEmail('Replies'), await unknownEmail('Bounces')];
    const ids = new Map((await openEmails()).map((open) => [open.lead.id, open.email.messageId]));
    server.receive({ from: replied.lead.email, subject: 'Re: Backend internship', text: 'Thanks, tell me more.', inReplyTo: ids.get(replied.lead.id)! });
    server.receive({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', text: `550 5.1.1 The email account does not exist.\n\nMessage-ID: ${ids.get(bounced.lead.id)}`, headers: { 'X-Failed-Recipients': bounced.lead.email } });
    expect(await checkInbox()).toMatchObject({ replies: 1, bounces: 1 });
    await tendUntil(async () => expect(await prisma.emailLog.count({ where: { sentAt: null } })).toBe(0));
    expect([(await load(replied.lead.id)).status, (await load(bounced.lead.id)).status]).toEqual(['REPLIED', 'BOUNCED']);
    expect(await unsettledEmails()).toEqual([]);
  });
});

describe('an email that failed', () => {
  it('is tried again by itself when the server is only busy', async () => {
    const lead = await approved('Acme');
    server.onStep = (step) => (step === 'recipient' ? '451 4.3.0 Try again later' : undefined);
    const { events } = await run();
    expect(events.find((event) => event.type === 'email')).toMatchObject({ outcome: { status: 'failed', reason: expect.stringContaining('It is tried again by itself') } });
    expect(await unsettledEmails()).toMatchObject([{ state: 'waiting', detail: expect.stringMatching(/^It didn't go out: 451 4\.3\.0 Try again later\. It is tried again from /) }]);
    server.onStep = () => undefined;
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(receivedBy(lead)).toBe(1);
  });

  it('waits for you when the server refuses its content, and “Resend” tries again', async () => {
    const lead = await approved('Acme');
    // As Gmail writes it: a code on every line, and a number of its own at the end.
    server.onStep = (step) =>
      step === 'body' ? '552-5.7.0 This message was blocked because its content presents a potential\r\n552-5.7.0 security issue. For more, go to\r\n552 5.7.0  https://support.google.com/mail/?p=BlockedMessage a1-2002si9442531b3a.77 - gsmtp' : undefined;
    expect(await run()).toMatchObject({ failed: 1 });
    const [email] = await unsettledEmails();
    expect(email).toMatchObject({
      state: 'failed',
      detail: "It didn't go out: 552 5.7.0 This message was blocked because its content presents a potential security issue. For more, go to https://support.google.com/mail/?p=BlockedMessage.",
    });
    // The next run doesn't try it again by itself.
    expect(await run()).toMatchObject({ failed: 0, sent: 0 });
    server.onStep = () => undefined;
    await askToResend(email!.id);
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(receivedBy(lead)).toBe(1);
  });
});

describe('a resend that mustn’t go out any more', () => {
  it('can’t be taken back, so everything waits, and the page says so', async () => {
    const { lead, id } = await unknownEmail();
    // They answer after it was handed to the outbox, and before the outbox asks whether it may send.
    const { maySend } = gate;
    gate.maySend = async () => {
      gate.maySend = maySend;
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'REPLIED' } });
      return maySend();
    };
    await askToResend(id);
    await tendUntil(async () => expect(await unsettledEmails()).toMatchObject([{ id, state: 'stuck' }]));
    const other = await approved('Other');
    const { sent, stoppedBecause } = await run();
    expect(sent).toBe(0);
    expect(stoppedBecause).toContain(`You wanted to resend the email to ${lead.email}, but ${lead.email} answered`);
    expect(await whyStopped()).toBe(stoppedBecause);
    expect(server.accepted).toEqual([]);
    expect((await load(other.id)).status).toBe('READY');
    const waiting = await approved('Waits');
    await leftBehind(waiting);
    expect(await unsettledEmails()).toMatchObject([
      { id, state: 'stuck', detail: `You asked to resend it, but ${lead.email} answered. The outbox can't take a resend back, so all other emails wait for this one.` },
      { state: 'waiting', to: waiting.email, detail: 'It has to wait: another email holds up the outbox.' },
    ]);
    // You let it go, and the others follow.
    await askToResend(id);
    expect(await unsettledEmails()).toMatchObject([{ id, state: 'waiting', detail: 'It goes out next.' }, { state: 'waiting', detail: 'It goes out next.' }]);
    await tendUntil(async () => expect(receivedBy(lead)).toBe(1));
    await tendUntil(async () => expect(receivedBy(waiting)).toBe(1));
    await run();
    expect(receivedBy(other)).toBe(1);
    expect((await load(lead.id)).status).toBe('REPLIED');
  });
});

it('the page’s numbers leave out emails that aren’t settled', async () => {
  await unknownEmail();
  await leftBehind(await approved('Waits'));
  const status = await outreachStatus();
  expect(status).toMatchObject({ sentToday: 0, readyToSend: 0, waiting: 2, sendsHere: true, outboxPaused: null, dryRun: false });
  expect(status.unsettled.map((email) => [email.company!.name, email.state])).toEqual([['Acme', 'unknown'], ['Waits', 'waiting']]);
});
