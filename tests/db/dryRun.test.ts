import { beforeEach, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/client.js';
import type { OutgoingEmail } from '../../src/services/mailer.js';
import { outreachStatus } from '../../src/services/outreach.js';
import { emptyDatabase } from './factories.js';
import { approved, emailedBefore, goLive, load, run, tendAWhile } from './sending.js';

// A dry run writes the emails down and changes nothing. The outbox stays out of it: no tables, no worker.

const written = vi.hoisted(() => [] as OutgoingEmail[]);
vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));
vi.mock('../../src/services/mailer.js', async (original) => ({
  ...(await original<typeof import('../../src/services/mailer.js')>()),
  createDryRunMailer: () => ({ dryRun: true, send: async (email: OutgoingEmail) => void written.push(email), close: () => undefined }),
}));

beforeEach(async () => {
  await emptyDatabase();
  await goLive({ DRY_RUN: true, AUTOPILOT_TASKS: ['inbox'] });
});

it('writes the due follow-ups and the first emails, on any computer, and leaves everything as it was', async () => {
  const [first, followup] = [await approved('New'), await emailedBefore('Followed up')];
  const before = [await load(first.id), await load(followup.id)];
  expect(await run()).toMatchObject({ dryRun: true, sent: 2, followupsSent: 1, sentToday: 0 });
  expect(written.map((email) => [email.to.email, email.inReplyTo ?? null, email.attachment?.filename ?? null])).toEqual([
    [followup.email, followup.messageId, null], [first.email, null, 'Asha_Rao_Resume.pdf'],
  ]);
  expect([await load(first.id), await load(followup.id)]).toEqual(before);
  expect(await outreachStatus()).toMatchObject({ dryRun: true, unsettled: [], outboxPaused: null });
  await tendAWhile();
  const [{ tables }] = await prisma.$queryRaw<[{ tables: string | null }]>`SELECT to_regclass('nodemailer_outbox.emails')::text AS tables`;
  expect(tables).toBeNull();
  expect(await prisma.emailLog.count()).toBe(1);
});
