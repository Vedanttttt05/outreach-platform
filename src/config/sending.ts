// Sending and inbox rules (services/outreach.ts, services/inbox.ts). Edit freely.

/** `secure`: TLS from the start. */
export interface MailServer {
  host: string;
  port: number;
  secure: boolean;
}
export const GMAIL_SMTP: Readonly<MailServer> = { host: 'smtp.gmail.com', port: 465, secure: true };
export const GMAIL_IMAP: Readonly<MailServer> = { host: 'imap.gmail.com', port: 993, secure: true };

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** How emails go out through the outbox (nodemailer-outbox), in milliseconds. */
export const OUTBOX = {
  /** How often its worker looks for something to do, while it runs. */
  pollMs: 2 * SECOND,
  /** It gives up on one try after this long... */
  sendTimeoutMs: 2 * MINUTE,
  /** ...and when nothing was heard of a try for this long, nobody knows whether the email went out. */
  leaseMs: 3 * MINUTE,
  /** When to look for such an email in the Sent folder, counted from then. After the last look it's up to you. */
  sentChecks: [5 * SECOND, 15 * SECOND, 45 * SECOND, ...[2, 5, 10, 20, 40, 75].map((minutes) => minutes * MINUTE)],
  /** An email that certainly didn't go out is tried again after this long, then twice as long, and so on for half a day. */
  retry: { baseDelayMs: 30 * SECOND },
  /** A run goes on when nobody knows for this long what became of an email. */
  patienceMs: 30 * SECOND,
  /** While the worker runs for an open email, the app looks this often whether it's still needed. */
  tendMs: 5 * SECOND,
  /** In sending hours the open emails are looked at this often anyway: another computer may have changed something. */
  lookMs: 20 * MINUTE,
  /** A resend that isn't possible yet is tried again after this long. */
  resendAgainMs: 2 * MINUTE,
};
/** A follow-up only goes out when the inbox was checked in the last hours: they may have answered. */
export const INBOX_FRESH_HOURS = 4;

/**
 * Sending pauses when, over the last `days`, at least `minBounces` first emails bounced and they are
 * more than `maxRate` of those sent. Many bounces get a Gmail account flagged; fix the data first.
 */
export const BOUNCE_GUARD = { days: 14, minBounces: 3, maxRate: 0.08 } as const;

/**
 * Emails a day, follow-ups included, in the first and second week of real sending (with SEND_WARMUP), before
 * DAILY_LIMIT and FOLLOWUP_DAILY_LIMIT count in full.
 * A new sender that jumps straight to its full volume of cold email looks like spam to Gmail.
 */
export const WARMUP_DAILY_LIMITS = [10, 18] as const;

/** How far back an inbox check reads (older mail was read by earlier checks). */
export const INBOX_LOOKBACK_DAYS = 45;

/** Senders of delivery-failure reports. */
export const BOUNCE_SENDER = /mailer-daemon|postmaster|mail delivery (?:subsystem|system)|delivery status notification/i;
export const BOUNCE_SUBJECT =
  /undeliver|delivery status notification \(failure\)|delivery failure|failure notice|returned mail|mail delivery failed|could not be delivered|address not found|delivery has failed/i;
/** Reports that delivery is only delayed (it will be retried): not a bounce. */
export const DELAY_NOTICE = /\(delay\)|delivery delayed|will (?:retry|be retried)|still trying|not yet been delivered/i;
/** The line of a bounce report that says why. */
export const BOUNCE_REASON =
  /\b5\d\d\b|\b5\.\d\.\d+\b|does ?n[o']t exist|no such user|user unknown|unknown user|not found|address couldn['’]t be found|mailbox (?:unavailable|full|disabled)|rejected|couldn['’]t be delivered|domain.*(?:not found|doesn['’]t exist)/i;

/** Automatic replies (out of office...): recorded, but they don't count as a reply. */
export const AUTO_REPLY_SUBJECT = /^(?:auto(?:matic)?[\s-]?(?:reply|response)|autoreply|out of (?:the )?office|away from (?:the )?office|on leave|on vacation|thank you for (?:your )?(?:email|mail|contacting))/i;

/** A reply asking not to be emailed again: the lead becomes UNSUBSCRIBED. */
export const OPT_OUT = /\bunsubscribe\b|\bremove me\b|\bstop (?:emailing|mailing|sending|contacting)\b|\b(?:do not|don['’]t) (?:email|mail|contact) (?:me|us)\b|\btake me off\b/i;

/** Where a reply stops and the quoted earlier email begins. */
export const QUOTE_START = /^(?:>|On .{5,200}wrote:?$|-{2,}\s*Original Message\s*-{2,}|_{5,}|From: .+|Sent from my )/im;

/** Answer replies within this many days: after that they're marked as waiting too long. */
export const REPLY_WITHIN_DAYS = 2;

/** Companies on the LinkedIn page's list each day. Many more invitations than this look like spam to LinkedIn. */
export const LINKEDIN_A_DAY = 10;
