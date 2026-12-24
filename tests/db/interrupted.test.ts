import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { dueFollowups } from '../../src/services/outreach.js';
import { emptyDatabase } from './factories.js';
import { startMailServer, useMailServer } from './mailServer.js';
import { approved, goLive, killRuns, load, run, runAndKillAt, runIsOver, tendUntil } from './sending.js';

// Emails whose result never came back: the connection dropped, or the app died, after the mail server got it or
// before. It counts what the server accepted, not what the app believes.

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

const server = await startMailServer();
useMailServer(server.ports);
afterAll(() => server.close());
afterEach(killRuns);
beforeEach(async () => {
  await emptyDatabase();
  server.reset();
  await goLive();
});

const DAY = 86_400_000;

describe('a first email', () => {
  it('isn’t sent twice when the connection drops after the server accepted it', async () => {
    await approved('Acme');
    server.onStep = (step) => (step === 'accepted' ? 'hang up' : undefined);
    await run();
    server.onStep = () => undefined;
    await run();
    expect(server.accepted).toHaveLength(1);
  });

  it('gets its follow-ups when the app died right after the server accepted it', async () => {
    const lead = await approved('Acme');
    await runAndKillAt('accepted', server);
    await run();
    expect(server.accepted).toHaveLength(1);
    await runIsOver();
    // The Sent folder tells.
    await tendUntil(async () => expect((await load(lead.id)).status).toBe('SENT'));
    expect(server.accepted).toHaveLength(1);
    expect((await dueFollowups(new Date(Date.now() + 5 * DAY))).map((due) => due.id)).toEqual([lead.id]);
  });

  it('doesn’t count as sent when the app died before the server got it', async () => {
    await approved('Acme');
    await runAndKillAt('data', server);
    await run();
    expect(server.accepted).toEqual([]);
    const [{ sent }] = await prisma.$queryRaw<[{ sent: bigint }]>`SELECT count(*) AS sent FROM "EmailLog" WHERE "sentAt" IS NOT NULL`;
    expect(Number(sent)).toBe(0);
  });
});
