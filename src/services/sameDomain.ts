import { SHARED_EMAIL_DOMAINS } from '../config/domains.js';
import { prisma } from '../db/client.js';
import { companiesInTouch, COMPANY_IN_TOUCH } from './sendRules.js';

// Two companies in the list whose contacts have addresses at the same domain are one company under two names, or two
// parts of it. Only one of them gets a first email, in every field: the one you're in touch with, or else the one that
// comes first. Every address the app knows of a company counts, whatever became of that contact. Providers like
// gmail.com say nothing (SHARED_EMAIL_DOMAINS).

/** The company that comes before another one, and the email domain they share. */
export interface SameDomain {
  id: number;
  name: string;
  domain: string;
  /** You're in touch with it. If not, it's approved and gets its email first. */
  inTouch: boolean;
}

interface Pair {
  id: number;
  name: string;
  otherId: number;
  otherName: string;
  domain: string;
}

const SHARED = SHARED_EMAIL_DOMAINS.map((domain) => `%.${domain}`);

/** Each of these companies with every other one that has an address at the same domain. */
async function sharing(ids: readonly number[]): Promise<Pair[]> {
  if (ids.length === 0) return [];
  return prisma.$queryRaw<Pair[]>`
    SELECT pair.id, c.name, pair."otherId", other.name AS "otherName", pair.domain
    FROM (
      SELECT mine.id, theirs."companyId" AS "otherId", min(mine.domain) AS domain
      FROM (SELECT DISTINCT "companyId" AS id, split_part(email, '@', 2) AS domain FROM "Lead" WHERE "companyId" = ANY(${[...ids]}::int[])) AS mine
      JOIN "Lead" AS theirs ON split_part(theirs.email, '@', 2) = mine.domain AND theirs."companyId" <> mine.id
      WHERE NOT ('.' || mine.domain) LIKE ANY(${SHARED}::text[])
      GROUP BY mine.id, theirs."companyId"
    ) AS pair
    JOIN "Company" AS c ON c.id = pair.id
    JOIN "Company" AS other ON other.id = pair."otherId"
    ORDER BY pair.id, pair."otherId"`;
}

/**
 * The companies that get no first email because of another one with the same email domain, each with that one.
 * `next`: the approved companies that could get theirs now, in that order.
 */
export async function heldForDomain(next: readonly number[]): Promise<Map<number, SameDomain>> {
  const inTouch = new Set((await prisma.company.findMany({ where: COMPANY_IN_TOUCH, select: { id: true } })).map(({ id }) => id));
  const pairs = await sharing([...inTouch, ...next]);
  const held = new Map<number, SameDomain>();
  for (const first of [...inTouch, ...next]) {
    if (held.has(first)) continue; // waits itself, so it holds nobody back
    for (const { id, name, otherId, domain } of pairs) {
      if (id === first && !inTouch.has(otherId) && !held.has(otherId)) held.set(otherId, { id, name, domain, inTouch: inTouch.has(id) });
    }
  }
  return held;
}

/** Another company with the same email domain as this one that you're in touch with already, or null. */
export async function inTouchAtDomain(companyId: number): Promise<{ name: string; domain: string } | null> {
  const pairs = await sharing([companyId]);
  const inTouch = await companiesInTouch(pairs.map(({ otherId }) => otherId));
  const pair = pairs.find(({ otherId }) => inTouch.has(otherId));
  return pair ? { name: pair.otherName, domain: pair.domain } : null;
}
