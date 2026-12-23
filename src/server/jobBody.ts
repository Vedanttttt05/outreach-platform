import { z } from 'zod';
import { isSourceName, SOURCE_NAMES } from '../sources/index.js';

const city = z.string().trim().min(1).optional();
const limit = z.number().int().positive().optional();

/** What starts each kind of job: from the UI, the autopilot, or a restart that picks a stopped job up again. */
export const jobBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('discover'),
    city,
    /** Search the map sources too, or not, whatever the setting on the Setup page. */
    maps: z.boolean().optional(),
    source: z.string().refine(isSourceName, `Source must be one of: ${SOURCE_NAMES.join(', ')}`).optional(),
    /** An imported list (with source "list"): its name in data/imports only, so no other path is ever read. */
    file: z.string().regex(/^[\w.-]{1,120}\.csv$/).optional(),
    /** Every company on that list builds its own product. */
    product: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('enrich'),
    city,
    limit,
    force: z.boolean().optional(),
    companyId: z.number().int().positive().optional(),
    /** Re-score scored companies with at least this fit score (LinkedIn page: collect links). */
    minFit: z.number().int().optional(),
    /** Read again the companies whose homepage couldn't be reached. */
    retryUnreachable: z.boolean().optional(),
    /** Read again every site read before (for newer rules, such as product signs). */
    reread: z.boolean().optional(),
    /** Read again only the sites never checked for what the company is, the best first (Setup, "Who to email"). */
    unchecked: z.boolean().optional(),
    /** False: no Hunter lookups in this run. */
    hunter: z.boolean().optional(),
  }),
  z.object({ type: z.literal('personalize'), city, limit, redoFallback: z.boolean().optional() }),
  z.object({ type: z.literal('recalculate'), city }),
  z.object({ type: z.literal('send'), limit, followupsOnly: z.boolean().optional() }),
  z.object({ type: z.literal('inbox') }),
  /** `force`: look again at companies checked in the last month. */
  z.object({
    type: z.literal('contacts'),
    city,
    limit,
    force: z.boolean().optional(),
    /** One company: ask its mail server again, and look for someone else there when nobody's mailbox is confirmed. */
    companyId: z.number().int().positive().optional(),
  }),
  /** Gets a company you added ready for Review (its site, contacts and opening line). */
  z.object({ type: z.literal('pick'), companyId: z.number().int().positive() }),
  z.object({ type: z.literal('fitcheck'), city, limit, force: z.boolean().optional() }),
  /** Reads the job boards of the companies you watch; `newOnly`: only those never checked. */
  z.object({ type: z.literal('openings'), newOnly: z.boolean().optional() }),
]);

export type JobBody = z.infer<typeof jobBody>;
export type JobBodyOf<T extends JobBody['type']> = Omit<Extract<JobBody, { type: T }>, 'type'>;
