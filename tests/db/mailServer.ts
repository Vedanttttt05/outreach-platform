import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { GMAIL_IMAP, GMAIL_SMTP, type MailServer } from '../../src/config/sending.js';
import { sleep } from '../../src/utils/delay.js';

// A mail server for the tests, on this computer: takes emails over SMTP, keeps a copy of each in Sent as Gmail
// does, and lets the inbox be read over IMAP. It counts what it accepted, whatever the app believes. A test can
// step in at any moment of a delivery: refuse, hang up, or stop the app right there.

/**
 * The moments of a delivery: the client connected, logged in, named the recipient, asked to send the text, sent
 * all of it (not accepted yet), had it accepted (before hearing so), and was told.
 */
export type Step = 'connect' | 'login' | 'recipient' | 'data' | 'body' | 'accepted' | 'told';
/** What the server does there: hang up, or give this reply instead. Nothing: it goes on as usual. */
export type Reaction = 'hang up' | `${number}${' ' | '-'}${string}` | void;

export interface StoredEmail {
  raw: string;
  headers: ReadonlyMap<string, string>;
  to: string;
  at: Date;
}

export interface MailServerForTests {
  /** Emails the server accepted, oldest first: the recipient has them, and so has Sent. */
  readonly accepted: StoredEmail[];
  /** Called at each step of a delivery. */
  onStep: (step: Step, to: string) => Reaction | Promise<Reaction>;
  /** False: the mailbox can't be read. */
  imapWorks: boolean;
  /** How long a search in the mailbox takes. */
  searchMs: number;
  /** Puts a message in the inbox. */
  receive(message: { from: string; subject: string; text: string; inReplyTo?: string; headers?: Record<string, string> }): void;
  /** Everything back to the start. */
  reset(): void;
  readonly ports: { smtp: number; imap: number };
  close(): Promise<void>;
}

/** Points the app at this server instead of Gmail. */
export function useMailServer({ smtp, imap }: { smtp: number; imap: number }): void {
  const here = (port: number): MailServer => ({ host: '127.0.0.1', port, secure: false });
  Object.assign(GMAIL_SMTP, here(smtp));
  Object.assign(GMAIL_IMAP, here(imap));
}

export async function startMailServer(): Promise<MailServerForTests> {
  const accepted: StoredEmail[] = [];
  const received: StoredEmail[] = [];
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket.on('error', () => undefined).on('close', () => sockets.delete(socket)));
  };
  const listen = async (server: Server) => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  };
  const smtp = createServer((socket) => (track(socket), void speakSmtp(socket, state).catch(() => socket.destroy())));
  const imap = createServer((socket) => (track(socket), state.imapWorks ? speakImap(socket, { accepted, received }, () => sleep(state.searchMs)) : socket.destroy()));
  const state: MailServerForTests = {
    accepted,
    onStep: () => undefined,
    imapWorks: true,
    searchMs: 0,
    receive: ({ from, subject, text, inReplyTo, headers = {} }) => {
      const at = new Date();
      const lines = { From: from, To: 'you@gmail.com', Subject: subject, Date: at.toUTCString(), 'Message-ID': `<${received.length + 1}.${at.getTime()}@their.example>`, ...(inReplyTo ? { 'In-Reply-To': inReplyTo, References: inReplyTo } : {}), 'Content-Type': 'text/plain; charset=utf-8', ...headers };
      received.push(store(`${Object.entries(lines).map(([name, value]) => `${name}: ${value}`).join('\r\n')}\r\n\r\n${text}\r\n`, 'you@gmail.com', at));
    },
    reset: () => {
      accepted.length = received.length = 0;
      state.onStep = () => undefined;
      state.imapWorks = true;
      state.searchMs = 0;
    },
    ports: { smtp: await listen(smtp), imap: await listen(imap) },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([smtp, imap].map((server) => new Promise((resolve) => server.close(resolve))));
    },
  };
  return state;
}

