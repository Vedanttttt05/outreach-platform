import { randomBytes } from 'node:crypto';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { env } from '../config/env.js';
import { mailHosts } from '../utils/dns.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';

// Asking a company's mail server whether a mailbox exists, without sending anything.
//
// The check goes as far as naming the recipient (RCPT TO) and then hangs up: no message is sent. A server
// that turns down a made-up address but takes the real one has told us the real one exists. A server that
// takes the made-up address too accepts everything ("catch-all"), so it proves nothing; and a server that
// won't talk to this machine (home connections are often on block lists) is "unknown", never "invalid".

const log = createLogger('mailbox');

/**
 * valid      the server takes this address and turns down a made-up one
 * invalid    the server says the mailbox doesn't exist (or the domain takes no mail)
 * catch_all  the server takes any address on the domain: this one may or may not exist
 * unknown    no answer either way (blocked, greylisted, timed out)
 */
export type MailboxStatus = 'valid' | 'invalid' | 'catch_all' | 'unknown';

export interface MailboxCheck {
  status: MailboxStatus;
  /** What the server said, for the log and the UI. */
  detail: string;
}

/** The first address of a group that the server accepts. */
export interface AcceptedAddress {
  email: string;
  check: MailboxCheck;
}

const SMTP_PORT = 25;
const CONNECT_TIMEOUT_MS = 12_000;
const REPLY_TIMEOUT_MS = 20_000;
/** Addresses asked about in one conversation (servers hang up on long lists of unknown recipients). */
const MAX_PER_CONVERSATION = 8;
/** Questions in one conversation when looking for a person's address. */
const MAX_QUESTIONS = 12;
/** A pause between conversations with one mail provider (Google, Microsoft... host thousands of domains). */
const providerLimiter = new RateLimiter(1_500);
/**
 * After this many refusals in a row a provider is left alone for the rest of the run: it has started
 * turning this machine away, and asking more only makes that last longer.
 */
const MAX_PROVIDER_REFUSALS = 4;
/**
 * After this many connections in a row that couldn't be made, a server that always answers is tried:
 * if that fails too, this network blocks outgoing port 25 and checking stops for the run.
 */
const MAX_UNREACHABLE = 6;
/** A mail server that is always up, to tell "these small servers are down" from "port 25 is blocked". */
const ALWAYS_UP = 'gmail-smtp-in.l.google.com';

const VALID: MailboxCheck = { status: 'valid', detail: 'the server accepts this address and refuses a made-up one' };
const CATCH_ALL: MailboxCheck = { status: 'catch_all', detail: 'the server accepts any address on this domain' };

// ─── What a server's answer means ───────────────────────────────────────────

/** Status codes that say "no such mailbox" whatever the wording (5.4.1 is Microsoft 365's). */
const NO_MAILBOX_CODE = /\b5\.1\.(?:1|10)\b|\b5\.4\.1\b|\b5\.2\.1\b/;
/** The server turning *us* away (block lists, policy), which says nothing about the mailbox. */
const REFUSED =
  /\b5\.7\.\d+\b|block|blacklist|black list|denied|spam|reputation|policy|not authori[sz]ed|\brbl\b|dnsbl|\bspf\b|relay|greylist|grey list|try again|rate limit|too many|not permitted|banned|listed (?:at|in|on)|protection/i;
const NO_MAILBOX_TEXT =
  /user unknown|unknown user|unknown recipient|no such (?:user|recipient|mailbox|address|person)|does ?n[o'’]t exist|not exist|recipient (?:address )?rejected|address rejected|invalid (?:recipient|mailbox|address)|mailbox (?:unavailable|not found|disabled|is disabled)|not found|no mailbox|not a valid|unrouteable|undeliverable|isn['’]?t a valid|couldn['’]?t be found|account (?:is )?(?:disabled|inactive|suspended)/i;

export function readReply(code: number, text: string): 'accepted' | 'no-mailbox' | 'unclear' {
  if (code >= 200 && code < 300) return 'accepted';
  if (code < 500) return 'unclear'; // 4xx: greylisting, "try again later"
  if (NO_MAILBOX_CODE.test(text)) return 'no-mailbox';
  if (REFUSED.test(text)) return 'unclear';
  return NO_MAILBOX_TEXT.test(text) ? 'no-mailbox' : 'unclear';
}

/** "aspmx.l.google.com" -> "google.com": the organisation running a mail server. */
export function providerOf(mailHost: string): string {
  const parts = mailHost.replace(/\.+$/, '').toLowerCase().split('.');
  return parts.length >= 2 ? parts.slice(-2).join('.') : mailHost;
}

// ─── One SMTP conversation ──────────────────────────────────────────────────

interface Reply {
  code: number;
  text: string;
}

/** Resolves once `socket` emits `event`; rejects on an error, a hang-up or the timeout. */
function connected(socket: Socket, event: 'connect' | 'secureConnect'): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer);
      socket.off(event, onReady).off('error', settle).off('close', onClose);
      if (error) {
        socket.on('error', () => undefined).destroy();
        reject(error);
      } else resolve();
    };
    const onReady = () => settle();
    const onClose = () => settle(new Error('the server hung up'));
    const timer = setTimeout(() => settle(new Error('timed out connecting')), CONNECT_TIMEOUT_MS);
    socket.once(event, onReady).once('error', settle).once('close', onClose);
  });
}

