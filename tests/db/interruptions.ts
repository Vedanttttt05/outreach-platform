import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prisma, type EmailType, type Lead, type LeadStatus } from '../../src/db/client.js';
import { askToResend, unsettledEmails } from '../../src/services/unsettled.js';
import { emptyDatabase } from './factories.js';
import { startMailServer, useMailServer, type Step } from './mailServer.js';
import { approved, emailedBefore, goLive, killRuns, load, loadRuns, run, runAndKillAt, runIsOver, tendUntil } from './sending.js';

// Every moment a delivery can break off, for one kind of email. interruptedFirst.test.ts and
// interruptedFollowup.test.ts run it, side by side.

const STEPS: Step[] = ['connect', 'login', 'recipient', 'data', 'body', 'accepted', 'told'];
/** From here on the server has the email. */
const ARRIVED: Step[] = ['accepted', 'told'];

export async function interruptions(type: EmailType, before: LeadStatus, after: LeadStatus): Promise<void> {
  vi.setConfig({ testTimeout: 60_000 });
  const server = await startMailServer();
  useMailServer(server.ports);
  afterAll(() => server.close());
  afterEach(killRuns);
  beforeEach(async () => {
    await emptyDatabase();
    server.reset();
    await goLive();
  });

  const contactFor = (step: Step): Promise<Lead> => (type === 'INITIAL' ? approved : emailedBefore)(`Broke at ${step}`);
  /** How many emails reached each contact, by the step at which theirs broke off. */
  const received = (leads: ReadonlyMap<Step, Lead>) => Object.fromEntries([...leads].map(([step, lead]) => [step, server.accepted.filter((email) => email.to === lead.email).length]));
  const statuses = async (leads: ReadonlyMap<Step, Lead>) => Object.fromEntries(await Promise.all([...leads].map(async ([step, lead]) => [step, (await load(lead.id)).status] as const)));
  const forEach = <T>(steps: readonly Step[], arrived: T, otherwise: T) => Object.fromEntries(steps.map((step) => [step, ARRIVED.includes(step) ? arrived : otherwise]));

  /** The ones nobody can know about, once the Sent folder said nothing: you ask for them again, and each arrives once. */
  async function resendTheRest(leads: ReadonlyMap<Step, Lead>): Promise<void> {
    for (const { id } of await unsettledEmails()) await askToResend(id);
    await tendUntil(async () => expect(await prisma.emailLog.count({ where: { sentAt: null } })).toBe(0));
    expect(received(leads)).toEqual(forEach([...leads.keys()], 1, 1));
    expect(await statuses(leads)).toEqual(forEach([...leads.keys()], after, after));
    // One email each, in the books too.
    expect(await prisma.emailLog.count({ where: { type, sentAt: { not: null } } })).toBe(leads.size);
    // And nothing is left for the next run.
    await run();
    expect(received(leads)).toEqual(forEach([...leads.keys()], 1, 1));
  }

  it('arrives once and is recorded once, whenever the app dies', async () => {
    loadRuns(STEPS.length, server);
    const leads = new Map<Step, Lead>();
    for (const step of STEPS) {
      leads.set(step, await contactFor(step));
      await runAndKillAt(step, server);
    }
    await runIsOver();
    // The Sent folder tells about the ones that arrived.
    const notThere = STEPS.filter((step) => !ARRIVED.includes(step)).map(() => "It isn't in your Sent folder, so it probably didn't go out.");
    await tendUntil(async () => expect((await unsettledEmails()).map((email) => email.detail.split('. ')[1])).toEqual(notThere));
    expect(received(leads)).toEqual(forEach(STEPS, 1, 0));
    expect(await statuses(leads)).toEqual(forEach(STEPS, after, before));

    // The next run sends none of them again by itself.
    await run();
    expect(received(leads)).toEqual(forEach(STEPS, 1, 0));
    await resendTheRest(leads);
  });

  it('arrives once and is recorded once, whenever the connection drops', async () => {
    const leads = new Map<Step, Lead>();
    for (const step of STEPS) {
      leads.set(step, await contactFor(step));
      server.onStep = (now) => {
        if (now !== step) return undefined;
        server.onStep = () => undefined; // once
        return 'hang up';
      };
      const { events } = await run();
      const outcome = events.find((event) => event.type === 'email')?.outcome.status;
      // Before the text went over, it certainly didn't arrive. After that only the Sent folder can tell.
      expect(`${step}: ${outcome}`).toBe(`${step}: ${ARRIVED.includes(step) ? 'sent' : step === 'body' ? 'unknown' : 'failed'}`);
      // One that certainly didn't arrive goes out again by itself.
      if (outcome === 'failed') await tendUntil(async () => expect((await load(leads.get(step)!.id)).status).toBe(after));
    }
    await tendUntil(async () => expect(await unsettledEmails()).toMatchObject([{ state: 'unknown', to: leads.get('body')!.email, detail: expect.stringContaining("It isn't in your Sent folder, so it probably didn't go out.") }]));
    expect(received(leads)).toEqual({ ...forEach(STEPS, 1, 1), body: 0 });
    await resendTheRest(leads);
  });
}
