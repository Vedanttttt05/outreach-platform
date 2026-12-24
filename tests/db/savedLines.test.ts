import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, type Prisma } from '../../src/db/client.js';
import { personalize } from '../../src/jobs/personalize.js';
import { setActiveProfile } from '../../src/services/activeProfile.js';
import { fixSavedLines } from '../../src/services/savedLines.js';
import { STUDENT } from '../profile.setup.js';
import { company, contact, emptyDatabase } from './factories.js';

// Opening lines saved with the website's capital letters.

const COPIED = 'I saw that Shelfwise builds Digital Shelf Analytics for Brands and Retailers.';
const NORMAL = 'I saw that Shelfwise builds digital shelf analytics for brands and retailers.';

/** One contact per kind of line, all at one company. */
async function contacts() {
  const shelfwise = await company('Shelfwise');
  const add = async (data: Partial<Prisma.LeadUncheckedCreateInput>) => (await contact(shelfwise, { personalizedLine: COPIED, ...data })).id;
  return {
    approved: await add({ status: 'READY' }),
    ruleBased: await add({ status: 'READY', lineSource: 'FALLBACK' }),
    inReview: await add({ status: 'NEW' }),
    yours: await add({ status: 'READY', lineSource: 'MANUAL' }),
    imported: await add({ status: 'READY', lineSource: 'CSV' }),
    emailed: await add({ status: 'SENT' }),
    alreadyFine: await add({ status: 'READY', personalizedLine: NORMAL }),
  };
}
const line = async (id: number) => (await prisma.lead.findUniqueOrThrow({ where: { id } })).personalizedLine;

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 })); // no Ollama
});

describe('lines saved before', () => {
  it('go in sentence case for approved contacts, except the ones you edited or imported', async () => {
    const ids = await contacts();
    expect((await fixSavedLines(['READY'])).map(({ before, after }) => [before, after])).toEqual([[COPIED, NORMAL], [COPIED, NORMAL]]);
    expect(await line(ids.approved)).toBe(NORMAL);
    expect(await line(ids.ruleBased)).toBe(NORMAL);
    for (const id of [ids.inReview, ids.yours, ids.imported, ids.emailed]) expect(await line(id)).toBe(COPIED);
    // Who wrote it doesn't change with it.
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: ids.ruleBased } })).toMatchObject({ lineSource: 'FALLBACK', status: 'READY' });
    expect(await fixSavedLines(['READY'])).toEqual([]);
  });

  it('are fixed for contacts in Review too when lines are written the next time', async () => {
    const ids = await contacts();
    expect(await personalize()).toMatchObject({ companies: 0 });
    for (const id of [ids.approved, ids.inReview]) expect(await line(id)).toBe(NORMAL);
    for (const id of [ids.yours, ids.imported, ids.emailed]) expect(await line(id)).toBe(COPIED);
  });
});
