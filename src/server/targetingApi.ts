import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db/client.js';
import { searchMaps, setSearchMaps } from '../services/appSettings.js';
import { activeField } from '../services/activeProfile.js';
import { getActiveCities } from '../services/cities.js';
import { uncheckedWhere } from '../services/enrichment.js';
import { addWatches, markOpening, openingsPage, removeWatch, watchesOpenings } from '../services/watchlist.js';
import { approvedByType, emailAnyway, sayType, setWhoToEmail, WHO_TO_EMAIL, whoToEmail } from '../services/whoToEmail.js';
import { UserError } from '../utils/errors.js';
import { homeCountry } from '../utils/jobPlace.js';
import type { Job } from './jobRunner.js';

// What only fields that tell their companies apart have (Field.targeting): "Who to email", the map sources'
// switch, your word on what a company is, and the openings of the companies you watch.

const idParam = z.object({ id: z.coerce.number().int().positive() });

/** The choices, and what "product" would do to the companies you've approved. */
async function targetingView() {
  const { targeting } = activeField();
  const [who, maps, cities, approved, unchecked] = await Promise.all([
    whoToEmail(),
    searchMaps(),
    getActiveCities(),
    approvedByType(),
    targeting ? prisma.company.count({ where: uncheckedWhere() }) : 0,
  ]);
  return {
    available: targeting !== null,
    whoToEmail: who,
    searchMaps: maps,
    // Your country, where companies outside your cities are looked for too.
    outside: targeting?.outsideCities ? homeCountry(cities) : null,
    approved,
    // Unclear only because nobody looked yet: reading their sites again settles most of them.
    unchecked,
  };
}

export function registerTargeting(app: FastifyInstance, startOpenings: (options: { newOnly?: boolean }) => Job): void {
  const needsTargeting = () => {
    if (!activeField().targeting) throw new UserError('Your field emails every company that qualifies.');
  };

  app.get('/api/targeting', async () => targetingView());

  app.patch('/api/targeting', async (request) => {
    needsTargeting();
    const body = z.object({ whoToEmail: z.enum(WHO_TO_EMAIL).optional(), searchMaps: z.boolean().optional() }).parse(request.body);
    if (body.whoToEmail) await setWhoToEmail(body.whoToEmail);
    if (body.searchMaps !== undefined) await setSearchMaps(body.searchMaps);
    return targetingView();
  });

  // Your answer to "what is this company?"; null takes it back.
  app.patch('/api/companies/:id/type', async (request) => {
    needsTargeting();
    const { id } = idParam.parse(request.params);
    const { type } = z.object({ type: z.enum(['PRODUCT', 'AGENCY']).nullable() }).parse(request.body);
    await sayType(id, type);
    return { ok: true };
  });

  app.patch('/api/companies/:id/email-anyway', async (request) => {
    needsTargeting();
    const { id } = idParam.parse(request.params);
    const { anyway } = z.object({ anyway: z.boolean() }).parse(request.body);
    await emailAnyway(id, anyway);
    return { ok: true };
  });

  // ─── Openings ─────────────────────────────────────────────────────────────

  app.get('/api/openings', async () => ({
    available: watchesOpenings(),
    roles: activeField().targeting?.openings.about ?? null,
    country: homeCountry(await getActiveCities()),
    ...(await openingsPage()),
  }));

  app.post('/api/openings/watch', async (request) => {
    needsTargeting();
    const { text } = z.object({ text: z.string().trim().min(1, 'paste a website or a job board link').max(20_000) }).parse(request.body);
    const result = await addWatches(text);
    return { ...result, job: result.added.length > 0 ? startOpenings({ newOnly: true }) : null };
  });

  app.delete('/api/openings/watch/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    if (!(await removeWatch(id))) throw new UserError('That company isn’t on your list any more.');
    return { ok: true };
  });

  app.patch('/api/openings/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const { mark } = z.object({ mark: z.enum(['applied', 'hidden']).nullable() }).parse(request.body);
    if (!(await markOpening(id, mark))) throw new UserError('That opening isn’t on the list any more.');
    return { ok: true };
  });
}
