import { describe, expect, it } from 'vitest';
import { classifySmtpError, describeEmail, MailAccountError, RecipientRejectedError } from '../src/services/mailer.js';
import { buildEmail, followupDue, nextFollowupAt, planEmails, type OutreachLead } from '../src/services/outreach.js';
import { chosenByYou, dailyLimitFor, mayGetFirstEmail, outsideSendWindow, tooManyBounces } from '../src/services/sendRules.js';
import { describeSendWindow, formatLocal, inSendWindow, nextSendWindow, startOfDay, type SendWindow } from '../src/utils/time.js';

const day = (iso: string) => new Date(iso);

describe('follow-up schedule (FOLLOWUP_1_DAYS=4, FOLLOWUP_2_DAYS=7)', () => {
  const sent = day('2026-10-01T05:00:00Z');

  it('is due 4 days after the first email, then 7 days after follow-up 1', () => {
    expect(nextFollowupAt({ status: 'SENT', lastContactedAt: sent })).toEqual(day('2026-10-05T05:00:00Z'));
    expect(followupDue({ status: 'SENT', lastContactedAt: sent }, day('2026-10-05T04:59:00Z'))).toBeNull();
    expect(followupDue({ status: 'SENT', lastContactedAt: sent }, day('2026-10-05T05:00:00Z'))).toBe('FOLLOWUP_1');
    expect(followupDue({ status: 'FOLLOWUP_1', lastContactedAt: sent }, day('2026-10-08T05:00:00Z'))).toBe('FOLLOWUP_2');
  });

  it('stops after follow-up 2, a reply or a bounce', () => {
    for (const status of ['FOLLOWUP_2', 'REPLIED', 'BOUNCED', 'UNSUBSCRIBED', 'READY'] as const) {
      expect(nextFollowupAt({ status, lastContactedAt: sent })).toBeNull();
      expect(followupDue({ status, lastContactedAt: sent }, day('2027-01-01T00:00:00Z'))).toBeNull();
    }
  });
});

describe('planEmails (follow-ups, first emails and companies you added each have their own limit)', () => {
  const lead = (name: string, picked: boolean, status: 'READY' | 'SENT' | 'FOLLOWUP_1' = 'READY') => ({
    name,
    status,
    lastContactedAt: day('2026-10-01T05:00:00Z'),
    company: { pickedAt: picked ? day('2026-10-01T05:00:00Z') : null },
  });
  const names = (plan: ReturnType<typeof planEmails<ReturnType<typeof lead>>>) => plan.map(([l, type]) => `${l.name}:${type}`);

  it('sends first emails to yours first, then the rest by turns, each within its own limit', () => {
    const due = [lead('found-due', false, 'SENT'), lead('yours-due', true, 'FOLLOWUP_1')];
    const queue = [lead('found-1', false), lead('found-2', false), lead('yours-1', true), lead('yours-2', true)];
    expect(names(planEmails(due, queue, { left: { yours: 1, found: 2, followups: 2 } }))).toEqual([
      'yours-1:INITIAL',
      'yours-due:FOLLOWUP_2',
      'found-1:INITIAL',
      'found-due:FOLLOWUP_1',
      'found-2:INITIAL',
    ]);
  });

  it('never lets follow-ups take the place of first emails, or the other way round', () => {
    const due = Array.from({ length: 40 }, (_, i) => lead(`due-${i}`, false, 'SENT'));
    const queue = Array.from({ length: 40 }, (_, i) => lead(`new-${i}`, false));
    const count = (plan: ReturnType<typeof planEmails<ReturnType<typeof lead>>>) => {
      const first = plan.filter(([, type]) => type === 'INITIAL').length;
      return { first, followups: plan.length - first };
    };
    const today = { left: { yours: 1, found: 10, followups: 20 } };
    expect(count(planEmails(due, queue, today))).toEqual({ first: 10, followups: 20 });
    expect(count(planEmails(due, [], today))).toEqual({ first: 0, followups: 20 });
    expect(count(planEmails([], queue, today))).toEqual({ first: 10, followups: 0 });
    // Cut short, or in the warm-up, which counts them together: some of both.
    expect(count(planEmails(due, queue, today, 6))).toEqual({ first: 3, followups: 3 });
    expect(count(planEmails(due, queue, { ...today, together: 10 }))).toEqual({ first: 5, followups: 5 });
  });

  it('holds back only the emails whose limit is full, and caps the whole run', () => {
    const queue = [lead('found-1', false), lead('yours-1', true), lead('yours-2', true)];
    expect(names(planEmails([], queue, { left: { yours: 3, found: 0, followups: 3 } }))).toEqual(['yours-1:INITIAL', 'yours-2:INITIAL']);
    expect(names(planEmails([], queue, { left: { yours: 0, found: 3, followups: 3 } }))).toEqual(['found-1:INITIAL']);
    expect(names(planEmails([], queue, { left: { yours: 5, found: 5, followups: 5 } }, 2))).toEqual(['yours-1:INITIAL', 'yours-2:INITIAL']);
  });
});

