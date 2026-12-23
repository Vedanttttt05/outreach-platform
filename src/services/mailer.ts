import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import type { MailConfig } from '../config/env.js';
import { GMAIL_SMTP } from '../config/sending.js';

export const DRY_RUN_LOG = 'logs/dry-run.log';

export interface OutgoingEmail {
  to: { email: string; name: string | null };
  subject: string;
  text: string;
  html: string;
  /** "<uuid@gmail.com>": chosen before sending, so it's known (and logged) whatever happens. */
  messageId: string;
  /** Follow-ups: the email they answer, and the whole thread, so they land in the same conversation. */
  inReplyTo?: string | null;
  references?: readonly string[];
  /** A file to attach (the resume, on first emails) and the name the recipient sees. */
  attachment?: { path: string; filename: string } | null;
}

export interface Mailer {
  /** True when nothing actually leaves the machine. */
  readonly dryRun: boolean;
  send(email: OutgoingEmail): Promise<void>;
  close(): void;
}

/** The server refused this address for good (550 user unknown...): the lead bounced, others can go on. */
export class RecipientRejectedError extends Error {
  override name = 'RecipientRejectedError';
}

/** A problem with the sending account (wrong password, daily quota): nothing else will go through either. */
export class MailAccountError extends Error {
  override name = 'MailAccountError';
}

export function newMessageId(fromAddress: string): string {
  return `<${randomUUID()}@${fromAddress.split('@')[1] ?? 'localhost'}>`;
}

interface SmtpError {
  code?: string;
  responseCode?: number;
  response?: string;
  command?: string;
  message?: string;
}

/** Turns nodemailer's errors into what the sender should do about them. */
export function classifySmtpError(error: unknown): Error {
  const e = (error ?? {}) as SmtpError;
  const detail = e.response ?? e.message ?? String(error);
  if (e.code === 'EAUTH' || e.responseCode === 534 || e.responseCode === 535) {
    return new MailAccountError(
      `Gmail refused the login (${detail}). GMAIL_APP_PASSWORD must be an App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password.`,
    );
  }
  if (/\b5\.4\.5\b|sending (?:limit|quota) exceeded/i.test(detail)) {
    return new MailAccountError(`Gmail's daily sending limit is reached (${detail}). Try again tomorrow.`);
  }
  if (e.responseCode !== undefined && e.responseCode >= 500 && /^RCPT/i.test(e.command ?? '')) {
    return new RecipientRejectedError(detail);
  }
  return error instanceof Error ? error : new Error(detail);
}

function message(from: { name: string; address: string }, email: OutgoingEmail): SendMailOptions {
  return {
    from,
    to: email.to.name ? { name: email.to.name, address: email.to.email } : email.to.email,
    subject: email.subject,
    text: email.text,
    html: email.html,
    messageId: email.messageId,
    ...(email.inReplyTo ? { inReplyTo: email.inReplyTo } : {}),
    ...(email.references?.length ? { references: [...email.references] } : {}),
    attachments: email.attachment ? [{ filename: email.attachment.filename, path: email.attachment.path, contentType: 'application/pdf' }] : [],
  };
}

/** Sends through Gmail's SMTP server with an App Password. */
export function createGmailMailer(config: MailConfig): Mailer {
  const transport = nodemailer.createTransport({
    host: GMAIL_SMTP.host,
    port: GMAIL_SMTP.port,
    secure: true,
    auth: { user: config.user, pass: config.appPassword },
  });
  const from = { name: config.senderName, address: config.user };
  return {
    dryRun: false,
    async send(email) {
      let info: { rejected?: unknown[] };
      try {
        info = await transport.sendMail(message(from, email));
      } catch (error) {
        throw classifySmtpError(error);
      }
      if (info.rejected && info.rejected.length > 0) throw new RecipientRejectedError(`${email.to.email} was refused by the server`);
    },
    close: () => transport.close(),
  };
}

/** Logs in to Gmail's SMTP server without sending anything. */
export async function verifySmtp(config: Pick<MailConfig, 'user' | 'appPassword'>): Promise<void> {
  const transport = nodemailer.createTransport({ host: GMAIL_SMTP.host, port: GMAIL_SMTP.port, secure: true, auth: { user: config.user, pass: config.appPassword } });
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

/** Readable record of an email for logs/dry-run.log. */
export function describeEmail(from: string, email: OutgoingEmail, when = new Date()): string {
  return [
    `──── ${when.toISOString()} · dry run, nothing was sent`,
    `From: ${from}`,
    `To: ${email.to.name ? `${email.to.name} <${email.to.email}>` : email.to.email}`,
    `Subject: ${email.subject}`,
    email.inReplyTo ? `In-Reply-To: ${email.inReplyTo}` : null,
    `Attachment: ${email.attachment ? email.attachment.filename : '(none)'}`,
    '',
    email.text,
    '',
    '',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** Writes each email to logs/dry-run.log instead of sending it. */
export function createDryRunMailer(from: string, logFile = DRY_RUN_LOG): Mailer {
  return {
    dryRun: true,
    async send(email) {
      await mkdir(dirname(logFile), { recursive: true });
      await appendFile(logFile, describeEmail(from, email), 'utf8');
    },
    close: () => undefined,
  };
}
