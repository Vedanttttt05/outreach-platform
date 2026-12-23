import { Prisma, prisma, type Opening, type Watch } from '../db/client.js';
import { withDbRetry } from '../utils/dbRetry.js';
import { errorMessage } from '../utils/errors.js';
import { homeCountry, jobPlace, type Home } from '../utils/jobPlace.js';
import { createLogger } from '../utils/logger.js';
import { normalizeWebsite } from '../utils/normalize.js';
import { runPool } from '../utils/pool.js';
import { activeField, isBigCompany } from './activeProfile.js';
import { getActiveCities } from './cities.js';
import { domainLabel } from './emailExtractor.js';
import { boardIn, boardPage, findBoard, isBoardName, readBoard, type BoardRef } from './jobBoards.js';
import { isWantedOpening, openingsColumn, withOpenings } from './openings.js';
import { isJobBoard, nameFromHandle, nameFromHomepage } from './picks.js';
import { rescoreCompany } from './rescore.js';

// The Openings page: companies whose job boards are read every day for openings for you (Field.targeting.openings),
// each shown with a link to apply. You paste websites or job boards; your field's big companies are on it from the
// start, since they're never emailed. Nothing here sends anything.

const log = createLogger('watchlist');

const DAY = 24 * 60 * 60_000;
/** A site without a readable board is looked at again after this long: companies change boards now and then. */
const LOOK_AGAIN_MS = 7 * DAY;
/** An opening counts as new for this long after it was first seen. */
const NEW_FOR_MS = 7 * DAY;
const AT_ONCE = 4;
/** Links read from one paste. */
const MAX_LINKS = 200;

// ─── Your list ──────────────────────────────────────────────────────────────

export interface AddResult {
  added: string[];
  /** On the list already. */
  known: string[];
  /** What couldn't be read as a link. */
  unread: string[];
}

const LINK = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i;

