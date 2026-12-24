import { Prisma, prisma } from '../db/client.js';
import { activeField } from './activeProfile.js';

// Settings kept in the database, so every computer running the app sees the same value.

const SENDING_PAUSED = 'sendingPaused';

/** Sending is paused (Outreach page): no email goes out from any computer. */
export async function sendingPaused(): Promise<boolean> {
  return (await prisma.appSetting.findUnique({ where: { key: SENDING_PAUSED } }))?.value === true;
}

const NEXT_EMAIL_AT = 'nextEmailAt';

/** When the next real email may go out (the pause after the last one). Null before the first one ever. */
export async function nextEmailAt(): Promise<Date | null> {
  const value = (await prisma.appSetting.findUnique({ where: { key: NEXT_EMAIL_AT } }))?.value;
  return typeof value === 'string' ? new Date(value) : null;
}

/**
 * Takes the turn to send an email, if it has come, and sets the next one `pauseMs` later. In one statement, by the
 * database's clock, so two computers can't take the same turn. `longestMs`: a turn further away than that was saved
 * when the pause was set longer, and doesn't count.
 *
 * clock_timestamp(), not now(): of two that ask at the same moment, one waits for the other, and now() is still the
 * time at which it asked. By that clock the turn just taken can look further away than the longest pause.
 */
export async function takeEmailTurn(pauseMs: number, longestMs: number): Promise<boolean> {
  const next = Prisma.sql`to_jsonb(clock_timestamp() + ${pauseMs}::float8 * interval '1 millisecond')`;
  const taken = await prisma.$queryRaw<unknown[]>`
    INSERT INTO "AppSetting" AS saved ("key", "value", "updatedAt")
    VALUES (${NEXT_EMAIL_AT}, ${next}, now() AT TIME ZONE 'UTC')
    ON CONFLICT ("key") DO UPDATE SET "value" = ${next}, "updatedAt" = excluded."updatedAt"
    WHERE (saved."value" #>> '{}')::timestamptz <= clock_timestamp()
       OR (saved."value" #>> '{}')::timestamptz > clock_timestamp() + ${longestMs}::float8 * interval '1 millisecond'
    RETURNING 1 AS taken`;
  return taken.length > 0;
}

const INBOX_CHECKED_AT = 'inboxCheckedAt';

/** When the inbox was last read for replies, on any computer. */
export async function inboxCheckedAt(): Promise<Date | null> {
  const value = (await prisma.appSetting.findUnique({ where: { key: INBOX_CHECKED_AT } }))?.value;
  return typeof value === 'string' ? new Date(value) : null;
}

export async function markInboxChecked(at = new Date()): Promise<void> {
  const value = at.toISOString();
  await prisma.appSetting.upsert({ where: { key: INBOX_CHECKED_AT }, create: { key: INBOX_CHECKED_AT, value }, update: { value } });
}

const SEARCH_MAPS = 'searchMaps';

/**
 * Whether searches include the map sources (Field.targeting.maps): they list whoever has an office, mostly
 * agencies. Off or on, the companies they already found stay. In fields without the switch they're always searched.
 */
export async function searchMaps(): Promise<boolean> {
  const { targeting } = activeField();
  if (!targeting) return true;
  const stored = (await prisma.appSetting.findUnique({ where: { key: SEARCH_MAPS } }))?.value;
  return typeof stored === 'boolean' ? stored : targeting.maps.onByDefault;
}

export async function setSearchMaps(on: boolean): Promise<void> {
  await prisma.appSetting.upsert({ where: { key: SEARCH_MAPS }, create: { key: SEARCH_MAPS, value: on }, update: { value: on } });
}

export async function setSendingPaused(paused: boolean): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key: SENDING_PAUSED },
    create: { key: SENDING_PAUSED, value: paused },
    update: { value: paused },
  });
}