/** An SMTP conversation that goes no further than naming recipients. */
class Conversation {
  private buffer = '';
  private ended: Error | null = null;
  private wake: (() => void) | null = null;

  private constructor(private socket: Socket) {
    this.listen(socket);
  }

  static async open(host: string, port: number): Promise<Conversation> {
    const socket = connectTcp({ host, port });
    await connected(socket, 'connect');
    const talk = new Conversation(socket);
    try {
      await talk.greet(host);
      return talk;
    } catch (error) {
      talk.close();
      throw error;
    }
  }

  private listen(socket: Socket): void {
    const end = (error: Error) => {
      this.ended ??= error;
      this.wake?.();
    };
    socket
      .on('data', (chunk: Buffer) => {
        this.buffer += chunk.toString('utf8');
        this.wake?.();
      })
      .on('error', end)
      .on('close', () => end(new Error('the server hung up')));
  }

  /** The next whole reply in the buffer: lines "250-..." up to the last one, "250 ...". */
  private takeReply(): Reply | null {
    const lines: string[] = [];
    for (let from = 0; ; ) {
      const newline = this.buffer.indexOf('\n', from);
      if (newline < 0) return null;
      const line = this.buffer.slice(from, newline).trimEnd();
      from = newline + 1;
      lines.push(line.slice(4));
      if (line[3] === '-') continue;
      this.buffer = this.buffer.slice(from);
      return { code: /^\d{3}/.test(line) ? Number(line.slice(0, 3)) : 0, text: lines.filter(Boolean).join(' ') };
    }
  }

