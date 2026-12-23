import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { MailboxChecker, providerOf, readReply } from '../src/services/mailboxCheck.js';

describe('readReply', () => {
  it('knows an accepted recipient from a missing mailbox', () => {
    expect(readReply(250, '2.1.5 OK')).toBe('accepted');
    expect(readReply(550, '5.1.1 The email account that you tried to reach does not exist.')).toBe('no-mailbox');
    expect(readReply(550, '5.4.1 Recipient address rejected: Access denied.')).toBe('no-mailbox');
    expect(readReply(550, 'No such user here')).toBe('no-mailbox');
  });

  it("doesn't blame the mailbox when the server turns this machine away or says to try later", () => {
    expect(readReply(550, '5.7.1 Service unavailable, Client host [1.2.3.4] blocked using Spamhaus.')).toBe('unclear');
    expect(readReply(550, 'JunkMail rejected - host is in an RBL')).toBe('unclear');
    expect(readReply(554, 'Relay access denied')).toBe('unclear');
    expect(readReply(451, '4.7.1 Greylisted, please try again')).toBe('unclear');
  });
});

it('groups mail servers by the organisation running them', () => {
  expect(providerOf('aspmx.l.google.com.')).toBe('google.com');
  expect(providerOf('acme-com.mail.protection.outlook.com')).toBe('outlook.com');
});

describe('MailboxChecker', () => {
  const servers: Server[] = [];
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  /** A local mail server: `recipient` answers each RCPT TO. Records every command it gets. */
  async function mailServer(recipient: (email: string) => string) {
    const commands: string[] = [];
    const server = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.write('220 mx.test ready\r\n');
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          commands.push(line.split(/[ :]/)[0]!);
          if (line.startsWith('EHLO')) socket.write('250-mx.test\r\n250-SIZE 100\r\n250 8BITMIME\r\n');
          else if (line.startsWith('RCPT')) socket.write(`${recipient(line.match(/<(.+)>/)![1]!)}\r\n`);
          else socket.write('250 OK\r\n');
        }
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const checker = new MailboxChecker({ sender: 'me@example.com', hostsOf: async () => ['127.0.0.1'], port: (server.address() as AddressInfo).port });
    return { checker, commands };
  }

  it('confirms real mailboxes, finds missing ones, and never sends anything', async () => {
    const { checker, commands } = await mailServer((email) => (email === 'rahul@acme.in' ? '250 OK' : '550 5.1.1 No such user'));
    const answers = await checker.checkMany(['Rahul@acme.in', 'gone@acme.in']);
    expect([...answers].map(([email, check]) => [email, check.status])).toEqual([['Rahul@acme.in', 'valid'], ['gone@acme.in', 'invalid']]);
    expect(commands).not.toContain('DATA');
    const asked = commands.length;
    expect((await checker.check('rahul@acme.in')).status).toBe('valid');
    expect(commands.filter((c) => c !== 'QUIT').length).toBeLessThanOrEqual(asked); // remembered: not asked again
  });

  it('proves nothing on a server that accepts everything or refuses to talk', async () => {
    const everything = await mailServer(() => '250 OK');
    expect((await everything.checker.check('rahul@acme.in')).status).toBe('catch_all');
    const refusing = await mailServer(() => '550 5.7.1 blocked using Spamhaus');
    expect((await refusing.checker.check('rahul@acme.in')).status).toBe('unknown');
  });

  it("stops at the first of a person's addresses that exists", async () => {
    const { checker, commands } = await mailServer((email) => (email === 'rsharma@acme.in' ? '250 OK' : '550 No such user'));
    const found = await checker.firstAccepted('acme.in', [['rahul@acme.in', 'rsharma@acme.in', 'rahuls@acme.in'], ['priya@acme.in']]);
    expect(found.map((answer) => answer?.email ?? null)).toEqual(['rsharma@acme.in', null]);
    expect(commands.filter((c) => c === 'RCPT')).toHaveLength(4); // the made-up address and three real questions
  }, 15_000);

  it('reads "no mail server" from DNS and survives a dead one', async () => {
    const noMail = new MailboxChecker({ sender: 'me@example.com', hostsOf: async () => [] });
    expect((await noMail.check('a@acme.in')).status).toBe('invalid');
    const noAnswer = new MailboxChecker({ sender: 'me@example.com', hostsOf: async () => null });
    expect((await noAnswer.check('a@acme.in')).status).toBe('unknown');
    const dead = new MailboxChecker({ sender: 'me@example.com', hostsOf: async () => ['127.0.0.1'], port: 1 });
    expect((await dead.check('a@acme.in')).status).toBe('unknown');
  }, 15_000);
});
