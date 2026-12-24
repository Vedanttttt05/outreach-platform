import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { requireMailConfig } from '../config/env.js';
import {
  AUTO_REPLY_SUBJECT,
  BOUNCE_REASON,
  BOUNCE_SENDER,
  BOUNCE_SUBJECT,
  DELAY_NOTICE,
  GMAIL_IMAP,
  INBOX_LOOKBACK_DAYS,
  OPT_OUT,
  QUOTE_START,
} from '../config/sending.js';
import { prisma, type InboxEventType, type LeadStatus } from '../db/client.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { addDays } from '../utils/time.js';
import { markInboxChecked } from './appSettings.js';
import { recordAnswer, recordReply } from './conversations.js';
import { isFreeEmail } from './emailExtractor.js';
import { answerSent, cancelEmails, openEmails, OVER } from './outbox.js';

const log = createLogger('inbox');

/** Leads waiting for an answer: the only ones an incoming message can be about. */
export const AWAITING_REPLY: readonly LeadStatus[] = ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2'];

/** What we need from an incoming message. */
export interface InboundMessage {
  messageId: string | null;
  /** Sender address, lowercase. */
  from: string;
  subject: string;
  date: Date;
  inReplyTo: string | null;
  references: string[];
  /** Lowercase header names. */
  headers: ReadonlyMap<string, string>;
  /** Body text, plus the text of attached reports and original messages (for bounces). */
  text: string;
}

/** Ways to recognise which lead a message is about. */
export interface LeadIndex {
  byMessageId: ReadonlyMap<string, number>;
  byEmail: ReadonlyMap<string, number>;
  /** Company domains (not Gmail etc.) of leads, for replies from a colleague's address. */
  byDomain: ReadonlyMap<string, number>;
}

export interface ClassifiedMessage {
  type: InboxEventType;
  leadId: number;
  snippet: string | null;
}

const domainOf = (email: string) => email.slice(email.indexOf('@') + 1).toLowerCase();
const messageIds = (value: string | null | undefined) => value?.match(/<[^<>\s]+>/g) ?? [];

export function buildLeadIndex(leads: ReadonlyArray<{ id: number; email: string; messageIds: readonly string[] }>): LeadIndex {
  const byMessageId = new Map<string, number>();
  const byEmail = new Map<string, number>();
  const byDomain = new Map<string, number>();
  for (const lead of leads) {
    for (const id of lead.messageIds) byMessageId.set(id, lead.id);
    byEmail.set(lead.email.toLowerCase(), lead.id);
    if (!isFreeEmail(lead.email)) byDomain.set(domainOf(lead.email), lead.id);
  }
  return { byMessageId, byEmail, byDomain };
}

/** The new part of a reply: everything before the quoted email, whitespace collapsed. */
export function replyText(text: string): string {
  const start = text.search(QUOTE_START);
  return (start === -1 ? text : text.slice(0, start)).replace(/\s+/g, ' ').trim();
}

const isBounce = (msg: InboundMessage) =>
  BOUNCE_SENDER.test(msg.from) ||
  /multipart\/report/i.test(msg.headers.get('content-type') ?? '') ||
  msg.headers.has('x-failed-recipients') ||
  (BOUNCE_SUBJECT.test(msg.subject) && /mailer-daemon|postmaster|mail delivery/i.test(`${msg.from} ${msg.text.slice(0, 500)}`));

const isAutoReply = (msg: InboundMessage) => {
  const autoSubmitted = msg.headers.get('auto-submitted');
  return (
    (autoSubmitted !== undefined && !/^no\b/i.test(autoSubmitted)) ||
    msg.headers.has('x-autoreply') ||
    msg.headers.has('x-autorespond') ||
    /auto[_-]?reply/i.test(msg.headers.get('precedence') ?? '') ||
    AUTO_REPLY_SUBJECT.test(msg.subject.replace(/^(?:re|fwd?):\s*/i, ''))
  );
};