describe('addresses you chose', () => {
  it('get their first email unless their server says they do not exist', () => {
    for (const check of ['catch_all', 'unknown', null]) {
      expect(mayGetFirstEmail(check, true)).toBe(false);
      expect(mayGetFirstEmail(check, true, true)).toBe(true);
    }
    expect(mayGetFirstEmail('invalid', true, true)).toBe(false);
  });

  it('are the ones you typed, and the ones found (not guessed) at companies you added', () => {
    const yours = { pickedAt: day('2026-12-18T00:00:00Z') };
    const found = { pickedAt: null };
    expect(chosenByYou({ emailSource: 'MANUAL', company: found })).toBe(true);
    for (const emailSource of ['HUNTER', 'SCRAPED_SITE', 'LISTING'] as const) {
      expect(chosenByYou({ emailSource, company: yours })).toBe(true);
      expect(chosenByYou({ emailSource, company: found })).toBe(false);
    }
    for (const emailSource of ['PATTERN_GUESS', 'NAME_PATTERN'] as const) expect(chosenByYou({ emailSource, company: yours })).toBe(false);
  });
});

describe('dailyLimitFor (first emails and follow-ups together: warm-up 10, then 18, then both limits)', () => {
  const first = day('2026-10-12T05:00:00Z');

  it('starts at 10 a day, before and during the first week of sending', () => {
    expect(dailyLimitFor(null, first, { dailyLimit: 25, warmup: true })).toMatchObject({ limit: 10 });
    expect(dailyLimitFor(null, first, { dailyLimit: 25, warmup: true }).warmup).toContain('10, then 18');
    expect(dailyLimitFor(first, day('2026-10-18T05:00:00Z'), { dailyLimit: 25, warmup: true })).toMatchObject({ limit: 10 });
  });

  it('allows 18 in the second week and both limits after', () => {
    const second = dailyLimitFor(first, day('2026-10-19T06:00:00Z'), { dailyLimit: 25, warmup: true });
    expect(second.limit).toBe(18);
    expect(second.warmup).toContain('week 2');
    expect(second.warmup).toContain('26 Oct');
    expect(dailyLimitFor(first, day('2026-10-26T06:00:00Z'), { dailyLimit: 25, warmup: true })).toEqual({ limit: 25, warmup: null });
  });

  it('never goes above the limits, and can be switched off', () => {
    expect(dailyLimitFor(null, first, { dailyLimit: 5, warmup: true })).toEqual({ limit: 5, warmup: null });
    expect(dailyLimitFor(first, day('2026-10-20T06:00:00Z'), { dailyLimit: 15, warmup: true })).toEqual({ limit: 15, warmup: null });
    expect(dailyLimitFor(null, first, { dailyLimit: 25, warmup: false })).toEqual({ limit: 25, warmup: null });
  });
});

describe('startOfDay', () => {
  it('is midnight in the given time zone', () => {
    // 01:30 IST on Oct 9 is still Oct 8 in UTC.
    expect(startOfDay(day('2026-10-08T20:00:00Z'), 'Asia/Kolkata')).toEqual(day('2026-10-08T18:30:00Z'));
    expect(startOfDay(day('2026-10-08T17:00:00Z'), 'Asia/Kolkata')).toEqual(day('2026-10-07T18:30:00Z'));
    expect(startOfDay(day('2026-10-08T17:00:00.250Z'), 'UTC')).toEqual(day('2026-10-08T00:00:00Z'));
  });
});

describe('buildEmail', () => {
  const lead = {
    email: 'hr@acme.in',
    name: 'Neha Joshi',
    subject: 'Backend internship at Acme',
    lastMessageId: '<f1@gmail.com>',
    emailLogs: [
      { type: 'INITIAL', messageId: '<i1@gmail.com>', subject: 'Backend internship at Acme', sentAt: day('2026-10-01T05:00:00Z') },
      { type: 'FOLLOWUP_1', messageId: '<f1@gmail.com>', subject: 'Re: Backend internship at Acme', sentAt: day('2026-10-05T05:00:00Z') },
    ],
  } as unknown as OutreachLead;
  const rendered = { subject: 'Backend internship at Acme', text: 'Hi', html: '<p>Hi</p>' };

  it('threads follow-ups under the first email', () => {
    expect(buildEmail(lead, 'FOLLOWUP_2', { ...rendered, subject: null }, '<f2@gmail.com>')).toMatchObject({
      subject: 'Re: Backend internship at Acme',
      inReplyTo: '<f1@gmail.com>',
      references: ['<i1@gmail.com>', '<f1@gmail.com>'],
      attachment: null,
    });
  });

  it('sends first emails with their own subject and no thread', () => {
    const first = buildEmail({ ...lead, emailLogs: [], lastMessageId: null } as OutreachLead, 'INITIAL', rendered, '<i@gmail.com>');
    expect(first).toMatchObject({ subject: 'Backend internship at Acme', inReplyTo: null, references: [], to: { email: 'hr@acme.in', name: 'Neha Joshi' } });
  });
});

