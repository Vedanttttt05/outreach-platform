import { describe, expect, it } from 'vitest';
import { classifySmtpError, describeEmail, MailAccountError, RecipientRejectedError } from '../src/services/mailer.js';
import { buildEmail, followupDue, nextFollowupAt, type OutreachLead } from '../src/services/outreach.js';
import { startOfDay } from '../src/utils/time.js';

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
