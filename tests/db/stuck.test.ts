import { beforeEach, expect, it } from 'vitest';
import { describeStuck, readOnly, stuckEmails } from '../../src/cli/stuck.js';
import { prisma, type EmailType, type Lead, type LeadStatus } from '../../src/db/client.js';
import { company, contact, emptyDatabase } from './factories.js';

// The list of contacts an older version left behind (npm run stuck).

beforeEach(emptyDatabase);

const DAY = 86_400_000;
/** A contact with this status and these emails noted, a day apart, as the older version left them. */
async function noted(name: string, status: LeadStatus, types: EmailType[], daysAgo = 10): Promise<Lead> {
  const lead = await contact(await company(name), { status });
  for (const [i, type] of types.entries()) {
    await prisma.emailLog.create({ data: { leadId: lead.id, type, subject: `Hi ${name}`, body: 'Hi', messageId: `<${name.toLowerCase()}-${i}@mail.example>`, sentAt: new Date(Date.now() - (daysAgo - i) * DAY) } });
  }
  return lead;
}

it('lists emails whose contact never moved on, the oldest first, and nobody else', async () => {
  await noted('First', 'READY', ['INITIAL'], 9);
  await noted('Unapproved', 'NEW', ['INITIAL'], 12);
  await noted('Second', 'SENT', ['INITIAL', 'FOLLOWUP_1'], 8);
  await noted('Third', 'FOLLOWUP_1', ['INITIAL', 'FOLLOWUP_1', 'FOLLOWUP_2'], 30);
  // As it should be, each of them.
  await noted('Emailed', 'SENT', ['INITIAL']);
  await noted('Followed', 'FOLLOWUP_1', ['INITIAL', 'FOLLOWUP_1']);
  await noted('Done', 'FOLLOWUP_2', ['INITIAL', 'FOLLOWUP_1', 'FOLLOWUP_2']);
  await noted('Replied', 'REPLIED', ['INITIAL', 'FOLLOWUP_1']);
  await noted('Bounced', 'BOUNCED', ['INITIAL']);
  await noted('Approved', 'READY', []);
  // Rejected since, being sent right now, and waiting in the outbox of the new version.
  await noted('Rejected', 'REJECTED', ['INITIAL']);
  await noted('Now', 'READY', ['INITIAL'], 0);
  const open = await noted('Open', 'READY', ['INITIAL']);
  await prisma.emailLog.updateMany({ where: { leadId: open.id }, data: { sentAt: null } });

  expect((await stuckEmails()).map(({ company, type, status }) => [company, type, status])).toEqual([
    ['Third', 'FOLLOWUP_2', 'FOLLOWUP_1'], ['Unapproved', 'INITIAL', 'NEW'], ['First', 'INITIAL', 'READY'], ['Second', 'FOLLOWUP_1', 'SENT'],
  ]);
});

it('says how to find each in Gmail, and both statements do what it says', async () => {
  const [sent, never, followup] = [await noted('Sent', 'READY', ['INITIAL'], 9), await noted('Never', 'READY', ['INITIAL'], 8), await noted('Followup', 'SENT', ['INITIAL', 'FOLLOWUP_1'], 7)];
  const text = describeStuck(await stuckEmails());
  expect(text).toContain(`1. First email to Asha Rao <${sent.email}> at Sent, `);
  expect(text).toContain('Search Gmail for:  in:sent rfc822msgid:sent-0@mail.example\n');
  expect(text).toContain('3 emails were noted');
  const [updateFirst, , updateFollowup] = text.match(/UPDATE .*;/g)!;
  const [, deleteNever] = text.match(/DELETE .*;/g)!;
  for (const statement of [updateFirst!, updateFollowup!, deleteNever!]) await prisma.$executeRawUnsafe(statement);

  const load = (lead: Lead) => prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { emailLogs: { orderBy: { id: 'desc' } } } });
  const first = await load(sent);
  expect(first).toMatchObject({ status: 'SENT', messageId: '<sent-0@mail.example>', lastMessageId: '<sent-0@mail.example>', subject: 'Hi Sent', lastContactedAt: first.emailLogs[0]!.sentAt });
  const second = await load(followup);
  expect(second).toMatchObject({ status: 'FOLLOWUP_1', messageId: null, lastMessageId: '<followup-1@mail.example>', lastContactedAt: second.emailLogs[0]!.sentAt });
  expect(await load(never)).toMatchObject({ status: 'READY', emailLogs: [] });
  expect(describeStuck(await stuckEmails())).toBe('No contact is stuck: every email that was noted has moved its contact on.');
});

it('can’t change anything', async () => {
  await noted('Acme', 'READY', ['INITIAL']);
  await expect(readOnly((db) => db.emailLog.deleteMany())).rejects.toThrow('read-only transaction');
  expect(await prisma.emailLog.count()).toBe(1);
});