describe('classifySmtpError', () => {
  it('stops the run for login and quota problems, bounces refused recipients', () => {
    expect(classifySmtpError({ code: 'EAUTH', responseCode: 535, response: '535-5.7.8 Username and Password not accepted' })).toBeInstanceOf(MailAccountError);
    expect(classifySmtpError({ responseCode: 550, response: '550 5.4.5 Daily user sending limit exceeded', command: 'DATA' })).toBeInstanceOf(MailAccountError);
    expect(classifySmtpError({ responseCode: 550, response: '550 5.1.1 No such user', command: 'RCPT TO' })).toBeInstanceOf(RecipientRejectedError);
    const network = classifySmtpError(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }));
    expect(network).not.toBeInstanceOf(MailAccountError);
    expect(network).not.toBeInstanceOf(RecipientRejectedError);
  });
});

describe('describeEmail', () => {
  it('writes a readable dry-run record', () => {
    const text = describeEmail(
      'Vedant <me@gmail.com>',
      { to: { email: 'hr@acme.in', name: null }, subject: 'Hi', text: 'Body', html: '', messageId: '<x@gmail.com>', attachment: { path: 'D:/cv/resume.pdf', filename: 'Vedant_Patil_Resume.pdf' } },
      day('2026-10-09T10:00:00Z'),
    );
    expect(text).toContain('To: hr@acme.in');
    expect(text).toContain('Attachment: Vedant_Patil_Resume.pdf');
    expect(text).toContain('\nBody\n');
  });
});

describe('send window', () => {
  const ist: SendWindow = { start: 10, end: 17, weekends: false, timeZone: 'Asia/Kolkata' };
  // Times in UTC; India is UTC+5:30.
  const fridayMorning = new Date('2026-10-09T06:00:00Z'); // Fri 11:30
  const fridayClose = new Date('2026-10-09T11:30:00Z'); // Fri 17:00
  const saturdayNight = new Date('2026-10-09T21:18:00Z'); // Sat 02:48
  const saturdayMorning = new Date('2026-10-10T05:30:00Z'); // Sat 11:00

  it('is open on weekday working hours only, unless weekends are allowed', () => {
    expect(inSendWindow(fridayMorning, ist)).toBe(true);
    expect(inSendWindow(fridayClose, ist)).toBe(false);
    expect(inSendWindow(saturdayNight, ist)).toBe(false);
    expect(inSendWindow(saturdayMorning, ist)).toBe(false);
    expect(inSendWindow(saturdayMorning, { ...ist, weekends: true })).toBe(true);
  });

  it('knows when it opens next', () => {
    const mondayOpen = '2026-10-12T04:30:00.000Z'; // Mon 10:00
    expect(nextSendWindow(saturdayNight, ist).toISOString()).toBe(mondayOpen);
    expect(nextSendWindow(fridayClose, ist).toISOString()).toBe(mondayOpen);
    expect(nextSendWindow(new Date('2026-10-09T02:30:00Z'), ist).toISOString()).toBe('2026-10-09T04:30:00.000Z'); // Fri 08:00 -> 10:00
    expect(nextSendWindow(saturdayNight, { ...ist, weekends: true }).toISOString()).toBe('2026-10-10T04:30:00.000Z');
  });

  it('explains itself', () => {
    expect(describeSendWindow(ist)).toBe('Mon–Fri 10:00–17:00');
    expect(formatLocal(new Date('2026-10-12T04:30:00Z'), 'Asia/Kolkata')).toBe('Mon 12 Oct, 10:00');
    expect(outsideSendWindow(fridayMorning, ist)).toBeNull();
    expect(outsideSendWindow(saturdayNight, ist)).toBe(
      'Real emails go out Mon–Fri 10:00–17:00 (SEND_HOURS, SEND_WEEKENDS); the next window opens Mon 12 Oct, 10:00.',
    );
  });
});

it('the bounce guard needs 3 bounces and more than 8 percent', () => {
  expect(tooManyBounces({ bounced: 2, sent: 10 })).toBe(false);
  expect(tooManyBounces({ bounced: 4, sent: 50 })).toBe(false);
  expect(tooManyBounces({ bounced: 6, sent: 50 })).toBe(true);
  expect(tooManyBounces({ bounced: 3, sent: 0 })).toBe(true);
});

it('first emails go only to confirmed mailboxes, unless unconfirmed ones are allowed', () => {
  expect(mayGetFirstEmail('valid', true)).toBe(true);
  for (const check of ['catch_all', 'unknown', null, 'invalid']) expect(mayGetFirstEmail(check, true)).toBe(false);
  for (const check of ['valid', 'catch_all', 'unknown', null]) expect(mayGetFirstEmail(check, false)).toBe(true);
  expect(mayGetFirstEmail('invalid', false)).toBe(false);
});