  private async reply(): Promise<Reply> {
    const deadline = Date.now() + REPLY_TIMEOUT_MS;
    for (;;) {
      const reply = this.takeReply();
      if (reply) return reply;
      if (this.ended) throw this.ended;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('timed out waiting for an answer');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  say(command: string): Promise<Reply> {
    this.socket.write(`${command}\r\n`);
    return this.reply();
  }

  private async greet(host: string): Promise<void> {
    const greeting = await this.reply();
    if (greeting.code !== 220) throw new Error(`greeting ${greeting.code} ${greeting.text}`.slice(0, 200));
    // Never the sender's own domain (claiming to be gmail.com is a lie servers punish) and never the PC's name.
    const hello = `mail-check.${randomBytes(3).toString('hex')}.local`;
    let answer = await this.say(`EHLO ${hello}`);
    if (answer.code !== 250) answer = await this.say(`HELO ${hello}`);
    if (answer.code !== 250) throw new Error(`hello ${answer.code} ${answer.text}`.slice(0, 200));
    // Encrypt when offered, as real mail servers do (some refuse senders that don't).
    if (!/STARTTLS/i.test(answer.text) || (await this.say('STARTTLS')).code !== 220) return;
    await this.encrypt(host);
    answer = await this.say(`EHLO ${hello}`);
    if (answer.code !== 250) throw new Error(`hello after TLS ${answer.code} ${answer.text}`.slice(0, 200));
  }

  private async encrypt(host: string): Promise<void> {
    this.socket.removeAllListeners('data').removeAllListeners('error').removeAllListeners('close');
    this.buffer = '';
    // Mail servers often have a certificate for another name; nothing private is said here.
    const secure = connectTls({ socket: this.socket, rejectUnauthorized: false, ...(isIP(host) ? {} : { servername: host }) });
    await connected(secure, 'secureConnect');
    this.socket = secure;
    this.listen(secure);
  }

  close(): void {
    if (this.ended) return;
    this.socket.end('QUIT\r\n');
    const { socket } = this;
    setTimeout(() => socket.destroy(), 3_000).unref();
  }
}

const madeUp = (domain: string) => `zz-${randomBytes(6).toString('hex')}-noone@${domain}`;

/** "550 5.1.1 No such user": what the server said, short enough to store. */
const said = ({ code, text }: Reply) => `${code} ${text}`.slice(0, 200);

/** Asks about a made-up address first: if the server takes it, it takes anything. */
async function askControl(talk: Conversation, domain: string, sender: string): Promise<{ answer: 'accepted' | 'no-mailbox' } | { refused: string }> {
  const from = await talk.say(`MAIL FROM:<${sender}>`);
  if (from.code !== 250) return { refused: `sender refused: ${said(from)}`.slice(0, 200) };
  const reply = await talk.say(`RCPT TO:<${madeUp(domain)}>`);
  const answer = readReply(reply.code, reply.text);
  return answer === 'unclear' ? { refused: said(reply) } : { answer };
}

/** Asks one server about addresses on one domain. */
async function askAll(talk: Conversation, domain: string, emails: readonly string[], sender: string): Promise<Map<string, MailboxCheck>> {
  const control = await askControl(talk, domain, sender);
  const results = new Map<string, MailboxCheck>();
  for (const email of emails) {
    if ('refused' in control) {
      results.set(email, { status: 'unknown', detail: control.refused });
      continue;
    }
    const reply = await talk.say(`RCPT TO:<${email}>`);
    const answer = readReply(reply.code, reply.text);
    if (answer === 'no-mailbox') results.set(email, { status: 'invalid', detail: said(reply) });
    else if (answer === 'unclear') results.set(email, { status: 'unknown', detail: said(reply) });
    else results.set(email, control.answer === 'accepted' ? CATCH_ALL : VALID);
  }
  return results;
}

/** For each group, the first address the server accepts. Null when the server won't say. */
async function askFirst(
  talk: Conversation,
  domain: string,
  groups: ReadonlyArray<readonly string[]>,
  sender: string,
): Promise<Array<AcceptedAddress | null> | null> {
  const control = await askControl(talk, domain, sender);
  if ('refused' in control) return null;
  if (control.answer === 'accepted') return groups.map((group) => (group[0] ? { email: group[0], check: CATCH_ALL } : null));
  const answers: Array<AcceptedAddress | null> = [];
  let asked = 0;
  for (const group of groups) {
    let hit: AcceptedAddress | null = null;
    for (const email of group) {
      if (asked++ >= MAX_QUESTIONS) break;
      const reply = await talk.say(`RCPT TO:<${email}>`);
      const answer = readReply(reply.code, reply.text);
      if (answer === 'accepted') hit = { email, check: VALID };
      if (answer !== 'no-mailbox') break; // found, or the server has stopped answering plainly: don't push it
    }
    answers.push(hit);
  }
  return answers;
}

async function port25Open(): Promise<boolean> {
  const socket = connectTcp({ host: ALWAYS_UP, port: SMTP_PORT });
  try {
    await connected(socket, 'connect');
    socket.on('error', () => undefined).destroy();
    return true;
  } catch {
    return false;
  }
}

// ─── Checks for one run ─────────────────────────────────────────────────────

export interface MailboxCheckerOptions {
  /** The address given as the sender (default GMAIL_USER). */
  sender?: string;
  /** For tests: where a domain's mail goes, and on which port its servers listen. */
  hostsOf?: (domain: string) => Promise<string[] | null>;
  port?: number;
}

/** What the rest of the app needs from a checker. */
export type AddressFinder = Pick<MailboxChecker, 'firstAccepted'>;

/**
 * Checks for one run: one conversation per provider at a time, with a pause between them. Answers are
 * remembered, so an address is asked about once.
 */
export class MailboxChecker {
  private readonly known = new Map<string, MailboxCheck>();
  private readonly refusals = new Map<string, number>();
  /** The last conversation with each provider: the next one waits for it. */
  private readonly turns = new Map<string, Promise<unknown>>();
  /** Connections in a row that failed outright. */
  private unreachable = 0;
  private blocked = false;
  private readonly sender: string;
  private readonly hostsOf: (domain: string) => Promise<string[] | null>;
  private readonly port: number;

  constructor(options: MailboxCheckerOptions = {}) {
    this.sender = options.sender ?? env.GMAIL_USER ?? 'postmaster@mail-check.local';
    this.hostsOf = options.hostsOf ?? mailHosts;
    this.port = options.port ?? SMTP_PORT;
  }

  /** No mail server can be reached at all: this network blocks outgoing port 25 (many do). */
  get offline(): boolean {
    return this.blocked;
  }

  private gaveUpOn(provider: string): boolean {
    return this.blocked || (this.refusals.get(provider) ?? 0) >= MAX_PROVIDER_REFUSALS;
  }

  /**
   * A connection failed. Small companies' own mail servers are often down or refuse home connections, so
   * a run of failures only means "blocked" when a server that is always up can't be reached either.
   */
  private async couldNotConnect(): Promise<void> {
    if (++this.unreachable < MAX_UNREACHABLE || this.blocked) return;
    this.unreachable = 0;
    this.blocked = !(await port25Open());
  }

  /** Runs `task` after the conversations already waiting for this provider. */
  private inTurn<T>(provider: string, task: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(provider) ?? Promise.resolve()).then(task);
    this.turns.set(
      provider,
      turn.catch(() => undefined),
    );
    return turn;
  }

  /** Talks to the domain's first server that answers (of its best two). `wasRefused`: it wouldn't say. */
  private async converse<T>(
    hosts: readonly string[],
    ask: (talk: Conversation) => Promise<T>,
    wasRefused: (result: T) => boolean,
  ): Promise<{ result: T } | { error: string }> {
    const provider = providerOf(hosts[0]!);
    let lastError = 'no answer';
    for (const host of hosts.slice(0, 2)) {
      await providerLimiter.acquire(provider);
      let result: T;
      try {
        const talk = await Conversation.open(host, this.port);
        try {
          result = await ask(talk);
        } finally {
          talk.close();
        }
      } catch (error) {
        lastError = errorMessage(error);
        await this.couldNotConnect();
        continue;
      }
      this.unreachable = 0;
      this.refusals.set(provider, wasRefused(result) ? (this.refusals.get(provider) ?? 0) + 1 : 0);
      if (this.gaveUpOn(provider)) log.warn({ provider }, 'A mail provider is refusing checks; leaving it alone for this run');
      return { result };
    }
    return { error: lastError };
  }

  /**
   * For each group of candidate addresses on `domain` (one person's possible addresses, likeliest first):
   * the first one the server accepts, or null. Asking stops at the first hit, so a person costs one
   * question when the likeliest shape is right. On a catch-all domain each group's first address comes
   * back marked "catch_all".
   */
  async firstAccepted(domain: string, groups: ReadonlyArray<readonly string[]>): Promise<Array<AcceptedAddress | null>> {
    const nothing = groups.map(() => null);
    const hosts = await this.hostsOf(domain);
    if (!hosts?.length) return nothing;
    const provider = providerOf(hosts[0]!);
    return this.inTurn(provider, async () => {
      if (this.gaveUpOn(provider)) return nothing;
      const talked = await this.converse(hosts, (talk) => askFirst(talk, domain, groups, this.sender), (answers) => answers === null);
      if ('error' in talked || !talked.result) return nothing;
      for (const answer of talked.result) if (answer) this.known.set(answer.email, answer.check);
      return talked.result;
    });
  }

  async check(email: string): Promise<MailboxCheck> {
    return (await this.checkMany([email])).get(email)!;
  }

  /** Every address's answer. Addresses are grouped by domain; domains are asked one after another. */
  async checkMany(emails: readonly string[]): Promise<Map<string, MailboxCheck>> {
    const byDomain = new Map<string, string[]>();
    for (const email of new Set(emails.map((e) => e.toLowerCase()))) {
      if (this.known.has(email)) continue;
      const domain = email.slice(email.indexOf('@') + 1);
      byDomain.set(domain, [...(byDomain.get(domain) ?? []), email]);
    }
    for (const [domain, group] of byDomain) {
      for (let i = 0; i < group.length; i += MAX_PER_CONVERSATION) {
        const answers = await this.checkDomain(domain, group.slice(i, i + MAX_PER_CONVERSATION));
        for (const [email, check] of answers) this.known.set(email, check);
      }
    }
    return new Map(emails.map((email) => [email, this.known.get(email.toLowerCase())!]));
  }

  private async checkDomain(domain: string, emails: readonly string[]): Promise<Map<string, MailboxCheck>> {
    const everyone = (status: MailboxStatus, detail: string) => new Map(emails.map((email) => [email, { status, detail: detail.slice(0, 200) }]));
    const hosts = await this.hostsOf(domain);
    if (!hosts) return everyone('unknown', "DNS didn't answer");
    if (hosts.length === 0) return everyone('invalid', `${domain} has no mail server`);
    const provider = providerOf(hosts[0]!);
    return this.inTurn(provider, async () => {
      if (this.gaveUpOn(provider)) return everyone('unknown', `${provider} is refusing checks from this connection`);
      const talked = await this.converse(
        hosts,
        (talk) => askAll(talk, domain, emails, this.sender),
        (answers) => [...answers.values()].every((check) => check.status === 'unknown'),
      );
      return 'error' in talked ? everyone('unknown', `couldn't reach the mail server (${talked.error})`) : talked.result;
    });
  }
}