/** The lead a delivery report is about: failed recipients, then our Message-IDs or addresses in the report. */
function bouncedLead(msg: InboundMessage, index: LeadIndex): number | null {
  const failed = (msg.headers.get('x-failed-recipients') ?? '').toLowerCase().split(/[\s,]+/);
  for (const email of failed) if (index.byEmail.has(email)) return index.byEmail.get(email)!;
  for (const id of messageIds(msg.text)) if (index.byMessageId.has(id)) return index.byMessageId.get(id)!;
  const lower = msg.text.toLowerCase();
  for (const [email, leadId] of index.byEmail) if (lower.includes(email)) return leadId;
  return null;
}

/** The lead a reply is about: our Message-IDs in its thread headers, then the sender's address or company domain. */
function repliedLead(msg: InboundMessage, index: LeadIndex): number | null {
  for (const id of [...(msg.inReplyTo ? [msg.inReplyTo] : []), ...msg.references]) {
    if (index.byMessageId.has(id)) return index.byMessageId.get(id)!;
  }
  return index.byEmail.get(msg.from) ?? (isFreeEmail(msg.from) ? undefined : index.byDomain.get(domainOf(msg.from))) ?? null;
}

const clip = (text: string, max = 300) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** What an incoming message means for our leads, or null when it's about none of them. */
export function classifyMessage(msg: InboundMessage, index: LeadIndex): ClassifiedMessage | null {
  if (isBounce(msg)) {
    if (DELAY_NOTICE.test(`${msg.subject}\n${msg.text.slice(0, 2000)}`)) return null;
    const leadId = bouncedLead(msg, index);
    if (leadId === null) return null;
    const reason = msg.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => BOUNCE_REASON.test(line));
    return { type: 'BOUNCE', leadId, snippet: clip(reason ?? msg.subject, 300) };
  }
  const leadId = repliedLead(msg, index);
  if (leadId === null) return null;
  const reply = replyText(msg.text);
  if (isAutoReply(msg)) return { type: 'AUTO_REPLY', leadId, snippet: clip(reply || msg.subject) };
  if (OPT_OUT.test(reply)) return { type: 'OPT_OUT', leadId, snippet: clip(reply) };
  return { type: 'REPLY', leadId, snippet: clip(reply || msg.subject) };
}

const headerText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(headerText).join(', ');
  if (value && typeof value === 'object' && 'value' in value) {
    const v = (value as { value: unknown; params?: Record<string, string> }).value;
    const params = (value as { params?: Record<string, string> }).params ?? {};
    return [String(v), ...Object.entries(params).map(([k, p]) => `${k}=${p}`)].join('; ');
  }
  return value === undefined || value === null ? '' : String(value);
};