const headerPart = (raw: string) => raw.slice(0, raw.indexOf('\r\n\r\n') + 2);

function store(raw: string, to: string, at = new Date()): StoredEmail {
  const headers = new Map<string, string>();
  for (const line of headerPart(raw).replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
  }
  return { raw, headers, to, at };
}

/** The next part of what the client sends, up to this ending. */
function reader(socket: Socket): (ending: string) => Promise<string> {
  let buffer = '';
  let wake: () => void = () => undefined;
  socket.setEncoding('latin1');
  socket.on('data', (chunk: string) => ((buffer += chunk), wake()));
  socket.on('close', () => wake());
  return async (ending) => {
    for (;;) {
      const end = buffer.indexOf(ending);
      if (end >= 0) {
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + ending.length);
        return part;
      }
      if (socket.destroyed) throw new Error('The client hung up');
      await new Promise<void>((resolve) => (wake = resolve));
    }
  };
}

// ─── SMTP ───────────────────────────────────────────────────────────────────

async function speakSmtp(socket: Socket, server: MailServerForTests): Promise<void> {
  const next = reader(socket);
  let to = '';
  /** Lets the test step in. False: it did, so the usual reply isn't given. */
  const at = async (step: Step): Promise<boolean> => {
    const reaction = await server.onStep(step, to);
    if (reaction === 'hang up') socket.destroy();
    else if (reaction) socket.write(`${reaction}\r\n`);
    return !reaction;
  };
  if (await at('connect')) socket.write('220 fake ESMTP\r\n');
  for (;;) {
    const line = await next('\r\n');
    const command = line.toUpperCase();
    if (command.startsWith('EHLO')) socket.write('250-fake\r\n250-AUTH PLAIN\r\n250-SIZE 35882577\r\n250 8BITMIME\r\n');
    else if (command.startsWith('AUTH')) (await at('login')) && socket.write('235 2.7.0 Accepted\r\n');
    else if (command.startsWith('RCPT')) {
      to = /<([^>]+)>/.exec(line)![1]!.toLowerCase();
      if (await at('recipient')) socket.write('250 2.1.5 OK\r\n');
    } else if (command === 'DATA') {
      if (!(await at('data'))) continue;
      socket.write('354 Go ahead\r\n');
      const raw = `${(await next('\r\n.\r\n')).replace(/\r\n\.\./g, '\r\n.')}\r\n`;
      if (!(await at('body'))) continue;
      server.accepted.push(store(raw, to));
      if (!(await at('accepted'))) continue;
      socket.write('250 2.0.0 OK\r\n');
      await at('told');
    } else if (command === 'QUIT') return void socket.end('221 2.0.0 Bye\r\n');
    else socket.write('250 2.1.0 OK\r\n');
  }
}

// ─── IMAP ───────────────────────────────────────────────────────────────────

type Mailboxes = { accepted: readonly StoredEmail[]; received: readonly StoredEmail[] };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const quoted = (text: string | undefined) => (text === undefined ? 'NIL' : `"${text.replace(/["\\]/g, '\\$&')}"`);
const literal = (text: string) => `{${Buffer.byteLength(text, 'latin1')}}\r\n${text}`;
const address = (header: string | undefined) => {
  const email = /([^<>\s"]+)@([^<>\s"]+)/.exec(header ?? '');
  return email ? `((NIL NIL ${quoted(email[1])} ${quoted(email[2])}))` : 'NIL';
};
function envelope({ headers }: StoredEmail): string {
  const [from, to] = [address(headers.get('from')), address(headers.get('to'))];
  return `(${quoted(headers.get('date'))} ${quoted(headers.get('subject'))} ${from} ${from} ${from} ${to} NIL NIL ${quoted(headers.get('in-reply-to'))} ${quoted(headers.get('message-id'))})`;
}

