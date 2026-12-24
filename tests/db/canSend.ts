import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { prisma, type EmailType, type Lead } from '../../src/db/client.js';
import { openEmails } from '../../src/services/outbox.js';
import { withWorker } from '../../src/services/outboxWorker.js';
import { sendStep } from '../../src/services/outreach.js';
import { sleep } from '../../src/utils/delay.js';
import { emptyDatabase } from './factories.js';
import { startMailServer, useMailServer, type MailServerForTests } from './mailServer.js';
import { approved, emailedBefore, goLive, leftBehind, load, run, tendUntil } from './sending.js';

// The rules for sending, each tried on a new email, one that a run left behind when it died, and one that is due for
// another try. canSendNow.test.ts has the rules that hold for everybody, canSendTo.test.ts those about one contact.

export interface Rule {
  type?: EmailType;
  /** Makes the rule hold for these contacts. A run had planned their emails before. */
  hold: (leads: readonly Lead[]) => unknown;
  /** Why it doesn't go out, in the run's words. */
  because: string | RegExp;
  lift: (leads: readonly Lead[]) => unknown;
  /** Contacts like these, instead of plain ones. */
  contacts?: (name: string) => Promise<Lead>;
}

export function change(changes: Partial<typeof env>): void {
  Object.assign(env, changes);
}

export async function rulesTest(): Promise<{ server: MailServerForTests; holds: (name: string, rule: Rule, then: 'waits in the queue' | 'is taken back') => void }> {
  vi.setConfig({ testTimeout: 30_000 });
  const server = await startMailServer();
  useMailServer(server.ports);
  afterAll(() => server.close());
  beforeEach(async () => {
    vi.useRealTimers();
    await emptyDatabase();
    server.reset();
    await goLive();
  });

  const holds = (name: string, rule: Rule, then: 'waits in the queue' | 'is taken back') =>
    it(`${name}: ${then}`, async () => {
      const type = rule.type ?? 'INITIAL';
      const make = rule.contacts ?? (type === 'INITIAL' ? approved : emailedBefore);
      const again = await make('Tried before');
      server.onStep = (step) => (step === 'recipient' ? '451 4.3.0 Try again later' : undefined);
      expect(await run()).toMatchObject({ failed: 1, sent: 0 });
      server.onStep = () => undefined;
      const left = await make('Left behind');
      await leftBehind(left, type);
      const fresh = await make('New');
      const leads = [again, left, fresh];
      const planned = await load(fresh.id);
      const before = leads.map((lead) => lead.status);

      await rule.hold(leads);
      const reasons: string[] = [];
      const outcome = sendStep(planned, type).then((result) => reasons.push('reason' in result ? result.reason : result.status));
      await withWorker(() => sleep(300)); // it asks every 20 ms
      await outcome;
      expect(reasons).toEqual([expect.stringMatching(rule.because)]);
      expect(server.accepted).toEqual([]);
      const open = await openEmails();
      expect(open.map((email) => email.lead.id)).toEqual(then === 'waits in the queue' ? [again.id, left.id] : []);

      // Nobody was forgotten: once it may, each gets the email, once.
      await rule.lift(leads);
      expect((await prisma.lead.findMany({ where: { id: { in: leads.map((lead) => lead.id) } }, orderBy: { id: 'asc' } })).map((lead) => lead.status)).toEqual(before);
      await run();
      await tendUntil(async () => expect(await openEmails()).toEqual([]));
      expect(server.accepted.map((email) => email.to).sort()).toEqual(expect.arrayContaining(leads.map((lead) => lead.email)));
      expect(server.accepted).toHaveLength(leads.length);
    });
  return { server, holds };
}