/** A parsed message (mailparser) as the classifier sees it. */
export function toInbound(parsed: ParsedMail): InboundMessage {
  const headers = new Map<string, string>();
  for (const [key, value] of parsed.headers) headers.set(key.toLowerCase(), headerText(value));
  const reports = parsed.attachments
    .filter((a) => /^(?:message|text)\//i.test(a.contentType))
    .map((a) => a.content.toString('utf8'));
  const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? messageIds(parsed.references) : [];
  return {
    messageId: parsed.messageId ?? null,
    from: (parsed.from?.value[0]?.address ?? '').toLowerCase(),
    subject: parsed.subject ?? '',
    date: parsed.date ?? new Date(),
    inReplyTo: parsed.inReplyTo ?? null,
    references,
    headers,
    text: [parsed.text ?? '', ...reports].join('\n'),
  };
}

/** The company an email you sent went to (its thread, a contact there, or anyone at its domain), or null. */
export function answeredLead(message: { to: readonly string[]; thread: readonly string[] }, index: LeadIndex): number | null {
  for (const id of message.thread) if (index.byMessageId.has(id)) return index.byMessageId.get(id)!;
  for (const raw of message.to) {
    const email = raw.toLowerCase();
    const leadId = index.byEmail.get(email) ?? (isFreeEmail(email) ? undefined : index.byDomain.get(domainOf(email)));
    if (leadId !== undefined) return leadId;
  }
  return null;
}

export interface InboxSummary {
  mailbox: string;
  /** Messages since the first email still waiting for an answer. */
  scanned: number;
  replies: number;
  autoReplies: number;
  bounces: number;
  optOuts: number;
  /** Conversations where you wrote back since. */
  answered: number;
}

const HEADERS = ['references', 'in-reply-to', 'auto-submitted', 'x-failed-recipients', 'content-type'];

function parseHeaderBlock(raw: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

/** Gmail's "All Mail" (replies you archived are there too), else the inbox. */
async function mailboxToScan(client: ImapFlow): Promise<string> {
  const boxes = await client.list();
  return boxes.find((box) => box.specialUse === '\\All')?.path ?? 'INBOX';
}

/**
 * Reads Gmail over IMAP for replies, automatic answers and bounces to the emails we sent, records
 * each as an InboxEvent and updates the lead: REPLIED, UNSUBSCRIBED or BOUNCED. In conversations already going,
 * notes who wrote last, them or you. Safe to run again.
 */
export async function checkInbox(options: { signal?: AbortSignal } = {}): Promise<InboxSummary> {
  const config = requireMailConfig();
  const summary: InboxSummary = { mailbox: '', scanned: 0, replies: 0, autoReplies: 0, bounces: 0, optOuts: 0, answered: 0 };
  const select = { id: true, email: true, companyId: true, emailLogs: { select: { messageId: true, sentAt: true, queuedAt: true } } } as const;
  const [waiting, talking] = await Promise.all([
    // An email that isn't settled may have reached them: an answer to it counts too, and proves that it did.
    prisma.lead.findMany({ where: { OR: [{ status: { in: [...AWAITING_REPLY] } }, { status: { notIn: OVER }, emailLogs: { some: { sentAt: null } } }] }, select }),
    prisma.lead.findMany({ where: { status: 'REPLIED', company: { conversation: { isNot: null } } }, select }),
  ]);
  const watched = [...talking, ...waiting];
  const times = watched.flatMap((l) => l.emailLogs.map((e) => (e.sentAt ?? e.queuedAt)?.getTime() ?? Infinity));
  const firstSent = times.length > 0 ? new Date(Math.min(...times, Date.now())) : null;
  if (!firstSent) {
    await markInboxChecked();
    return summary;
  }
  const index = buildLeadIndex(watched.map((l) => ({ id: l.id, email: l.email, messageIds: l.emailLogs.map((e) => e.messageId) })));
  const companyOf = new Map(watched.map((l) => [l.id, l.companyId]));
  const inConversation = new Set(talking.map((l) => l.id));
  const answers: Array<{ leadId: number; at: Date }> = [];
  const own = config.user.toLowerCase();

  const client = new ImapFlow({ ...GMAIL_IMAP, auth: { user: config.user, pass: config.appPassword }, logger: false });
  const found: Array<ClassifiedMessage & { msg: InboundMessage }> = [];
  try {
    await client.connect();
  } catch (error) {
    const reason = errorMessage(error);
    throw new Error(/auth|credential|login/i.test(reason)
      ? `Gmail refused the IMAP login (${reason}). Check GMAIL_USER and GMAIL_APP_PASSWORD (an App Password).`
      : `Couldn't connect to Gmail over IMAP: ${reason}`);
  }
  try {
    summary.mailbox = await mailboxToScan(client);
    const lock = await client.getMailboxLock(summary.mailbox);
    try {
      const since = new Date(Math.max(addDays(firstSent, -1).getTime(), addDays(new Date(), -INBOX_LOOKBACK_DAYS).getTime()));
      const uids = (await client.search({ since }, { uid: true })) || [];
      summary.scanned = uids.length;
      const candidates: number[] = [];
      if (uids.length > 0) {
        for await (const msg of client.fetch(uids, { uid: true, envelope: true, headers: HEADERS }, { uid: true })) {
          const from = (msg.envelope?.from?.[0]?.address ?? '').toLowerCase();
          const headers = parseHeaderBlock(msg.headers?.toString('utf8') ?? '');
          const thread = [...messageIds(msg.envelope?.inReplyTo), ...messageIds(headers.get('references'))];
          if (from === own) {
            // Yours: an answer to them, unless the app sent it.
            const to = [...(msg.envelope?.to ?? []), ...(msg.envelope?.cc ?? [])].flatMap((a) => (a.address ? [a.address] : []));
            const leadId = index.byMessageId.has(msg.envelope?.messageId ?? '') ? null : answeredLead({ to, thread }, index);
            if (leadId !== null && msg.envelope?.date) answers.push({ leadId, at: new Date(msg.envelope.date) });
            continue;
          }
          const related =
            BOUNCE_SENDER.test(`${from} ${msg.envelope?.from?.[0]?.name ?? ''}`) ||
            headers.has('x-failed-recipients') ||
            thread.some((id) => index.byMessageId.has(id)) ||
            index.byEmail.has(from) ||
            (!isFreeEmail(from) && index.byDomain.has(domainOf(from)));
          if (related) candidates.push(msg.uid);
        }
      }
      for (const uid of candidates) {
        if (options.signal?.aborted) break;
        const full = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!full || !full.source) continue;
        const msg = toInbound(await simpleParser(full.source));
        const classified = classifyMessage(msg, index);
        // Once they've answered, anything they write is the next message (and their signature isn't an opt-out).
        if (classified && inConversation.has(classified.leadId)) {
          if (classified.type === 'REPLY' || classified.type === 'OPT_OUT') found.push({ ...classified, type: 'REPLY', msg });
        } else if (classified) found.push({ ...classified, msg });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }

  // The oldest first, so the last message decides whose turn it is.
  for (const event of found.sort((a, b) => a.msg.date.getTime() - b.msg.date.getTime())) {
    const messageId = event.msg.messageId ?? `<no-id-${event.leadId}-${event.msg.date.getTime()}@inbox>`;
    const created = await prisma.inboxEvent.createMany({
      data: [{
        leadId: event.leadId,
        type: event.type,
        messageId,
        fromEmail: event.msg.from || 'unknown',
        subject: event.msg.subject || null,
        snippet: event.snippet,
        receivedAt: event.msg.date,
      }],
      skipDuplicates: true,
    });
    const companyId = companyOf.get(event.leadId) ?? null;
    if (event.type === 'REPLY' && companyId !== null) await recordReply(companyId, event.msg.date, 'email');
    if (created.count === 0) continue; // recorded by an earlier check
    if (event.type === 'REPLY') summary.replies++;
    if (event.type === 'AUTO_REPLY') summary.autoReplies++;
    if (event.type === 'BOUNCE') summary.bounces++;
    if (event.type === 'OPT_OUT') summary.optOuts++;
    const status: LeadStatus | null =
      event.type === 'REPLY' ? 'REPLIED' : event.type === 'OPT_OUT' ? 'UNSUBSCRIBED' : event.type === 'BOUNCE' ? 'BOUNCED' : null;
    if (status) {
      await prisma.lead.updateMany({ where: { id: event.leadId, status: { notIn: OVER } }, data: { status } });
      log.info({ leadId: event.leadId, from: event.msg.from }, `${event.type.toLowerCase().replace('_', ' ')}: ${event.snippet ?? ''}`);
    }
    await noteArrived(event.leadId, event.msg);
    // Nothing that waits goes out to them any more: to nobody at the company, or after a bounce not to this contact.
    if (status) await cancelEmails(status === 'BOUNCED' || companyId === null ? { id: event.leadId } : { companyId }, status === 'BOUNCED' ? 'the last email bounced' : 'they answered');
  }
  for (const { leadId, at } of answers) {
    const companyId = companyOf.get(leadId) ?? null;
    if (companyId !== null && (await recordAnswer(companyId, at))) summary.answered++;
  }
  if (!options.signal?.aborted) await markInboxChecked();
  return summary;
}

/** An answer to an email nobody knew about, or a bounce of it, proves that it went out. */
async function noteArrived(leadId: number, msg: InboundMessage): Promise<void> {
  const about = new Set([...messageIds(msg.inReplyTo), ...msg.references, ...messageIds(msg.text)]);
  for (const { id, email } of await openEmails({ id: leadId })) {
    if (email.state !== 'unknown' || !about.has(email.messageId)) continue;
    await answerSent(id).catch((error: unknown) => {
      if (!(error instanceof UserError)) throw error; // the Sent folder just told as well
    });
  }
}