/** The parts of IMAP the app uses: find the Sent and All Mail folders, search them by header or date, read messages. */
async function speakImap(socket: Socket, { accepted, received }: Mailboxes, searching: () => Promise<void>): Promise<void> {
  const next = reader(socket);
  const all = () => [...accepted, ...received].sort((a, b) => a.at.getTime() - b.at.getTime());
  let open: readonly StoredEmail[] = [];
  socket.write('* OK [CAPABILITY IMAP4rev1 SPECIAL-USE] fake\r\n');
  for (;;) {
    let line: string;
    try {
      line = await next('\r\n');
    } catch {
      return;
    }
    const [, tag, rest] = /^(\S+) (.*)$/s.exec(line)!;
    const command = rest!.toUpperCase();
    const say = (...lines: string[]) => socket.write(lines.map((text) => `* ${text}\r\n`).join(''), 'latin1');
    let done = 'OK done';
    if (command.startsWith('CAPABILITY')) say('CAPABILITY IMAP4rev1 SPECIAL-USE');
    else if (command.endsWith('"" ""')) say('LIST (\\Noselect) "/" ""'); // only asks for the separator
    else if (command.startsWith('LIST')) say('LIST (\\HasNoChildren) "/" "INBOX"', 'LIST (\\All \\HasNoChildren) "/" "[Gmail]/All Mail"', 'LIST (\\HasNoChildren \\Sent) "/" "[Gmail]/Sent Mail"');
    else if (/^(SELECT|EXAMINE)/.test(command)) {
      open = command.includes('SENT') ? [...accepted] : all();
      say('FLAGS (\\Seen)', `${open.length} EXISTS`, 'OK [UIDVALIDITY 1] ok', `OK [UIDNEXT ${open.length + 1}] ok`);
      done = `OK [${command.startsWith('EXAMINE') ? 'READ-ONLY' : 'READ-WRITE'}] open`;
    } else if (command.startsWith('UID SEARCH')) {
      const header = /HEADER "?([^\s"]+)"? (?:"([^"]*)"|(\S+))/i.exec(rest!);
      const since = /SINCE (\d+)-(\w+)-(\d+)/i.exec(rest!);
      const from = since ? Date.UTC(Number(since[3]), MONTHS.indexOf(since[2]!), Number(since[1])) : 0;
      const matches = open.flatMap((email, i) => {
        const value = header && email.headers.get(header[1]!.toLowerCase());
        const found = header ? value !== undefined && value !== null && value.includes(header[2] ?? header[3] ?? '') : email.at.getTime() >= from;
        return found ? [i + 1] : [];
      });
      await searching();
      say(['SEARCH', ...matches].join(' '));
    } else if (/^(UID )?FETCH/.test(command)) {
      const wanted = /FETCH (\S+)/.exec(command)![1]!.split(',').flatMap((range) => {
        const [first, last = first] = range.split(':').map((n) => (n === '*' ? open.length : Number(n)));
        return open.map((_, i) => i + 1).filter((n) => n >= first! && n <= last!);
      });
      const fields = /HEADER\.FIELDS \(([^)]*)\)/i.exec(rest!)?.[1];
      for (const n of wanted) {
        const email = open[n - 1]!;
        const parts = [`UID ${n}`];
        if (command.includes('ENVELOPE')) parts.push(`ENVELOPE ${envelope(email)}`);
        if (fields !== undefined) {
          const names = fields.replaceAll('"', '').toLowerCase().split(/\s+/);
          parts.push(`BODY[HEADER.FIELDS (${fields})] ${literal(`${names.flatMap((name) => (email.headers.has(name) ? [`${name}: ${email.headers.get(name)}\r\n`] : [])).join('')}\r\n`)}`);
        } else if (/BODY(\.PEEK)?\[\]/.test(command)) parts.push(`BODY[] ${literal(email.raw)}`);
        say(`${n} FETCH (${parts.join(' ')})`);
      }
    } else if (command.startsWith('LOGOUT')) return void socket.end(`* BYE\r\n${tag} OK bye\r\n`);
    socket.write(`${tag} ${done}\r\n`);
  }
}