/** The links of a pasted list: one per line, or separated by commas or spaces. Lines without one are returned as `unread`. */
export function linksIn(text: string): { links: string[]; unread: string[] } {
  const links = new Set<string>();
  const unread: string[] = [];
  for (const line of text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)) {
    const found = line.split(/[\s,;|<>()"]+/).map((word) => word.replace(/[.,]+$/, '')).filter((word) => LINK.test(word));
    for (const link of found) links.add(link);
    if (found.length === 0) unread.push(line.slice(0, 80));
  }
  return { links: [...links].slice(0, MAX_LINKS), unread };
}

type NewWatch = Pick<Watch, 'name' | 'url' | 'domain' | 'careersUrl' | 'board' | 'handle'>;

/** What a pasted link is: a readable board, another job board, or a website whose board is looked for at the first check. */
export function watchFrom(link: string): NewWatch | null {
  const url = /^https?:\/\//i.test(link) ? link : `https://${link}`;
  const ref = boardIn(url);
  if (ref) return { name: nameFromHandle(ref.handle) ?? ref.handle, url: boardPage(ref), domain: null, careersUrl: boardPage(ref), ...ref };
  if (isJobBoard(url)) {
    const { hostname, pathname } = new URL(url);
    // "acme.recruitee.com", "apply.workable.com/acme", "wellfound.com/company/acme".
    const words = [...pathname.split('/').filter((part) => part && !/^(?:company|companies|jobs?|careers?|in|en)$/i.test(part)), hostname.split('.')[0]!];
    return { name: nameFromHandle(words[0]) ?? hostname, url, domain: null, careersUrl: url, board: null, handle: null };
  }
  const site = normalizeWebsite(url);
  if (!site?.domain) return null;
  return { name: nameFromHandle(domainLabel(site.domain)) ?? site.domain, url: site.url, domain: site.domain, careersUrl: null, board: null, handle: null };
}

/** Puts the pasted companies on the list. Their boards are read by the check that follows. */
export async function addWatches(text: string): Promise<AddResult> {
  const { links, unread } = linksIn(text);
  if (links.length > 0) await addBigCompanies();
  const result: AddResult = { added: [], known: [], unread };
  for (const link of links) {
    const watch = watchFrom(link);
    if (!watch) {
      result.unread.push(link);
      continue;
    }
    const existing = await prisma.watch.findFirst({
      where: { OR: [{ url: watch.url }, ...(watch.domain ? [{ domain: watch.domain }] : []), ...(watch.board ? [{ board: watch.board, handle: watch.handle }] : [])] },
    });
    if (existing && !existing.removedAt) {
      result.known.push(existing.name);
      continue;
    }
    if (existing) await prisma.watch.update({ where: { id: existing.id }, data: { removedAt: null } });
    else await prisma.watch.create({ data: watch });
    result.added.push(existing?.name ?? watch.name);
  }
  return result;
}

/** Takes a company off the list, with its openings. False when it isn't on it. */
export async function removeWatch(id: number): Promise<boolean> {
  const { count } = await prisma.watch.updateMany({ where: { id, builtIn: true }, data: { removedAt: new Date() } });
  return count > 0 || (await prisma.watch.deleteMany({ where: { id } })).count > 0;
}

/** Your field's big companies are on the list, with the boards your field's settings name. */
async function addBigCompanies(): Promise<void> {
  const listed = await prisma.watch.findMany({ select: { id: true, domain: true, builtIn: true } });
  for (const { name, domain, careers, board } of activeField().targeting?.bigCompanies ?? []) {
    const known = listed.find((watch) => watch.domain === domain);
    const ref = board ? boardIn(board) : null;
    const data = { name, careersUrl: careers, ...(ref && { board: ref.board, handle: ref.handle }) };
    if (!known) await prisma.watch.create({ data: { ...data, url: careers, domain, builtIn: true } });
    else if (known.builtIn) await prisma.watch.update({ where: { id: known.id }, data });
  }
}

/** Whether there's anything to check: your field looks for openings. */
export const watchesOpenings = (): boolean => activeField().targeting !== null;

// ─── The daily check ────────────────────────────────────────────────────────

/** Where a job counts as yours: your cities' country, or anywhere. */
async function home(): Promise<Home> {
  const cities = await getActiveCities();
  return { country: homeCountry(cities), cities };
}

export interface CheckResult {
  name: string;
  /** Openings for you on its board, and how many of those weren't there before; null when its board can't be read. */
  open: number | null;
  found: string[];
  problem: string | null;
}

const boardOf = (watch: Watch): BoardRef | null => (isBoardName(watch.board) && watch.handle ? { board: watch.board, handle: watch.handle } : null);

/** Finds the board of a watched website, and its name as the site gives it. */
async function lookUpSite(watch: Watch): Promise<Watch> {
  const { ref, careersUrl, home: page } = await findBoard(watch.url);
  const data: Prisma.WatchUpdateInput = { careersUrl: careersUrl ?? watch.careersUrl, problem: page ? null : 'Its website didn’t open. It’s tried again next week.' };
  const name = page && watch.domain && nameFromHomepage(page.html, watch.domain);
  if (name) data.name = name;
  // You may have pasted the board's own link too.
  const twin = ref && (await prisma.watch.findFirst({ where: { board: ref.board, handle: ref.handle, id: { not: watch.id } } }));
  if (twin) data.problem = `Its job board is on your list already, as ${twin.name}.`;
  else if (ref) Object.assign(data, { board: ref.board, handle: ref.handle });
  return prisma.watch.update({ where: { id: watch.id }, data });
}

/** Reads one company's board and stores what's new, what changed and what closed. */
export async function checkWatch(saved: Watch, from: Home): Promise<CheckResult> {
  const now = new Date();
  const watch = boardOf(saved) || !saved.domain || saved.builtIn ? saved : await lookUpSite(saved);
  const ref = boardOf(watch);
  const done = async (problem: string | null, result: Partial<CheckResult> = {}): Promise<CheckResult> => {
    await prisma.watch.update({ where: { id: watch.id }, data: { checkedAt: now, problem } });
    return { name: watch.name, open: null, found: [], problem, ...result };
  };
  if (!ref) return done(watch.problem);

  let jobs;
  try {
    jobs = await readBoard(ref);
  } catch (error) {
    log.debug({ watch: watch.name, reason: errorMessage(error) }, 'Job board failed');
    return done('Its job board didn’t answer. It’s tried again tomorrow.');
  }
  if (!jobs) return done('Its job board isn’t there any more: paste its new one.');

  const wanted = jobs.filter((job) => isWantedOpening(job.title, job)).map((job) => ({ ...job, place: jobPlace(job.place, from) }));
  const stored = await prisma.opening.findMany({ where: { watchId: watch.id } });
  const added = wanted.filter((job) => !stored.some((opening) => opening.key === job.key));
  const details = ({ title, url, location, place, postedAt }: (typeof wanted)[number]) => ({ title, url, location, place, postedAt });
  await prisma.$transaction([
    ...added.map((job) => prisma.opening.create({ data: { watchId: watch.id, key: job.key, firstSeenAt: now, ...details(job) } })),
    ...wanted.filter((job) => !added.includes(job)).map((job) => prisma.opening.update({ where: { watchId_key: { watchId: watch.id, key: job.key } }, data: { ...details(job), closedAt: null } })),
    prisma.opening.updateMany({ where: { watchId: watch.id, closedAt: null, key: { notIn: wanted.map((job) => job.key) } }, data: { closedAt: now } }),
  ]);
  // A pasted board link only gave its name there: "razorpaysoftwareprivatelimited".
  const company = jobs.find((job) => job.company)?.company;
  if (company && !watch.domain) watch.name = (await prisma.watch.update({ where: { id: watch.id }, data: { name: company } })).name;
  const near = wanted.filter((job) => job.place !== 'elsewhere');
  await tellCompany(watch, near, jobs.length > 0);
  return done(null, { open: near.length, found: near.filter((job) => added.includes(job)).map((job) => job.title) });
}

/** The company in your list with this website gets its openings: they count toward its score and show on its card. */
async function tellCompany(watch: Watch, jobs: ReadonlyArray<{ title: string; url: string; location: string | null }>, hiring: boolean): Promise<void> {
  if (!watch.domain || isBigCompany(watch.domain)) return;
  const company = await prisma.company.findUnique({ where: { domain: watch.domain }, select: { id: true, openings: true, enrichedAt: true } });
  if (!company) return;
  const openings = withOpenings(company.openings, 'board', jobs.map(({ title, url, location }) => ({ title, url, location, source: 'board' })));
  await prisma.company.update({ where: { id: company.id }, data: { openings: openingsColumn(openings), hiring } });
  if (company.enrichedAt) await rescoreCompany(company.id);
}

export interface CheckOptions {
  /** Only companies that were never checked: after you paste some. */
  newOnly?: boolean;
  signal?: AbortSignal;
  onResult?: (result: CheckResult, done: number, total: number) => void;
}

/** Checks every company on the list. One that fails doesn't stop the others. */
export async function checkWatchlist({ newOnly = false, signal, onResult }: CheckOptions = {}): Promise<{ checked: number; found: number }> {
  if (!watchesOpenings()) return { checked: 0, found: 0 };
  await addBigCompanies();
  const [from, listed] = await Promise.all([home(), prisma.watch.findMany({ where: { removedAt: null, ...(newOnly && { checkedAt: null }) }, orderBy: { id: 'asc' } })]);
  // Without a board there's nothing to read: a website is looked at again now and then, a link to another board never is.
  const watches = listed.filter((watch) => boardOf(watch) || !watch.checkedAt || (watch.domain && !watch.builtIn && Date.now() - watch.checkedAt.getTime() >= LOOK_AGAIN_MS));
  let checked = 0;
  let found = 0;
  await runPool(
    watches,
    AT_ONCE,
    async (watch) => {
      let result: CheckResult;
      try {
        result = await withDbRetry(() => checkWatch(watch, from));
      } catch (error) {
        result = { name: watch.name, open: null, found: [], problem: errorMessage(error) };
      }
      checked++;
      found += result.found.length;
      onResult?.(result, checked, watches.length);
    },
    signal,
  );
  return { checked, found };
}

// ─── The page ───────────────────────────────────────────────────────────────

export type OpeningMark = 'applied' | 'hidden' | null;

/** "I applied" and "Not for me"; null takes either back. False when there's no such opening. */
export async function markOpening(id: number, mark: OpeningMark): Promise<boolean> {
  const at = new Date();
  const { count } = await prisma.opening.updateMany({ where: { id }, data: { appliedAt: mark === 'applied' ? at : null, hiddenAt: mark === 'hidden' ? at : null } });
  return count > 0;
}

const isNew = (opening: Opening) => !opening.appliedAt && !opening.hiddenAt && Date.now() - opening.firstSeenAt.getTime() < NEW_FOR_MS;

/** How many new openings wait for you (the number in the menu). */
export async function newOpenings(): Promise<number> {
  if (!watchesOpenings()) return 0;
  return prisma.opening.count({
    where: { closedAt: null, appliedAt: null, hiddenAt: null, place: { not: 'elsewhere' }, firstSeenAt: { gt: new Date(Date.now() - NEW_FOR_MS) }, watch: { removedAt: null } },
  });
}

export async function openingsPage() {
  const watches = await prisma.watch.findMany({
    where: { removedAt: null },
    include: { openings: { where: { OR: [{ closedAt: null }, { appliedAt: { not: null } }] }, orderBy: [{ firstSeenAt: 'desc' }, { postedAt: 'desc' }, { id: 'asc' }] } },
    orderBy: { name: 'asc' },
  });
  const companies = await prisma.company.findMany({ where: { domain: { in: watches.flatMap((watch) => watch.domain ?? []) } }, select: { id: true, domain: true } });
  const checks = watches.flatMap((watch) => watch.checkedAt ?? []);
  return {
    checkedAt: checks.length > 0 ? new Date(Math.max(...checks.map(Number))) : null,
    companies: watches.map((watch) => ({
      id: watch.id,
      name: watch.name,
      url: watch.url,
      careersUrl: watch.careersUrl ?? watch.url,
      board: watch.board,
      /** Never emailed: apply on its site. */
      big: watch.domain !== null && isBigCompany(watch.domain),
      companyId: companies.find((company) => company.domain === watch.domain)?.id ?? null,
      checkedAt: watch.checkedAt,
      problem: watch.problem,
      openings: watch.openings.map((opening) => ({
        id: opening.id,
        title: opening.title,
        url: opening.url,
        location: opening.location,
        place: opening.place,
        postedAt: opening.postedAt,
        firstSeenAt: opening.firstSeenAt,
        isNew: isNew(opening),
        closed: opening.closedAt !== null,
        appliedAt: opening.appliedAt,
        hidden: opening.hiddenAt !== null,
      })),
    })),
  };
}
