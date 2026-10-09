import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';
import { buildLeadIndex, classifyMessage, replyText, toInbound } from '../src/services/inbox.js';

const index = buildLeadIndex([
  { id: 1, email: 'hr@acme.in', messageIds: ['<first-1@gmail.com>', '<follow-1@gmail.com>'] },
  { id: 2, email: 'priya.patel@gmail.com', messageIds: ['<first-2@gmail.com>'] },
]);

const parse = async (raw: string) => toInbound(await simpleParser(raw.replace(/\n/g, '\r\n')));

const gmailBounce = `From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>
To: me@gmail.com
Auto-Submitted: auto-replied
Subject: Delivery Status Notification (Failure)
In-Reply-To: <first-1@gmail.com>
References: <first-1@gmail.com>
X-Failed-Recipients: hr@acme.in
Message-ID: <dsn-1@mx.google.com>
Date: Fri, 09 Oct 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: multipart/report; boundary="b1"; report-type=delivery-status

--b1
Content-Type: text/plain; charset="UTF-8"

Your message wasn't delivered to hr@acme.in because the address couldn't be found, or is unable to receive mail.

The response from the remote server was:
550 5.1.1 The email account that you tried to reach does not exist.

--b1
Content-Type: message/delivery-status

Reporting-MTA: dns; googlemail.com
Final-Recipient: rfc822; hr@acme.in
Action: failed
Status: 5.1.1

--b1--
`;

describe('classifyMessage', () => {
  it('recognises a Gmail bounce and says why', async () => {
    expect(classifyMessage(await parse(gmailBounce), index)).toEqual({
      type: 'BOUNCE',
      leadId: 1,
      snippet: "Your message wasn't delivered to hr@acme.in because the address couldn't be found, or is unable to receive mail.",
    });
  });

  it('finds the lead of a bounce from another server through the original message', async () => {
    const raw = `From: MAILER-DAEMON@mx.acme-host.net
To: me@gmail.com
Subject: Undelivered Mail Returned to Sender
Message-ID: <dsn-2@acme-host.net>
Date: Fri, 09 Oct 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: multipart/report; report-type=delivery-status; boundary="b2"

--b2
Content-Type: text/plain

This is the mail system. I'm sorry to have to inform you that your message could not be delivered.
<someone@acme.in>: host mx.acme-host.net said: 550 5.7.1 Mailbox unavailable

--b2
Content-Type: text/rfc822-headers

Message-ID: <first-1@gmail.com>
Subject: Backend internship at Acme

--b2--
`;
    expect(classifyMessage(await parse(raw), index)).toMatchObject({ type: 'BOUNCE', leadId: 1, snippet: expect.stringContaining('550 5.7.1') });
  });

  it('ignores "delivery delayed" notices: they are retried', async () => {
    const raw = gmailBounce.replace('(Failure)', '(Delay)').replace("Your message wasn't delivered", 'Delivery incomplete, will retry');
    expect(classifyMessage(await parse(raw), index)).toBeNull();
  });

  it('matches a reply by its thread and keeps only the new text', async () => {
    const raw = `From: Rahul Sharma <rahul@acme.in>
To: me@gmail.com
Subject: Re: Backend internship at Acme
In-Reply-To: <follow-1@gmail.com>
References: <first-1@gmail.com> <follow-1@gmail.com>
Message-ID: <r1@acme.in>
Date: Fri, 09 Oct 2026 11:00:00 +0530
Content-Type: text/plain; charset=utf-8

Hi, thanks for writing. Can you do a call on Monday?

On Thu, 8 Oct 2026 at 10:00, Me <me@gmail.com> wrote:
> Hi there,
> Bumping my note below.
`;
    expect(classifyMessage(await parse(raw), index)).toEqual({ type: 'REPLY', leadId: 1, snippet: 'Hi, thanks for writing. Can you do a call on Monday?' });
  });

  it('matches a fresh email from a colleague at the same company', async () => {
    const raw = `From: ceo@acme.in
To: me@gmail.com
Subject: Internship
Message-ID: <r2@acme.in>
Date: Fri, 09 Oct 2026 11:00:00 +0530

Send me your portfolio.
`;
    expect(classifyMessage(await parse(raw), index)).toMatchObject({ type: 'REPLY', leadId: 1 });
  });

  it('only matches Gmail-type addresses exactly, never by domain', async () => {
    const stranger = `From: someone@gmail.com
To: me@gmail.com
Subject: Hello
Message-ID: <x@gmail.com>
Date: Fri, 09 Oct 2026 11:00:00 +0530

Hi
`;
    expect(classifyMessage(await parse(stranger), index)).toBeNull();
    expect(classifyMessage(await parse(stranger.replace('someone@gmail.com', 'Priya.Patel@gmail.com')), index)).toMatchObject({ leadId: 2 });
  });

  it('records out-of-office answers as automatic replies', async () => {
    const raw = `From: hr@acme.in
To: me@gmail.com
Subject: Automatic reply: Backend internship at Acme
Auto-Submitted: auto-replied
In-Reply-To: <first-1@gmail.com>
Message-ID: <ooo@acme.in>
Date: Fri, 09 Oct 2026 11:00:00 +0530

I am out of office until Monday.
`;
    expect(classifyMessage(await parse(raw), index)).toMatchObject({ type: 'AUTO_REPLY', leadId: 1 });
  });

  it('treats "remove me" as an opt-out', async () => {
    const raw = `From: hr@acme.in
To: me@gmail.com
Subject: Re: Backend internship at Acme
In-Reply-To: <first-1@gmail.com>
Message-ID: <no@acme.in>
Date: Fri, 09 Oct 2026 11:00:00 +0530

Please remove me from your list.
`;
    expect(classifyMessage(await parse(raw), index)).toMatchObject({ type: 'OPT_OUT', leadId: 1 });
  });
});

describe('replyText', () => {
  it.each([
    ['Sounds good.\n\nOn Mon, 5 Oct 2026, 10:00 Me <me@gmail.com> wrote:\n> Hi', 'Sounds good.'],
    ['Sure\r\n\r\nFrom: Me <me@gmail.com>\r\nSent: Monday\r\n\r\nHi', 'Sure'],
    ['Thanks!\n-----Original Message-----\nFrom: me', 'Thanks!'],
    ['No quote here', 'No quote here'],
  ])('%j', (text, expected) => {
    expect(replyText(text)).toBe(expected);
  });
});
